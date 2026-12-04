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
import * as google from '../services/google.js';
import { awaitingPaymentWhere, onAppointmentCompleted, syncAppointmentEntry } from '../services/finance.js';
import { coverageDetail, recordUsage } from '../services/vip.js';
import { byPriority, resolveServices } from '../services/scheduling.js';
import { afterSale, closeComanda, comandaCatalog, comandaOf, editComanda, comandaSchema, createSaleInTx, createWalkIn, walkInSchema, saleItemSchema, serializeSale } from '../services/comanda.js';
import { getBarberSchedule, saveBarberSchedule, scheduleInput, scheduleSchema } from '../services/barberHours.js';
import { getNumberSetting, RETURN_DISCOUNT, RETURN_DISCOUNT_DAYS, setSetting } from '../services/settings.js';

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

const serializeService = (s) => ({ id: s.id, name: s.name, description: s.description, price: s.priceCents / 100, duration: s.duration, active: s.active, kids: s.kids, sortOrder: s.sortOrder, includes: s.includes });
const serviceFields = {
  name: z.string().trim().min(2, 'Nome muito curto.').max(60),
  description: z.string().trim().max(300).default(''),
  price: z.number().min(0, 'Preço inválido.').max(100000).transform((v) => Math.round(v * 100)),
  duration: z.number().int().min(5, 'Duração mínima de 5 min.').max(480, 'Duração máxima de 8 h.').refine((v) => v % 5 === 0, 'Use múltiplos de 5 minutos.'),
  active: z.boolean().default(true),
  kids: z.boolean().default(false), // corte infantil: o cliente escolhe quantas crianças; só barbeiros que cortam infantil
  includes: z.array(id).max(10).default([]), // combo: os serviços que ele junta (o plano VIP com o combo cobre cada um)
};
// Partes do combo: serviços que existem, sem ele mesmo e sem outro combo dentro.
async function checkIncludes(selfId, includes) {
  if (!includes?.length) return;
  if (includes.includes(selfId)) throw new HttpError(400, 'Um combo não pode incluir ele mesmo.');
  const found = await prisma.service.findMany({ where: { id: { in: includes } } });
  if (found.length !== new Set(includes).size) throw new HttpError(400, 'Serviço do combo não encontrado.');
  if (found.some((x) => x.includes.length)) throw new HttpError(400, 'Um combo não pode incluir outro combo.');
}
const toServiceData = ({ price, ...rest }) => ({ ...rest, ...(price !== undefined && { priceCents: price }) });

adminManageRouter.get('/services', async (req, res) => {
  res.json((await prisma.service.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })).map(serializeService));
});
adminManageRouter.post('/services', validate(z.object(serviceFields)), async (req, res) => {
  await checkIncludes(null, req.valid.body.includes);
  const last = await prisma.service.aggregate({ _max: { sortOrder: true } });
  const s = await prisma.service.create({ data: { ...toServiceData(req.valid.body), id: await slugFor('service', req.valid.body.name), sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  res.status(201).json(serializeService(s));
});
// Mudar preço/duração vale para novos agendamentos: os já marcados guardam o valor do momento da reserva.
// Serviço não é excluído (há histórico de agendamentos, comissões e planos): desative para tirar do site.
adminManageRouter.patch('/services/:id', validate(partialOf(serviceFields)), async (req, res) => {
  if (!await prisma.service.findUnique({ where: { id: req.params.id } })) throw new HttpError(404, 'Serviço não encontrado.');
  await checkIncludes(req.params.id, req.valid.body.includes);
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
const barberFields = { name: z.string().trim().min(2, 'Nome muito curto.').max(60), specialty: z.string().trim().max(80).default(''), kids: z.boolean().default(false), whatsapp: phone.default(null), active: z.boolean().default(true),
  onlineBooking: z.boolean().default(true), // false: fora do agendamento (site e recepção); os atendimentos dele são lançados no balcão
  priority: z.number().int().min(0).max(99).default(0) }; // ordem no "Sem preferência" (1 = primeiro; 0 = sem ordem)
async function serializeBarbers(where = {}) {
  const today = nowLocal().date;
  const list = (await prisma.barber.findMany({ where, include: { user: { select: { id: true, email: true, name: true } } } })).sort(byPriority);
  const future = await prisma.appointment.groupBy({ by: ['barberId'], where: { status: 'CONFIRMED', date: { gte: today } }, _count: true });
  return list.map((b) => ({
    id: b.id, name: b.name, specialty: b.specialty, kids: b.kids, whatsapp: nationalPhone(b.whatsapp), active: b.active, onlineBooking: b.onlineBooking, priority: b.priority, removedAt: b.removedAt,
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
// Remover da equipe. Sem histórico (cadastrado por engano), apaga de vez. Com atendimentos ou comissões, arquiva:
// some da lista e do agendamento, a conta volta a ser de cliente e o Google Agenda é desconectado; o histórico fica.
adminManageRouter.delete('/barbers/:id', async (req, res) => {
  const b = await prisma.barber.findUnique({ where: { id: req.params.id } });
  if (!b || b.removedAt) throw new HttpError(404, 'Barbeiro não encontrado.');
  const [future, pending, history] = await Promise.all([
    prisma.appointment.count({ where: { barberId: b.id, status: 'CONFIRMED', date: { gte: nowLocal().date } } }),
    prisma.commission.aggregate({ where: { barberId: b.id, status: 'PENDING' }, _sum: { commissionCents: true }, _count: true }),
    Promise.all([prisma.appointment.count({ where: { barberId: b.id } }), prisma.commission.count({ where: { barberId: b.id } }), prisma.commissionPayout.count({ where: { barberId: b.id } }), prisma.saleItem.count({ where: { sellerBarberId: b.id } })]).then((n) => n.reduce((a, x) => a + x, 0)),
  ]);
  if (future) throw new HttpError(409, `${b.name} tem ${future} agendamento(s) futuro(s). Cancele ou remarque antes de remover.`);
  if (pending._count) throw new HttpError(409, `${b.name} tem ${(pending._sum.commissionCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de comissão a pagar. Registre o pagamento em Financeiro antes de remover.`);
  if (b.googleRefreshTokenEnc) await google.disconnect(b);
  const account = b.userId ? [prisma.user.update({ where: { id: b.userId }, data: { role: 'CLIENT', tokenVersion: { increment: 1 } } })] : [];
  if (!history) {
    await prisma.$transaction([...account, prisma.barber.delete({ where: { id: b.id } })]); // horários, bloqueios e regras saem junto
    return res.json({ removed: 'deleted' });
  }
  await prisma.$transaction([...account, prisma.barber.update({ where: { id: b.id }, data: { active: false, removedAt: new Date(), userId: null } })]);
  res.json({ removed: 'archived' });
});
// Volta para a equipe como inativo: o dono revisa, liga a conta e ativa.
adminManageRouter.post('/barbers/:id/restore', async (req, res) => {
  const r = await prisma.barber.updateMany({ where: { id: req.params.id, removedAt: { not: null } }, data: { removedAt: null } });
  if (!r.count) throw new HttpError(404, 'Barbeiro removido não encontrado.');
  res.json((await serializeBarbers({ id: req.params.id }))[0]);
});

// Horário semanal de qualquer barbeiro (o dono também edita; mesmas regras do painel do barbeiro).
const barberExists = async (id) => { if (!await prisma.barber.findUnique({ where: { id } })) throw new HttpError(404, 'Barbeiro não encontrado.'); };
adminManageRouter.get('/barbers/:id/hours', async (req, res) => { await barberExists(req.params.id); res.json(await getBarberSchedule(req.params.id)); });
adminManageRouter.put('/barbers/:id/hours', validate(scheduleSchema), async (req, res) => {
  await barberExists(req.params.id);
  res.json(await saveBarberSchedule(req.params.id, scheduleInput(req.valid.body)));
});

// Liga uma conta (criada pelo site) ao barbeiro: ela passa a ver o painel do barbeiro. Substitui o script barber:link.
adminManageRouter.put('/barbers/:id/account', validate(z.object({ email: z.string().trim().toLowerCase().email('E-mail inválido.') })), async (req, res) => {
  const b = await prisma.barber.findUnique({ where: { id: req.params.id } });
  if (!b) throw new HttpError(404, 'Barbeiro não encontrado.');
  if (b.removedAt) throw new HttpError(409, 'Este barbeiro foi removido da equipe. Restaure antes de ligar uma conta.');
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
  const where = { role: 'CLIENT', deletedAt: null, ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, ...(digits?.length >= 4 ? [{ phone: { contains: digits } }] : [])] }) };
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
  const u = await prisma.user.findFirst({ where: { id: req.params.id, role: 'CLIENT', deletedAt: null } });
  if (!u) throw new HttpError(404, 'Cliente não encontrado.');
  const [appointments, orders, subscription] = await Promise.all([
    prisma.appointment.findMany({ where: { userId: u.id }, include: appointmentInclude, orderBy: [{ date: 'desc' }, { startMin: 'desc' }], take: 30 }),
    prisma.order.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, number: true, status: true, totalCents: true, createdAt: true } }),
    prisma.subscription.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, select: { planName: true, status: true, paidUntil: true, priceCents: true } }),
  ]);
  const entries = await prisma.financialEntry.findMany({ where: { sourceType: 'appointment', sourceId: { in: appointments.map((a) => a.id) } } });
  res.json({
    id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), since: u.createdAt,
    appointments: appointments.map((a) => withPayment(a, entries.find((e) => e.sourceId === a.id))),
    orders: orders.map((o) => ({ ...o, status: o.status.toLowerCase(), total: o.totalCents / 100, totalCents: undefined })),
    subscription: subscription && { ...subscription, status: subscription.status.toLowerCase(), price: subscription.priceCents / 100, priceCents: undefined },
  });
});

/* ---------- Mensagem de retorno (15 dias) ---------- */

// Percentual do desconto que vai na mensagem dos 15 dias (0 = só o convite, sem desconto). Vale por 7 dias.
adminManageRouter.get('/settings/return-promo', async (req, res) => res.json({ percent: await getNumberSetting(RETURN_DISCOUNT), days: RETURN_DISCOUNT_DAYS }));
adminManageRouter.put('/settings/return-promo', validate(z.object({ percent: z.number().int('Use um número inteiro.').min(0).max(50, 'No máximo 50%.') })), async (req, res) => {
  await setSetting(RETURN_DISCOUNT, req.valid.body.percent);
  res.json({ percent: req.valid.body.percent, days: RETURN_DISCOUNT_DAYS });
});

/* ---------- Agenda geral ---------- */

adminManageRouter.get('/appointments', validate(z.object({
  from: date.optional(), to: date.optional(), barberId: z.string().max(40).optional(),
  status: z.enum(['confirmed', 'completed', 'no_show', 'cancelled']).optional(),
  pending: z.literal('true').optional(), // só os que aguardam recebimento, de qualquer dia (os mesmos do aviso da visão geral)
}), 'query'), async (req, res) => {
  const q = req.valid.query;
  if (q.pending) {
    const waiting = await prisma.financialEntry.findMany({ where: awaitingPaymentWhere() });
    const list = await prisma.appointment.findMany({ where: { id: { in: waiting.map((e) => e.sourceId) } }, include: appointmentInclude, orderBy: [{ date: 'asc' }, { startMin: 'asc' }], take: 500 });
    return res.json({ appointments: list.map((a) => ({ ...withPayment(a, waiting.find((e) => e.sourceId === a.id)), toCharge: null })) });
  }
  const from = q.from ?? nowLocal().date, to = q.to ?? from;
  if (from > to) throw new HttpError(400, 'A data inicial precisa ser antes da final.');
  const list = await prisma.appointment.findMany({
    where: { date: { gte: from, lte: to }, ...(q.barberId && { barberId: q.barberId }), ...(q.status && { status: q.status.toUpperCase() }) },
    include: appointmentInclude, orderBy: [{ date: 'asc' }, { startMin: 'asc' }], take: 500,
  });
  const entries = await prisma.financialEntry.findMany({ where: { sourceType: 'appointment', sourceId: { in: list.map((a) => a.id) } } });
  // Confirmado: quanto cobrar no caixa já descontando o que o plano VIP cobre, serviço a serviço (o dono vê antes
  // de concluir), ou o aviso de plano vencido/em atraso. Concluído: os serviços que o plano cobriu.
  const usages = await prisma.vipUsage.findMany({ where: { appointmentId: { in: list.filter((a) => a.status === 'COMPLETED').map((a) => a.id) } }, include: { subscription: { select: { planName: true } }, service: { select: { name: true } } } });
  const comboParts = new Map((await prisma.service.findMany({ where: { NOT: { includes: { isEmpty: true } } }, select: { id: true, includes: true } })).map((x) => [x.id, x.includes]));
  const vipOf = await Promise.all(list.map(async (a) => {
    if (a.status === 'CONFIRMED') return coverageDetail(a);
    const mine = usages.filter((u) => u.appointmentId === a.id);
    if (!mine.length) return { covered: null, vip: null };
    // Uso numa parte do combo (ex.: corte dentro de "Cabelo e barba"): o combo aparece como coberto em parte.
    const services = {}; const partial = {};
    for (const u of mine) {
      if (a.services.some((s) => s.serviceId === u.serviceId)) { services[u.serviceId] = 'covered'; continue; }
      const host = a.services.find((s) => comboParts.get(s.serviceId)?.includes(u.serviceId));
      if (!host) continue;
      services[host.serviceId] = 'partial';
      const p = (partial[host.serviceId] ??= { covered: 0, parts: [] });
      p.covered += u.coveredCents / 100; p.parts.push(u.service.name);
    }
    return { covered: null, vip: { planName: mine[0].subscription.planName, state: 'used', services, partial } };
  }));
  res.json({ from, to, appointments: list.map((a, i) => ({ ...withPayment(a, entries.find((e) => e.sourceId === a.id)),
    toCharge: a.status === 'CONFIRMED' ? (a.priceCents - vipOf[i].covered) / 100 : null, vip: vipOf[i].vip })) });
});

// Pagamento no caixa: situação e forma vêm do lançamento do atendimento no financeiro.
const withPayment = (a, e) => ({ ...serializeAppointment(a), payment: e ? { status: e.status.toLowerCase(), method: e.method, amount: e.amountCents / 100 } : null });
const PAY_METHODS = ['CASH', 'PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'OTHER'];
// Só o dono conclui: o cliente paga no caixa e ele registra a forma. Sem forma, a receita fica a receber
// (ex.: vai pagar depois). Tudo coberto pelo VIP: conclui sem forma. Também corrige a forma de um já concluído.
// Comanda: serviços a mais (extraServiceIds) e itens vendidos (items) entram junto com a conclusão.
adminManageRouter.get('/comanda/catalog', async (req, res) => res.json(await comandaCatalog()));
// Venda no balcão sem atendimento (ex.: só uma camisa, ou a renovação do plano VIP). Paga na hora.
adminManageRouter.post('/sales', validate(z.object({
  userId: id.nullable().default(null), customerName: z.string().trim().max(80).nullable().default(null),
  method: z.enum(PAY_METHODS), items: z.array(saleItemSchema).min(1, 'Adicione pelo menos um item.').max(30),
})), async (req, res) => {
  const b = req.valid.body;
  if (b.userId && !await prisma.user.findUnique({ where: { id: b.userId } })) throw new HttpError(404, 'Cliente não encontrado.');
  const sale = await prisma.$transaction((tx) => createSaleInTx(tx, { ...b, customerName: b.userId ? null : b.customerName, createdById: req.user.id }), { maxWait: 5000, timeout: 15000 });
  await afterSale(sale);
  res.status(201).json(serializeSale(await prisma.sale.findUnique({ where: { id: sale.id }, include: { items: true } })));
});
adminManageRouter.post('/appointments/:id/complete', validate(z.object({ method: z.enum(PAY_METHODS).optional(), ...comandaSchema })), async (req, res) => {
  res.json(await completeAppointment(req.params.id, req.valid.body, req.user.id));
});
// Editar a comanda de um atendimento já concluído (ex.: esqueceu um produto, errou a forma de pagamento): a tela
// abre com o que foi lançado e, ao salvar, tudo é refeito (estoque, caixa, comissões, VIP). Sem forma escolhida,
// mantém a do recebimento anterior.
adminManageRouter.get('/appointments/:id/comanda', async (req, res) => res.json(await comandaOf(req.params.id)));
adminManageRouter.put('/appointments/:id/comanda', validate(z.object({ method: z.enum([...PAY_METHODS, 'LATER']).optional(), ...comandaSchema })), async (req, res) => {
  const { extraServiceIds, items } = req.valid.body;
  const prev = await prisma.financialEntry.findUnique({ where: { sourceType_sourceId: { sourceType: 'appointment', sourceId: req.params.id } } });
  const kept = prev?.status === 'SETTLED' ? prev : null;
  const method = req.valid.body.method === 'LATER' ? undefined : req.valid.body.method ?? kept?.method ?? undefined;
  const { sale } = await editComanda(req.params.id, { extraServiceIds, items, method }, req.user.id);
  if (sale) await afterSale(sale);
  await recordUsage(req.params.id);
  await onAppointmentCompleted(req.params.id);
  res.json(await finishCompletion(req.params.id, method, kept?.settledOn));
});
// Corte no balcão (sem agendamento): cria o atendimento no horário informado e fecha na hora, com a mesma conclusão
// da comanda (comissão do barbeiro, VIP, itens vendidos). Serve para o barbeiro que não aparece no agendamento online.
adminManageRouter.post('/walk-in', validate(z.object({ ...walkInSchema, method: z.enum(PAY_METHODS).optional(), items: comandaSchema.items })), async (req, res) => {
  const { method, items, ...data } = req.valid.body;
  if (items.length && !method) throw new HttpError(400, 'Escolha a forma de pagamento.');
  const a = await createWalkIn(data, req.user.id);
  try {
    res.status(201).json(await completeAppointment(a.id, { method, items, extraServiceIds: [] }, req.user.id));
  } catch (e) {
    // Item da venda falhou (ex.: sem estoque): o corte não fica pela metade.
    await prisma.appointment.deleteMany({ where: { id: a.id, status: 'CONFIRMED' } });
    throw e;
  }
});
// Prévia do VIP para o corte no balcão (antes de cobrar): o que o plano do cliente cobre nesses serviços hoje.
adminManageRouter.post('/walk-in/preview', validate(z.object({ userId: id, serviceIds: walkInSchema.serviceIds })), async (req, res) => {
  const { list } = await resolveServices(req.valid.body.serviceIds);
  const a = { id: 'preview', userId: req.valid.body.userId, date: nowLocal().date, services: list.map((s) => ({ serviceId: s.id, priceCents: s.priceCents })) };
  const { covered, vip } = await coverageDetail(a);
  res.json({ covered: covered / 100, vip });
});
async function completeAppointment(appointmentId, body, userId) {
  const req = { params: { id: appointmentId }, valid: { body }, user: { id: userId } };
  const a = await prisma.appointment.findUnique({ where: { id: req.params.id } });
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  if (!['CONFIRMED', 'COMPLETED'].includes(a.status)) throw new HttpError(409, 'Agendamento cancelado ou com falta não pode ser concluído.');
  const { extraServiceIds, items } = req.valid.body;
  const comanda = extraServiceIds.length > 0 || items.length > 0;
  if (comanda && a.status !== 'CONFIRMED') throw new HttpError(409, 'Esta comanda já foi fechada. Para corrigir, use “Editar comanda”; para vender mais, “Nova venda”.');
  if (a.status === 'CONFIRMED') {
    if (a.date > nowLocal().date) throw new HttpError(409, 'Só dá para concluir a partir do dia do atendimento.');
    let closed = false;
    if (comanda) {
      const { sale } = await closeComanda(a.id, { extraServiceIds, items, method: req.valid.body.method }, req.user.id);
      if (sale) await afterSale(sale); // VIP ativado, lançamentos (Loja/VIP) e comissões de venda
      closed = true;
    } else closed = !!(await prisma.appointment.updateMany({ where: { id: a.id, status: 'CONFIRMED' }, data: { status: 'COMPLETED' } })).count;
    if (closed) { await recordUsage(a.id); await onAppointmentCompleted(a.id); } // uso do VIP, receita e comissões
  }
  return finishCompletion(a.id, req.valid.body.method);
}

// Lançamento do atendimento (com a forma de pagamento) e o resumo para a tela. settledOn: dia em que foi recebido.
async function finishCompletion(appointmentId, method, settledOn = null) {
  const a = { id: appointmentId };
  let entry = await syncAppointmentEntry(a.id); // null: o plano VIP cobriu tudo
  if (entry && method) entry = await prisma.financialEntry.update({ where: { id: entry.id }, data: { status: 'SETTLED', method, settledOn: entry.status === 'SETTLED' ? entry.settledOn : settledOn ?? nowLocal().date } });
  const usages = await prisma.vipUsage.findMany({ where: { appointmentId: a.id } });
  const covered = usages.reduce((t, u) => t + u.coveredCents, 0);
  const done = await prisma.appointment.findUnique({ where: { id: a.id }, include: appointmentInclude });
  const sale = await prisma.sale.findUnique({ where: { appointmentId: a.id }, include: { items: true } });
  return { ...withPayment(done, entry), vipCovered: covered / 100, toCharge: (done.priceCents - covered) / 100, sale: serializeSale(sale) };
}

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
