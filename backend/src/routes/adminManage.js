import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { isDateStr, nowLocal } from '../lib/time.js';
import { nationalPhone, normalizePhone } from '../lib/phone.js';
import { appointmentInclude, serializeAppointment } from '../lib/serialize.js';
import { afterCancel } from '../services/events.js';

// Cadastros do painel: serviços, equipe (barbeiros), clientes, agenda geral e administradores.
export const adminManageRouter = Router();
adminManageRouter.use(requireAuth, requireAdmin);

const id = z.string().min(1).max(40);
const date = z.string().refine(isDateStr, 'Data inválida.');
// "Corte Degradê" -> "corte-degrade" (id legível); repete com -2, -3... se já existir.
async function slugFor(model, name) {
  const base = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'item';
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (!await prisma[model].findUnique({ where: { id: slug } })) return slug;
  }
}
const partialOf = (shape) => z.object(Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])));

/* ---------- Serviços ---------- */

const serializeService = (s) => ({ id: s.id, name: s.name, description: s.description, price: s.priceCents / 100, duration: s.duration, active: s.active, sortOrder: s.sortOrder });
const serviceFields = {
  name: z.string().trim().min(2, 'Nome muito curto.').max(60),
  description: z.string().trim().max(300).default(''),
  price: z.number().min(0, 'Preço inválido.').max(100000).transform((v) => Math.round(v * 100)),
  duration: z.number().int().min(5, 'Duração mínima de 5 min.').max(480, 'Duração máxima de 8 h.').refine((v) => v % 5 === 0, 'Use múltiplos de 5 minutos.'),
  active: z.boolean().default(true),
};
const toServiceData = ({ price, ...rest }) => ({ ...rest, ...(price !== undefined && { priceCents: price }) });

adminManageRouter.get('/services', async (req, res) => {
  res.json((await prisma.service.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })).map(serializeService));
});
adminManageRouter.post('/services', validate(z.object(serviceFields)), async (req, res) => {
  const last = await prisma.service.aggregate({ _max: { sortOrder: true } });
  const s = await prisma.service.create({ data: { ...toServiceData(req.valid.body), id: await slugFor('service', req.valid.body.name), sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  res.status(201).json(serializeService(s));
});
// Mudar preço/duração vale para novos agendamentos: os já marcados guardam o valor do momento da reserva.
// Serviço não é excluído (há histórico de agendamentos, comissões e planos): desative para tirar do site.
adminManageRouter.patch('/services/:id', validate(partialOf(serviceFields)), async (req, res) => {
  if (!await prisma.service.findUnique({ where: { id: req.params.id } })) throw new HttpError(404, 'Serviço não encontrado.');
  res.json(serializeService(await prisma.service.update({ where: { id: req.params.id }, data: toServiceData(req.valid.body) })));
});
adminManageRouter.put('/services/order', validate(z.object({ ids: z.array(id).max(200) })), async (req, res) => {
  const all = await prisma.service.findMany({ select: { id: true } });
  if (req.valid.body.ids.length !== all.length || !all.every((s) => req.valid.body.ids.includes(s.id))) throw new HttpError(400, 'Envie todos os serviços, uma vez cada.');
  await prisma.$transaction(req.valid.body.ids.map((sid, i) => prisma.service.update({ where: { id: sid }, data: { sortOrder: i } })));
  res.status(204).end();
});

/* ---------- Equipe (barbeiros) ---------- */

const phone = z.string().trim().max(20).nullable().transform((v, ctx) => {
  if (!v) return null;
  const n = normalizePhone(v);
  if (!n) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'WhatsApp inválido. Use DDD + número.' }); return z.NEVER; }
  return n;
});
const barberFields = { name: z.string().trim().min(2, 'Nome muito curto.').max(60), specialty: z.string().trim().max(80).default(''), whatsapp: phone.default(null), active: z.boolean().default(true) };
async function serializeBarbers(where = {}) {
  const today = nowLocal().date;
  const list = await prisma.barber.findMany({ where, include: { user: { select: { id: true, email: true, name: true } } }, orderBy: { name: 'asc' } });
  const future = await prisma.appointment.groupBy({ by: ['barberId'], where: { status: 'CONFIRMED', date: { gte: today } }, _count: true });
  return list.map((b) => ({
    id: b.id, name: b.name, specialty: b.specialty, whatsapp: nationalPhone(b.whatsapp), active: b.active,
    account: b.user ? { id: b.user.id, email: b.user.email, name: b.user.name } : null,
    googleConnected: !!b.googleRefreshTokenEnc, futureAppointments: future.find((f) => f.barberId === b.id)?._count ?? 0,
  }));
}
adminManageRouter.get('/barbers', async (req, res) => res.json(await serializeBarbers()));
adminManageRouter.post('/barbers', validate(z.object(barberFields)), async (req, res) => {
  const b = await prisma.barber.create({ data: { ...req.valid.body, id: await slugFor('barber', req.valid.body.name) } });
  res.status(201).json((await serializeBarbers({ id: b.id }))[0]);
});
adminManageRouter.patch('/barbers/:id', validate(partialOf(barberFields)), async (req, res) => {
  const b = await prisma.barber.findUnique({ where: { id: req.params.id } });
  if (!b) throw new HttpError(404, 'Barbeiro não encontrado.');
  if (req.valid.body.active === false && b.active) {
    const future = await prisma.appointment.count({ where: { barberId: b.id, status: 'CONFIRMED', date: { gte: nowLocal().date } } });
    if (future) throw new HttpError(409, `${b.name} tem ${future} agendamento(s) futuro(s). Cancele ou remarque antes de desativar.`);
  }
  await prisma.barber.update({ where: { id: b.id }, data: req.valid.body });
  res.json((await serializeBarbers({ id: b.id }))[0]);
});
// Liga uma conta (criada pelo site) ao barbeiro: ela passa a ver o painel do barbeiro. Substitui o script barber:link.
adminManageRouter.put('/barbers/:id/account', validate(z.object({ email: z.string().trim().toLowerCase().email('E-mail inválido.') })), async (req, res) => {
  const b = await prisma.barber.findUnique({ where: { id: req.params.id } });
  if (!b) throw new HttpError(404, 'Barbeiro não encontrado.');
  const u = await prisma.user.findUnique({ where: { email: req.valid.body.email }, include: { barber: true } });
  if (!u) throw new HttpError(404, 'Nenhuma conta com esse e-mail. Peça para a pessoa criar a conta no site primeiro.');
  if (u.role === 'ADMIN') throw new HttpError(409, 'Esta conta é de administrador. Use outra conta para o barbeiro.');
  if (u.barber && u.barber.id !== b.id) throw new HttpError(409, `Esta conta já está ligada ao barbeiro ${u.barber.name}.`);
  await prisma.$transaction([
    ...(b.userId && b.userId !== u.id ? [prisma.user.update({ where: { id: b.userId }, data: { role: 'CLIENT', tokenVersion: { increment: 1 } } })] : []),
    prisma.barber.update({ where: { id: b.id }, data: { userId: u.id } }),
    prisma.user.update({ where: { id: u.id }, data: { role: 'BARBER' } }),
  ]);
  res.json((await serializeBarbers({ id: b.id }))[0]);
});
adminManageRouter.delete('/barbers/:id/account', async (req, res) => {
  const b = await prisma.barber.findUnique({ where: { id: req.params.id } });
  if (!b?.userId) throw new HttpError(404, 'Este barbeiro não tem conta ligada.');
  // tokenVersion++ derruba a sessão aberta com o acesso de barbeiro.
  await prisma.$transaction([
    prisma.barber.update({ where: { id: b.id }, data: { userId: null } }),
    prisma.user.update({ where: { id: b.userId }, data: { role: 'CLIENT', tokenVersion: { increment: 1 } } }),
  ]);
  res.json((await serializeBarbers({ id: b.id }))[0]);
});

/* ---------- Clientes ---------- */

adminManageRouter.get('/clients', validate(z.object({ q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }), 'query'), async (req, res) => {
  const { q, page } = req.valid.query;
  const digits = q?.replace(/\D/g, '');
  const where = { role: 'CLIENT', ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, ...(digits?.length >= 4 ? [{ phone: { contains: digits } }] : [])] }) };
  const [total, users] = await Promise.all([prisma.user.count({ where }), prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 })]);
  const ids = users.map((u) => u.id);
  const today = nowLocal().date;
  const [visits, next, subs, orders] = await Promise.all([
    prisma.appointment.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'COMPLETED' }, _count: true, _max: { date: true } }),
    prisma.appointment.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'CONFIRMED', date: { gte: today } }, _min: { date: true } }),
    prisma.subscription.findMany({ where: { userId: { in: ids }, status: { not: 'CANCELLED' } }, select: { userId: true, status: true, planName: true } }),
    prisma.order.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: { in: ['PAID', 'READY_FOR_PICKUP', 'DELIVERED'] } }, _count: true, _sum: { totalCents: true } }),
  ]);
  const by = (rows, uid) => rows.find((r) => r.userId === uid);
  res.json({
    total, page, pageSize: 50,
    clients: users.map((u) => ({
      id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), since: u.createdAt,
      visits: by(visits, u.id)?._count ?? 0, lastVisit: by(visits, u.id)?._max.date ?? null, nextAppointment: by(next, u.id)?._min.date ?? null,
      vip: by(subs, u.id) ? { status: by(subs, u.id).status.toLowerCase(), plan: by(subs, u.id).planName } : null,
      orders: by(orders, u.id)?._count ?? 0, spentStore: (by(orders, u.id)?._sum.totalCents ?? 0) / 100,
    })),
  });
});

adminManageRouter.get('/clients/:id', async (req, res) => {
  const u = await prisma.user.findFirst({ where: { id: req.params.id, role: 'CLIENT' } });
  if (!u) throw new HttpError(404, 'Cliente não encontrado.');
  const [appointments, orders, subscription] = await Promise.all([
    prisma.appointment.findMany({ where: { userId: u.id }, include: appointmentInclude, orderBy: [{ date: 'desc' }, { startMin: 'desc' }], take: 30 }),
    prisma.order.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, number: true, status: true, totalCents: true, createdAt: true } }),
    prisma.subscription.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, select: { planName: true, status: true, paidUntil: true, priceCents: true } }),
  ]);
  res.json({
    id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), since: u.createdAt,
    appointments: appointments.map(serializeAppointment),
    orders: orders.map((o) => ({ ...o, status: o.status.toLowerCase(), total: o.totalCents / 100, totalCents: undefined })),
    subscription: subscription && { ...subscription, status: subscription.status.toLowerCase(), price: subscription.priceCents / 100, priceCents: undefined },
  });
});

/* ---------- Agenda geral ---------- */

adminManageRouter.get('/appointments', validate(z.object({
  from: date.optional(), to: date.optional(), barberId: z.string().max(40).optional(),
  status: z.enum(['confirmed', 'completed', 'no_show', 'cancelled']).optional(),
}), 'query'), async (req, res) => {
  const q = req.valid.query;
  const from = q.from ?? nowLocal().date, to = q.to ?? from;
  if (from > to) throw new HttpError(400, 'A data inicial precisa ser antes da final.');
  const list = await prisma.appointment.findMany({
    where: { date: { gte: from, lte: to }, ...(q.barberId && { barberId: q.barberId }), ...(q.status && { status: q.status.toUpperCase() }) },
    include: appointmentInclude, orderBy: [{ date: 'asc' }, { startMin: 'asc' }], take: 500,
  });
  res.json({ from, to, appointments: list.map(serializeAppointment) });
});

// A barbearia cancela um horário (ex.: barbeiro doente). O cliente é avisado como no cancelamento pelo barbeiro.
adminManageRouter.patch('/appointments/:id/cancel', async (req, res) => {
  const r = await prisma.appointment.updateMany({ where: { id: req.params.id, status: 'CONFIRMED' }, data: { status: 'CANCELLED' } });
  if (!r.count) throw new HttpError(409, 'Só agendamentos confirmados podem ser cancelados.');
  const a = await prisma.appointment.findUnique({ where: { id: req.params.id }, include: appointmentInclude });
  afterCancel(a, 'barber');
  res.json(serializeAppointment(a));
});

/* ---------- Administradores (permissões) ---------- */

adminManageRouter.get('/team/admins', async (req, res) => {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, email: true, createdAt: true } });
  res.json(admins.map((a) => ({ ...a, you: a.id === req.user.id })));
});
adminManageRouter.post('/team/admins', validate(z.object({ email: z.string().trim().toLowerCase().email('E-mail inválido.') })), async (req, res) => {
  const u = await prisma.user.findUnique({ where: { email: req.valid.body.email }, include: { barber: true } });
  if (!u) throw new HttpError(404, 'Nenhuma conta com esse e-mail. Peça para a pessoa criar a conta no site primeiro.');
  if (u.barber) throw new HttpError(409, `Esta conta está ligada ao barbeiro ${u.barber.name}. O administrador deve ser uma conta separada.`);
  if (u.role === 'ADMIN') throw new HttpError(409, 'Esta conta já é administradora.');
  await prisma.user.update({ where: { id: u.id }, data: { role: 'ADMIN' } });
  res.status(201).json({ id: u.id, name: u.name, email: u.email });
});
adminManageRouter.delete('/team/admins/:userId', async (req, res) => {
  if (req.params.userId === req.user.id) throw new HttpError(409, 'Você não pode tirar o seu próprio acesso. Peça a outro administrador.');
  const r = await prisma.user.updateMany({ where: { id: req.params.userId, role: 'ADMIN' }, data: { role: 'CLIENT', tokenVersion: { increment: 1 } } });
  if (!r.count) throw new HttpError(404, 'Administrador não encontrado.');
  res.status(204).end();
});
