import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { isDateStr, nowLocal, TIME_RE } from '../lib/time.js';
import { assertFreeAsset, releaseAsset, serializeAsset } from '../services/media.js';
import { registrationState } from '../services/eventRegistrations.js';
import { MIN_CHARGE_CENTS } from '../services/orders.js';

// Cardápio e eventos: leitura pública (só o que está ativo/publicado) e gestão pelo administrador.
export const publicContentRouter = Router();
export const adminContentRouter = Router();
adminContentRouter.use(requireAuth, requireAdmin);

const id = z.string().min(1).max(40);
const price = z.number({ invalid_type_error: 'Informe o preço.' }).min(0, 'Preço inválido.').max(100000, 'Preço inválido.').transform((v) => Math.round(v * 100));
const orderSchema = z.object({ ids: z.array(id).max(500) });
const img = (a) => (a ? serializeAsset(a) : null);
// Versão de edição parcial: todos os campos opcionais e sem valores padrão (o que não vier, não muda).
// A imagem (imageId/posterId) mantém o null, que significa "remover a imagem".
const partialOf = (fields, keepNull) => z.object(Object.fromEntries(Object.entries(fields)
  .map(([k, v]) => [k, k === keepNull ? v : (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])));

// Troca a imagem de um registro: valida a nova (livre e da finalidade certa) e devolve a antiga para liberar depois.
async function nextImage(newId, oldId, purpose) {
  if (newId === undefined || newId === oldId) return { data: {}, release: null };
  if (newId) await assertFreeAsset(newId, purpose);
  return { data: { [purpose === 'event' ? 'posterId' : 'imageId']: newId }, release: oldId };
}
async function reorder(model, where, ids) {
  const existing = await prisma[model].findMany({ where, select: { id: true } });
  if (ids.length !== existing.length || !existing.every((e) => ids.includes(e.id))) throw new HttpError(400, 'Envie todos os itens, uma vez cada.');
  await prisma.$transaction(ids.map((x, i) => prisma[model].update({ where: { id: x }, data: { sortOrder: i } })));
}

/* ---------- Cardápio ---------- */

const serializeItem = (m) => ({
  id: m.id, categoryId: m.categoryId, name: m.name, description: m.description, price: m.priceCents / 100,
  available: m.available, active: m.active, sortOrder: m.sortOrder, image: img(m.image),
});
const itemOrder = [{ sortOrder: 'asc' }, { createdAt: 'asc' }];

// Público: só categorias ativas com pelo menos um item ativo. Item indisponível aparece marcado como tal.
publicContentRouter.get('/menu', async (req, res) => {
  const cats = await prisma.menuCategory.findMany({
    where: { active: true }, orderBy: itemOrder,
    include: { items: { where: { active: true }, orderBy: itemOrder, include: { image: true } } },
  });
  res.set('Cache-Control', 'no-cache').json(cats.filter((c) => c.items.length).map((c) => ({
    id: c.id, name: c.name,
    items: c.items.map(({ id: itemId, name, description, priceCents, available, image }) => ({ id: itemId, name, description, price: priceCents / 100, available, image: img(image) })),
  })));
});

adminContentRouter.get('/menu', async (req, res) => {
  const cats = await prisma.menuCategory.findMany({ orderBy: itemOrder, include: { items: { orderBy: itemOrder, include: { image: true } } } });
  res.json(cats.map((c) => ({ id: c.id, name: c.name, active: c.active, items: c.items.map(serializeItem) })));
});

const catName = z.string().trim().min(2, 'Nome da categoria muito curto.').max(60);
const uniqueName = (e) => { if (e.code === 'P2002') throw new HttpError(409, 'Já existe uma categoria com esse nome.'); throw e; };

adminContentRouter.post('/menu/categories', validate(z.object({ name: catName })), async (req, res) => {
  const last = await prisma.menuCategory.aggregate({ _max: { sortOrder: true } });
  const c = await prisma.menuCategory.create({ data: { name: req.valid.body.name, sortOrder: (last._max.sortOrder ?? -1) + 1 } }).catch(uniqueName);
  res.status(201).json({ id: c.id, name: c.name, active: c.active, items: [] });
});
adminContentRouter.patch('/menu/categories/:id', validate(z.object({ name: catName.optional(), active: z.boolean().optional() })), async (req, res) => {
  const c = await prisma.menuCategory.update({ where: { id: req.params.id }, data: req.valid.body })
    .catch((e) => { if (e.code === 'P2025') throw new HttpError(404, 'Categoria não encontrada.'); return uniqueName(e); });
  res.json({ id: c.id, name: c.name, active: c.active });
});
adminContentRouter.delete('/menu/categories/:id', async (req, res) => {
  const c = await prisma.menuCategory.findUnique({ where: { id: req.params.id }, include: { _count: { select: { items: true } } } });
  if (!c) throw new HttpError(404, 'Categoria não encontrada.');
  if (c._count.items) throw new HttpError(409, 'Mova ou exclua os itens desta categoria antes de apagá-la.');
  await prisma.menuCategory.delete({ where: { id: c.id } });
  res.status(204).end();
});
adminContentRouter.put('/menu/categories/order', validate(orderSchema), async (req, res) => {
  await reorder('menuCategory', {}, req.valid.body.ids);
  res.status(204).end();
});

const itemFields = {
  name: z.string().trim().min(2, 'Nome muito curto.').max(80),
  description: z.string().trim().max(300).default(''),
  price, categoryId: id,
  imageId: id.nullable().optional(),
  available: z.boolean().default(true), active: z.boolean().default(true),
};
const toItemData = ({ price: priceCents, ...rest }) => ({ ...rest, ...(priceCents !== undefined && { priceCents }) });
async function assertCategory(categoryId) {
  if (categoryId && !await prisma.menuCategory.findUnique({ where: { id: categoryId } })) throw new HttpError(400, 'Categoria não encontrada.');
}

adminContentRouter.post('/menu/items', validate(z.object(itemFields)), async (req, res) => {
  const { imageId, ...b } = req.valid.body;
  await assertCategory(b.categoryId);
  if (imageId) await assertFreeAsset(imageId, 'menu');
  const last = await prisma.menuItem.aggregate({ where: { categoryId: b.categoryId }, _max: { sortOrder: true } });
  const m = await prisma.menuItem.create({ data: { ...toItemData(b), imageId: imageId ?? null, sortOrder: (last._max.sortOrder ?? -1) + 1 }, include: { image: true } });
  res.status(201).json(serializeItem(m));
});

adminContentRouter.patch('/menu/items/:id', validate(partialOf(itemFields, 'imageId')), async (req, res) => {
  const current = await prisma.menuItem.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Item não encontrado.');
  const { imageId, ...b } = req.valid.body;
  await assertCategory(b.categoryId);
  const swap = await nextImage(imageId, current.imageId, 'menu');
  const moved = b.categoryId && b.categoryId !== current.categoryId;
  const sortOrder = moved ? ((await prisma.menuItem.aggregate({ where: { categoryId: b.categoryId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1 : undefined;
  const m = await prisma.menuItem.update({ where: { id: current.id }, data: { ...toItemData(b), ...swap.data, ...(moved && { sortOrder }) }, include: { image: true } });
  if (swap.release) releaseAsset(swap.release);
  res.json(serializeItem(m));
});
adminContentRouter.delete('/menu/items/:id', async (req, res) => {
  const current = await prisma.menuItem.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Item não encontrado.');
  await prisma.menuItem.delete({ where: { id: current.id } });
  if (current.imageId) releaseAsset(current.imageId);
  res.status(204).end();
});
adminContentRouter.put('/menu/categories/:id/items/order', validate(orderSchema), async (req, res) => {
  await reorder('menuItem', { categoryId: req.params.id }, req.valid.body.ids);
  res.status(204).end();
});

/* ---------- Eventos ---------- */

const serializeEvent = (e) => ({
  id: e.id, title: e.title, description: e.description, lineup: e.lineup, date: e.date, startTime: e.startTime, endTime: e.endTime,
  location: e.location, priceInfo: e.priceInfo, status: e.status.toLowerCase(), poster: img(e.poster),
  // Inscrição pelo site: valor (0 = gratuita), vagas e situação calculada no servidor (open | full | closed).
  registrationOpen: e.registrationOpen, fee: (e.feeCents ?? 0) / 100, capacity: e.capacity,
  spotsLeft: e.capacity != null ? Math.max(0, e.capacity - e.seatsTaken) : null, registration: registrationState(e),
});
const serializeAdminEvent = (e) => ({ ...serializeEvent(e), seatsTaken: e.seatsTaken });

// Público: só publicados. "Próximos" inclui o dia de hoje; "anteriores" são os já realizados (últimos 12).
publicContentRouter.get('/events', async (req, res) => {
  const today = nowLocal().date;
  const [upcoming, past] = await Promise.all([
    prisma.event.findMany({ where: { status: 'PUBLISHED', date: { gte: today } }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }], include: { poster: true } }),
    prisma.event.findMany({ where: { status: 'PUBLISHED', date: { lt: today } }, orderBy: [{ date: 'desc' }, { startTime: 'desc' }], take: 12, include: { poster: true } }),
  ]);
  const pub = ({ status: _s, ...e }) => e;
  res.set('Cache-Control', 'no-cache').json({ upcoming: upcoming.map(serializeEvent).map(pub), past: past.map(serializeEvent).map(pub) });
});

adminContentRouter.get('/events', async (req, res) => {
  const list = await prisma.event.findMany({ orderBy: [{ date: 'desc' }, { startTime: 'desc' }], include: { poster: true } });
  res.json(list.map(serializeAdminEvent));
});

const eventFields = {
  title: z.string().trim().min(3, 'Título muito curto.').max(100),
  description: z.string().trim().max(2000).default(''),
  lineup: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  date: z.string().refine(isDateStr, 'Data inválida.'),
  startTime: z.string().regex(TIME_RE, 'Horário inválido.'),
  endTime: z.string().regex(TIME_RE, 'Horário inválido.').nullable().default(null), // pode passar da meia-noite
  location: z.string().trim().min(2, 'Informe o local.').max(120),
  priceInfo: z.string().trim().max(80).nullable().default(null),
  posterId: id.nullable().optional(),
  status: z.enum(['draft', 'published', 'archived']).default('draft').transform((s) => s.toUpperCase()),
  registrationOpen: z.boolean().default(false),
  // R$ 0 = gratuita. Paga: mínimo do Asaas (R$ 5,00).
  // .default por fora: na edição parcial (partialOf) ele é removido e o valor atual não muda.
  fee: z.number().min(0).max(100000).transform((v) => Math.round(v * 100))
    .refine((c) => c === 0 || c >= MIN_CHARGE_CENTS, 'Inscrição paga precisa ser de pelo menos R$ 5,00 (mínimo do meio de pagamento). Use R$ 0 para gratuita.').default(0),
  capacity: z.number().int().min(1, 'Mínimo de 1 vaga.').max(100000).nullable().default(null),
};
const toEventData = ({ fee, ...b }) => ({ ...b, ...(fee !== undefined && { feeCents: fee || null }) });

adminContentRouter.post('/events', validate(z.object(eventFields)), async (req, res) => {
  const { posterId, ...b } = req.valid.body;
  if (posterId) await assertFreeAsset(posterId, 'event');
  const e = await prisma.event.create({ data: { ...toEventData(b), posterId: posterId ?? null }, include: { poster: true } });
  res.status(201).json(serializeAdminEvent(e));
});

// Editar dados, trocar o cartaz ou mudar a situação (publicar, despublicar = rascunho, arquivar).
adminContentRouter.patch('/events/:id', validate(partialOf(eventFields, 'posterId')), async (req, res) => {
  const current = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Evento não encontrado.');
  const { posterId, ...b } = req.valid.body;
  if (b.capacity != null && b.capacity < current.seatsTaken) throw new HttpError(409, `Já há ${current.seatsTaken} vaga(s) ocupada(s). O limite não pode ficar abaixo disso.`);
  const swap = await nextImage(posterId, current.posterId, 'event');
  const e = await prisma.event.update({ where: { id: current.id }, data: { ...toEventData(b), ...swap.data }, include: { poster: true } });
  if (swap.release) releaseAsset(swap.release);
  res.json(serializeAdminEvent(e));
});

// Só rascunhos podem ser excluídos; evento que já foi ao ar é arquivado para manter o histórico.
adminContentRouter.delete('/events/:id', async (req, res) => {
  const current = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!current) throw new HttpError(404, 'Evento não encontrado.');
  if (current.status !== 'DRAFT') throw new HttpError(409, 'Só rascunhos podem ser excluídos. Arquive o evento para tirá-lo do site e manter o histórico.');
  if (await prisma.eventRegistration.count({ where: { eventId: current.id } })) throw new HttpError(409, 'Este evento tem inscrições. Arquive em vez de excluir.');
  await prisma.event.delete({ where: { id: current.id } });
  if (current.posterId) releaseAsset(current.posterId);
  res.status(204).end();
});
