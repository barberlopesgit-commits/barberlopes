import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { detectImage } from '../lib/images.js';
import { deleteImage, deliveryUrl, uploadImage } from './storage.js';

export const PURPOSES = ['gallery', 'menu', 'product', 'event'];
// Relações que usam uma imagem. Cada módulo novo com imagem entra nesta lista (e no schema com onDelete: Restrict).
const USAGE = ['galleryItems', 'menuItems', 'eventPosters', 'productImages'];
export const ORPHAN_GRACE_MS = 60 * 60 * 1000; // upload sem uso por 1h (formulário abandonado, erro ao salvar) é removido

export async function storeUpload(file, purpose, userId) {
  if (!file) throw new HttpError(400, 'Envie uma imagem.');
  const ext = detectImage(file.buffer);
  if (!ext) throw new HttpError(400, 'Formato inválido. Use JPG, PNG ou WEBP.');
  const up = await uploadImage(file.buffer, { purpose, ext });
  try {
    return await prisma.mediaAsset.create({ data: { ...up, purpose, createdById: userId } });
  } catch (e) {
    await deleteImage(up.publicId).catch(() => {}); // não deixa arquivo sem registro no Cloudinary
    throw e;
  }
}

const usageCount = (asset) => USAGE.reduce((n, rel) => n + asset._count[rel], 0);
const withUsage = { _count: { select: Object.fromEntries(USAGE.map((r) => [r, true])) } };

// Apaga do Cloudinary e do banco SÓ se nenhum registro usa a imagem. Seguro chamar a qualquer momento:
// se o provedor falhar, o registro fica e a rotina de órfãos tenta de novo depois.
export async function purgeIfUnused(assetId) {
  const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId }, include: withUsage });
  if (!asset || usageCount(asset) > 0) return false;
  await deleteImage(asset.publicId);
  try { await prisma.mediaAsset.delete({ where: { id: asset.id } }); }
  catch (e) { if (e.code === 'P2003' || e.code === 'P2025') return false; throw e; } // passou a ser usada (ou já foi removida) nesse meio-tempo
  return true;
}
export const releaseAsset = (assetId) => purgeIfUnused(assetId).catch((e) => console.error('[media] limpeza adiada:', e.message));

// Antes de ligar uma imagem a um item: ela precisa existir, ser da finalidade certa e não estar em uso.
export async function assertFreeAsset(assetId, purpose) {
  const a = await prisma.mediaAsset.findUnique({ where: { id: assetId }, include: withUsage });
  if (!a || a.purpose !== purpose) throw new HttpError(400, 'Imagem inválida. Envie a foto de novo.');
  if (usageCount(a) > 0) throw new HttpError(409, 'Esta imagem já está em uso.');
}

export async function deleteUnusedAsset(assetId) {
  const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId }, include: withUsage });
  if (!asset) throw new HttpError(404, 'Imagem não encontrada.');
  if (usageCount(asset) > 0) throw new HttpError(409, 'Esta imagem ainda está em uso. Remova-a dos itens antes de apagar.');
  await purgeIfUnused(asset.id);
}

// Rotina periódica: imagens enviadas há mais de 1h que nenhum registro usa.
export async function cleanupOrphans() {
  const old = await prisma.mediaAsset.findMany({ where: { createdAt: { lt: new Date(Date.now() - ORPHAN_GRACE_MS) } }, include: withUsage, take: 200 });
  let removed = 0;
  for (const a of old) if (usageCount(a) === 0 && await purgeIfUnused(a.id).catch(() => false)) removed++;
  return removed;
}
export function startMediaCleanup() {
  const tick = () => cleanupOrphans().then((n) => n && console.log(`[media] ${n} imagem(ns) sem uso removida(s)`)).catch((e) => console.error('[media]', e.message));
  setInterval(tick, 60 * 60 * 1000).unref();
}

// Dados enviados ao front: original + versões otimizadas para tela.
export const serializeAsset = (a) => ({
  id: a.id, url: deliveryUrl(a.url, 1600), thumbUrl: deliveryUrl(a.url, 600), width: a.width, height: a.height,
});
