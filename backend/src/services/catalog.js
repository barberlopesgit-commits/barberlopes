import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { assertFreeAsset, releaseAsset, serializeAsset } from './media.js';

export const MAX_QTY_PER_LINE = 10;
export const LOW_STOCK = 3; // "últimas unidades"
export const finalPriceCents = (p) => p.promoPriceCents ?? p.priceCents;

// Tamanhos na ordem de loja de roupa (PP, P, M, G...), depois números (38, 40...), depois o resto em ordem alfabética.
const SIZE_ORDER = ['RN', 'PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'EG', 'EGG', 'U', 'ÚNICO', 'UNICO'];
const sizeRank = (s) => { const i = SIZE_ORDER.indexOf(s.toUpperCase()); return i >= 0 ? [0, i] : /^\d+$/.test(s) ? [1, Number(s)] : [2, 0]; };
export const compareSizes = (a, b) => { const [x, y] = [sizeRank(a), sizeRank(b)]; return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b); };
const byVariant = (a, b) => compareSizes(a.size, b.size) || a.color.localeCompare(b.color);

export const productInclude = { images: { orderBy: { sortOrder: 'asc' }, include: { asset: true } }, variants: { orderBy: [{ size: 'asc' }, { color: 'asc' }] } };

// Visão pública: sem quantidade exata em estoque, só se tem e se está acabando.
export function serializePublicProduct(p) {
  const variants = p.variants.filter((v) => v.active).sort(byVariant).map((v) => ({ id: v.id, size: v.size, color: v.color, available: v.stock > 0, low: v.stock > 0 && v.stock <= LOW_STOCK }));
  return {
    id: p.id, name: p.name, description: p.description, category: p.category,
    price: p.priceCents / 100, promoPrice: p.promoPriceCents != null ? p.promoPriceCents / 100 : null, finalPrice: finalPriceCents(p) / 100,
    images: p.images.map((i) => serializeAsset(i.asset)), variants,
    sizes: [...new Set(variants.map((v) => v.size))].sort(compareSizes), colors: [...new Set(variants.map((v) => v.color))],
    inStock: variants.some((v) => v.available),
  };
}

export const serializeAdminProduct = (p) => ({
  id: p.id, name: p.name, description: p.description, category: p.category, status: p.status.toLowerCase(),
  price: p.priceCents / 100, promoPrice: p.promoPriceCents != null ? p.promoPriceCents / 100 : null,
  images: p.images.map((i) => serializeAsset(i.asset)),
  variants: [...p.variants].sort(byVariant).map((v) => ({ id: v.id, size: v.size, color: v.color, sku: v.sku, stock: v.stock, active: v.active })),
  totalStock: p.variants.reduce((s, v) => s + (v.active ? v.stock : 0), 0),
});

// Carrinho: o navegador só manda variante e quantidade. Preço, nome e disponibilidade saem do banco.
export async function quoteCart(items, db = prisma) {
  const merged = new Map();
  for (const { variantId, qty } of items) merged.set(variantId, (merged.get(variantId) ?? 0) + qty);
  const variants = await db.productVariant.findMany({ where: { id: { in: [...merged.keys()] } }, include: { product: { include: { images: { orderBy: { sortOrder: 'asc' }, take: 1, include: { asset: true } } } } } });
  const byId = new Map(variants.map((v) => [v.id, v]));
  const lines = [...merged].map(([variantId, qty]) => {
    const v = byId.get(variantId);
    if (!v || !v.active || v.product.status !== 'ACTIVE') return { variantId, qty, error: 'Produto indisponível. Remova do carrinho.', maxQty: 0 };
    const unit = finalPriceCents(v.product);
    const maxQty = Math.min(v.stock, MAX_QTY_PER_LINE);
    const error = v.stock <= 0 ? 'Esgotado.' : qty > maxQty ? `Só temos ${maxQty} unidade(s) disponível(is).` : null;
    return {
      variantId, productId: v.productId, name: v.product.name, size: v.size, color: v.color, qty, maxQty, error,
      unitPrice: unit / 100, lineTotal: (unit * qty) / 100, image: v.product.images[0] ? serializeAsset(v.product.images[0].asset) : null,
      _unitCents: unit,
    };
  });
  const totalCents = lines.filter((l) => !l.error).reduce((s, l) => s + l._unitCents * l.qty, 0);
  return { lines, totalCents, ok: lines.length > 0 && lines.every((l) => !l.error) };
}
export const publicQuote = ({ lines, totalCents, ok }) => ({ lines: lines.map(({ _unitCents, ...l }) => l), total: totalCents / 100, ok });

// Salva produto + fotos (lista ordenada de ids) + variantes numa transação. Fotos que saíram são liberadas depois.
export async function saveProduct(productId, data) {
  const { imageIds, variants, ...fields } = data;
  const current = productId ? await prisma.product.findUnique({ where: { id: productId }, include: productInclude }) : null;
  if (productId && !current) throw new HttpError(404, 'Produto não encontrado.');
  const oldAssetIds = current?.images.map((i) => i.assetId) ?? [];
  if (imageIds) for (const id of imageIds) if (!oldAssetIds.includes(id)) await assertFreeAsset(id, 'product');
  if (variants) {
    const keys = variants.map((v) => `${v.size.toLowerCase()}|${v.color.toLowerCase()}`);
    if (new Set(keys).size !== keys.length) throw new HttpError(400, 'Há variações repetidas (mesmo tamanho e cor).');
    const own = new Set(current?.variants.map((v) => v.id));
    if (variants.some((v) => v.id && !own.has(v.id))) throw new HttpError(400, 'Variação inválida.');
  }

  const removedAssets = imageIds ? oldAssetIds.filter((id) => !imageIds.includes(id)) : [];
  const saved = await prisma.$transaction(async (tx) => {
    const p = productId ? await tx.product.update({ where: { id: productId }, data: fields }) : await tx.product.create({ data: fields });
    if (imageIds) {
      await tx.productImage.deleteMany({ where: { productId: p.id, assetId: { notIn: imageIds } } });
      for (const [i, assetId] of imageIds.entries()) {
        await tx.productImage.upsert({ where: { assetId }, update: { sortOrder: i }, create: { productId: p.id, assetId, sortOrder: i } });
      }
    }
    if (variants) {
      const keep = variants.filter((v) => v.id).map((v) => v.id);
      for (const old of current?.variants ?? []) {
        if (keep.includes(old.id)) continue;
        // Variação vendida não pode sumir (histórico de pedidos): é só desativada.
        const sold = tx.orderItem ? await tx.orderItem.count({ where: { variantId: old.id } }) : 0; // pedidos entram na etapa 6b
        if (sold) await tx.productVariant.update({ where: { id: old.id }, data: { active: false } });
        else await tx.productVariant.delete({ where: { id: old.id } });
      }
      for (const v of variants) {
        const { id, baseStock, ...vData } = v;
        if (!id) { await tx.productVariant.create({ data: { ...vData, productId: p.id } }); continue; }
        const before = current.variants.find((x) => x.id === id);
        const { stock, ...rest } = vData;
        await tx.productVariant.update({ where: { id }, data: rest });
        const seen = baseStock ?? before.stock; // o que o admin tinha na tela
        if (stock !== seen) {
          // O admin mudou o estoque: só grava se ninguém vendeu desde que ele abriu a tela.
          const r = await tx.productVariant.updateMany({ where: { id, stock: seen }, data: { stock } });
          if (!r.count) throw new HttpError(409, `O estoque de ${before.size}/${before.color} mudou enquanto você editava (houve venda). Recarregue e confira.`);
        }
      }
    }
    return tx.product.findUnique({ where: { id: p.id }, include: productInclude });
  }).catch((e) => {
    if (e.code === 'P2002') throw new HttpError(409, 'SKU já usado em outro produto.');
    if (/Product_price_check/.test(e.message)) throw new HttpError(400, 'O preço promocional precisa ser menor que o preço normal.');
    throw e;
  });
  removedAssets.forEach(releaseAsset);
  return saved;
}

export async function deleteProduct(productId) {
  const p = await prisma.product.findUnique({ where: { id: productId }, include: { images: true } });
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  try { await prisma.product.delete({ where: { id: p.id } }); }
  catch (e) { if (e.code === 'P2003') throw new HttpError(409, 'Este produto já foi vendido. Arquive em vez de excluir, para manter o histórico dos pedidos.'); throw e; }
  p.images.forEach((i) => releaseAsset(i.assetId));
}
