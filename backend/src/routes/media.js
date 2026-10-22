import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { assertFreeAsset, deleteUnusedAsset, PURPOSES, releaseAsset, serializeAsset, storeUpload } from '../services/media.js';

// Tudo aqui é só do administrador (checado no servidor).
export const mediaRouter = Router();
mediaRouter.use(requireAuth, requireAdmin);

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 120, message: { message: 'Muitos envios de imagem. Tente mais tarde.' } });

// Envia a imagem ao Cloudinary e devolve o id do registro. Ela fica "sem uso" até ser ligada a um item;
// se o formulário não for salvo, a rotina de órfãos apaga depois de 1h.
mediaRouter.post('/media', uploadLimiter, upload.single('image'), async (req, res) => {
  const purpose = String(req.body?.purpose || '');
  if (!PURPOSES.includes(purpose)) throw new HttpError(400, 'Finalidade da imagem inválida.');
  const asset = await storeUpload(req.file, purpose, req.user.id);
  res.status(201).json(serializeAsset(asset));
});

mediaRouter.delete('/media/:id', async (req, res) => {
  await deleteUnusedAsset(req.params.id);
  res.status(204).end();
});

/* ---------- Galeria da página inicial ---------- */

const galleryInclude = { asset: true };
const serializeItem = (g) => ({ id: g.id, alt: g.alt, kind: g.kind.toLowerCase(), active: g.active, sortOrder: g.sortOrder, image: serializeAsset(g.asset) });
// work = trabalhos (cortes) | space = o ambiente (seção "Nosso espaço" da página inicial)
const kind = z.enum(['work', 'space']).transform((k) => k.toUpperCase());
const alt = z.string().trim().min(2, 'Descreva a foto (texto alternativo).').max(120);


mediaRouter.get('/gallery', async (req, res) => {
  const items = await prisma.galleryItem.findMany({ include: galleryInclude, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  res.json(items.map(serializeItem));
});

mediaRouter.post('/gallery', validate(z.object({ assetId: z.string().min(1).max(40), alt, kind: kind.default('work'), active: z.boolean().default(true) })), async (req, res) => {
  const { assetId, ...data } = req.valid.body;
  await assertFreeAsset(assetId, 'gallery');
  const last = await prisma.galleryItem.aggregate({ _max: { sortOrder: true } });
  const item = await prisma.galleryItem.create({ data: { ...data, assetId, sortOrder: (last._max.sortOrder ?? -1) + 1 }, include: galleryInclude });
  res.status(201).json(serializeItem(item));
});

// Editar texto, ativar/desativar ou trocar a foto. Ao trocar, a antiga é apagada do Cloudinary (se não estiver em uso).
mediaRouter.patch('/gallery/:id', validate(z.object({ alt: alt.optional(), kind: kind.optional(), active: z.boolean().optional(), assetId: z.string().min(1).max(40).optional() })), async (req, res) => {
  const current = await prisma.galleryItem.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Foto não encontrada.');
  const b = req.valid.body;
  if (b.assetId && b.assetId !== current.assetId) await assertFreeAsset(b.assetId, 'gallery');
  const item = await prisma.galleryItem.update({ where: { id: current.id }, data: b, include: galleryInclude });
  if (b.assetId && b.assetId !== current.assetId) releaseAsset(current.assetId);
  res.json(serializeItem(item));
});

mediaRouter.delete('/gallery/:id', async (req, res) => {
  const current = await prisma.galleryItem.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Foto não encontrada.');
  await prisma.galleryItem.delete({ where: { id: current.id } });
  releaseAsset(current.assetId);
  res.status(204).end();
});

mediaRouter.put('/gallery/order', validate(z.object({ ids: z.array(z.string().min(1).max(40)).max(200) })), async (req, res) => {
  const { ids } = req.valid.body;
  const existing = await prisma.galleryItem.findMany({ select: { id: true } });
  if (ids.length !== existing.length || !existing.every((e) => ids.includes(e.id))) throw new HttpError(400, 'Envie todas as fotos da galeria, uma vez cada.');
  await prisma.$transaction(ids.map((id, i) => prisma.galleryItem.update({ where: { id }, data: { sortOrder: i } })));
  res.status(204).end();
});
