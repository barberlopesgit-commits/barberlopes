import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import {
  compareSizes, deleteProduct, MAX_QTY_PER_LINE, productInclude, publicQuote, quoteCart, saveProduct, serializeAdminProduct, serializePublicProduct,
} from '../services/catalog.js';

// Loja: catálogo e carrinho públicos (/api/store) e gestão de produtos pelo admin (/api/admin/products).
export const storeRouter = Router();
export const adminStoreRouter = Router();
adminStoreRouter.use(requireAuth, requireAdmin);

const id = z.string().min(1).max(40);
const text = (max) => z.string().trim().max(max);
const visible = { status: 'ACTIVE', variants: { some: { active: true } } };

/* ---------- Público ---------- */

// Filtros: categoria, tamanho, cor e busca no nome. Só produtos ativos com alguma variação ativa.
storeRouter.get('/products', validate(z.object({
  category: text(60).optional(), size: text(20).optional(), color: text(30).optional(), q: text(60).optional(),
}), 'query'), async (req, res) => {
  const { category, size, color, q } = req.valid.query;
  const all = await prisma.product.findMany({ where: visible, include: productInclude, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  const facets = {
    categories: [...new Set(all.map((p) => p.category))].sort(),
    sizes: [...new Set(all.flatMap((p) => p.variants.filter((v) => v.active).map((v) => v.size)))].sort(compareSizes),
    colors: [...new Set(all.flatMap((p) => p.variants.filter((v) => v.active).map((v) => v.color)))].sort(),
  };
  const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const list = all.map(serializePublicProduct).filter((p) =>
    (!category || p.category === category) && (!size || p.sizes.includes(size)) && (!color || p.colors.includes(color))
    && (!q || norm(p.name).includes(norm(q))));
  res.set('Cache-Control', 'no-cache').json({ products: list, facets });
});

storeRouter.get('/products/:id', async (req, res) => {
  const p = await prisma.product.findFirst({ where: { id: req.params.id, ...visible }, include: productInclude });
  if (!p) throw new HttpError(404, 'Produto não encontrado ou indisponível.');
  res.set('Cache-Control', 'no-cache').json(serializePublicProduct(p));
});

const cartSchema = z.object({ items: z.array(z.object({ variantId: id, qty: z.number().int().min(1).max(MAX_QTY_PER_LINE) })).min(1).max(30) });
const quoteLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, message: { message: 'Muitas requisições. Aguarde um pouco.' } });

// Confere o carrinho: preço atual, disponibilidade e quantidade máxima por item (nada vem do navegador além de ids e quantidades).
storeRouter.post('/cart/quote', quoteLimiter, validate(cartSchema), async (req, res) => {
  res.json(publicQuote(await quoteCart(req.valid.body.items)));
});

/* ---------- Admin ---------- */

adminStoreRouter.get('/products', async (req, res) => {
  const list = await prisma.product.findMany({ include: productInclude, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  res.json(list.map(serializeAdminProduct));
});

const money = z.number().min(0, 'Preço inválido.').max(100000, 'Preço inválido.').transform((v) => Math.round(v * 100));
const variant = z.object({
  id: id.optional(),
  size: z.string().trim().min(1, 'Informe o tamanho.').max(20),
  color: z.string().trim().min(1, 'Informe a cor.').max(30),
  sku: z.string().trim().max(40).nullish().transform((v) => v || null),
  stock: z.number().int().min(0, 'Estoque não pode ser negativo.').max(100000),
  baseStock: z.number().int().min(0).optional(), // estoque que o admin viu ao abrir a tela (trava contra sobrescrever venda)
  active: z.boolean().default(true),
});
const productFields = {
  name: z.string().trim().min(2, 'Nome muito curto.').max(100),
  description: text(3000).default(''),
  category: z.string().trim().min(2, 'Informe a categoria.').max(60),
  price: money,
  promoPrice: money.nullish(),
  status: z.enum(['active', 'inactive', 'archived']).default('inactive'),
  imageIds: z.array(id).max(8, 'No máximo 8 fotos por produto.').refine((a) => new Set(a).size === a.length, 'Foto repetida.').default([]),
  variants: z.array(variant).min(1, 'Cadastre pelo menos uma variação (tamanho e cor).').max(60),
};
const toData = ({ price, promoPrice, status, ...rest }) => ({
  ...rest,
  ...(price !== undefined && { priceCents: price }),
  ...(promoPrice !== undefined && { promoPriceCents: promoPrice ?? null }),
  ...(status !== undefined && { status: status.toUpperCase() }),
});
const partial = z.object(Object.fromEntries(Object.entries(productFields).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])));

adminStoreRouter.post('/products', validate(z.object(productFields)), async (req, res) => {
  res.status(201).json(serializeAdminProduct(await saveProduct(null, toData(req.valid.body))));
});
adminStoreRouter.patch('/products/:id', validate(partial), async (req, res) => {
  res.json(serializeAdminProduct(await saveProduct(req.params.id, toData(req.valid.body))));
});
adminStoreRouter.delete('/products/:id', async (req, res) => {
  await deleteProduct(req.params.id);
  res.status(204).end();
});
