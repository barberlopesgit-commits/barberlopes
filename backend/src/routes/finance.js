import { Router } from 'express';
import { config } from '../config.js';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin, requireBarber } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { isDateStr, nowLocal } from '../lib/time.js';
import { cashClosing, closingCsv, describeRule, forecast, generateMissingCommissions, payCommissions, summary, syncAll } from '../services/finance.js';

// /api/admin/finance (admin) e /api/barber/commissions (o próprio barbeiro, só leitura).
export const adminFinanceRouter = Router();
export const barberFinanceRouter = Router();
adminFinanceRouter.use(requireAuth, requireAdmin);
// Só no caminho das comissões: /api/barber também tem o retorno público do Google Agenda.
barberFinanceRouter.use('/commissions', requireAuth, requireBarber);

const date = z.string().refine(isDateStr, 'Data inválida.');
const monthStart = () => `${nowLocal().date.slice(0, 7)}-01`;
const period = z.object({ from: date.optional(), to: date.optional() })
  .transform((p) => ({ from: p.from ?? monthStart(), to: p.to ?? nowLocal().date }))
  .refine((p) => p.from <= p.to, 'A data inicial precisa ser antes da final.')
  .refine((p) => (new Date(p.to) - new Date(p.from)) / 86400000 <= 366, 'Escolha um período de até 1 ano.');
const ACT = ['barbershop', 'vip', 'store', 'events', 'other'];
const METHODS = ['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH', 'TRANSFER', 'BOLETO', 'OTHER'];
const money = z.number().positive('Valor precisa ser maior que zero.').max(10_000_000).transform((v) => Math.round(v * 100));
const up = (s) => s?.toUpperCase();

/* ---------- Resumo ---------- */

adminFinanceRouter.get('/finance/summary', validate(z.object({ from: date.optional(), to: date.optional(), activity: z.enum(ACT).optional(), barberId: z.string().max(40).optional() }), 'query'), async (req, res) => {
  const p = period.safeParse(req.valid.query);
  if (!p.success) throw new HttpError(400, p.error.issues[0].message);
  res.json(await summary({ ...p.data, activity: up(req.valid.query.activity), barberId: req.valid.query.barberId }));
});

// Fechamento de caixa do dia, da semana (segunda a domingo) ou do mês da data escolhida (padrão: hoje).
const closingQuery = z.object({ period: z.enum(['day', 'week', 'month']).default('day'), date: date.optional() });
adminFinanceRouter.get('/finance/cash-closing', validate(closingQuery, 'query'), async (req, res) => {
  res.json(await cashClosing(req.valid.query.period, req.valid.query.date ?? nowLocal().date));
});

adminFinanceRouter.get('/finance/cash-closing/export', validate(closingQuery, 'query'), async (req, res) => {
  const c = await cashClosing(req.valid.query.period, req.valid.query.date ?? nowLocal().date);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="fechamento-${c.from}-a-${c.to}.csv"` }).send(closingCsv(c));
});

adminFinanceRouter.post('/finance/sync', async (req, res) => res.json(await syncAll()));

/* ---------- Lançamentos ---------- */

const serializeEntry = (e) => ({
  id: e.id, type: e.type.toLowerCase(), activity: e.activity.toLowerCase(), category: e.category, description: e.description,
  amount: e.amountCents / 100, fee: e.feeCents / 100, net: (e.amountCents - e.feeCents) / 100, date: e.date, dueDate: e.dueDate,
  settledOn: e.settledOn, status: e.status.toLowerCase(), method: e.method, notes: e.notes,
  origin: e.sourceType ?? 'manual', // appointment | payment | manual
});

adminFinanceRouter.get('/finance/entries', validate(z.object({
  from: date.optional(), to: date.optional(), type: z.enum(['income', 'expense']).optional(), status: z.enum(['pending', 'settled', 'cancelled']).optional(),
  activity: z.enum(ACT).optional(), category: z.string().max(60).optional(), q: z.string().max(60).optional(),
}), 'query'), async (req, res) => {
  const q = req.valid.query;
  const p = period.safeParse(q);
  if (!p.success) throw new HttpError(400, p.error.issues[0].message);
  const where = {
    date: { gte: p.data.from, lte: p.data.to }, ...(q.type && { type: up(q.type) }), ...(q.status && { status: up(q.status) }),
    ...(q.activity && { activity: up(q.activity) }), ...(q.category && { category: q.category }),
    ...(q.q && { description: { contains: q.q, mode: 'insensitive' } }),
  };
  const [list, cats] = await Promise.all([
    prisma.financialEntry.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 500 }),
    prisma.financialEntry.findMany({ distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
  ]);
  res.json({ entries: list.map(serializeEntry), categories: cats.map((c) => c.category) });
});

const entryFields = {
  type: z.enum(['income', 'expense']),
  activity: z.enum(ACT),
  category: z.string().trim().min(2, 'Informe a categoria.').max(60),
  description: z.string().trim().min(2, 'Descreva o lançamento.').max(200),
  amount: money,
  fee: z.number().min(0).max(10_000_000).transform((v) => Math.round(v * 100)).default(0),
  date,
  dueDate: date.nullish(),
  status: z.enum(['pending', 'settled']).default('pending'),
  settledOn: date.nullish(),
  method: z.enum(METHODS).nullish(),
  notes: z.string().trim().max(500).nullish(),
};
const toData = (b) => ({
  ...b, ...(b.type && { type: up(b.type) }), ...(b.activity && { activity: up(b.activity) }), ...(b.status && { status: up(b.status) }),
  ...(b.amount !== undefined && { amountCents: b.amount }), ...(b.fee !== undefined && { feeCents: b.fee }), amount: undefined, fee: undefined,
});
const checkEntry = (d) => {
  if (d.feeCents != null && d.amountCents != null && d.feeCents > d.amountCents) throw new HttpError(400, 'A taxa não pode ser maior que o valor.');
  if (d.status === 'SETTLED' && !d.settledOn) d.settledOn = nowLocal().date; // recebido/pago hoje, se não informado
  if (d.status === 'PENDING') d.settledOn = null;
};

// Lançamento manual: despesas, receitas de eventos e outras.
adminFinanceRouter.post('/finance/entries', validate(z.object(entryFields)), async (req, res) => {
  const d = toData(req.valid.body); checkEntry(d);
  res.status(201).json(serializeEntry(await prisma.financialEntry.create({ data: { ...d, createdById: req.user.id } })));
});

// Manual: edita tudo. Automático: o valor vem da origem (atendimento/pagamento); aqui só recebimento e observações.
adminFinanceRouter.patch('/finance/entries/:id', validate(z.object(Object.fromEntries(Object.entries(entryFields).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])))), async (req, res) => {
  const e = await prisma.financialEntry.findUnique({ where: { id: req.params.id } });
  if (!e) throw new HttpError(404, 'Lançamento não encontrado.');
  if (e.status === 'CANCELLED') throw new HttpError(409, 'Lançamento cancelado não pode ser editado.');
  let d = toData(req.valid.body);
  if (e.sourceType === 'payment') throw new HttpError(409, 'Este lançamento vem do meio de pagamento e é atualizado automaticamente.');
  if (e.sourceType === 'appointment') d = Object.fromEntries(Object.entries(d).filter(([k]) => ['status', 'settledOn', 'method', 'notes'].includes(k)));
  d = { amountCents: e.amountCents, feeCents: e.feeCents, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
  checkEntry(d);
  res.json(serializeEntry(await prisma.financialEntry.update({ where: { id: e.id }, data: d })));
});

adminFinanceRouter.post('/finance/entries/:id/cancel', validate(z.object({ reason: z.string().trim().min(3, 'Informe o motivo.').max(200) })), async (req, res) => {
  const e = await prisma.financialEntry.findUnique({ where: { id: req.params.id } });
  if (!e) throw new HttpError(404, 'Lançamento não encontrado.');
  if (e.sourceType === 'payment') throw new HttpError(409, 'Pagamentos online são cancelados/estornados no meio de pagamento; o lançamento acompanha.');
  const r = await prisma.financialEntry.updateMany({ where: { id: e.id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED', notes: req.valid.body.reason } });
  if (!r.count) throw new HttpError(409, 'Já estava cancelado.');
  res.json(serializeEntry(await prisma.financialEntry.findUnique({ where: { id: e.id } })));
});

/* ---------- Regras de comissão ---------- */

const serializeRule = (r) => ({ id: r.id, barberId: r.barberId, barberName: r.barber?.name ?? null, serviceId: r.serviceId, serviceName: r.service?.name ?? null, percent: r.percentBps != null ? r.percentBps / 100 : null, fixed: r.fixedCents != null ? r.fixedCents / 100 : null, label: describeRule(r) });
adminFinanceRouter.get('/finance/commission-rules', async (req, res) => {
  const rules = await prisma.commissionRule.findMany({ include: { barber: true, service: true }, orderBy: { createdAt: 'asc' } });
  res.json(rules.map(serializeRule));
});
// Cria ou atualiza a regra daquele barbeiro/serviço (nulos = todos). Vale para comissões geradas daqui em diante.
adminFinanceRouter.put('/finance/commission-rules', validate(z.object({
  barberId: z.string().max(40).nullable(), serviceId: z.string().max(40).nullable(),
  percent: z.number().min(0).max(100).nullable().optional(), fixed: z.number().min(0).max(100000).nullable().optional(),
}).refine((b) => (b.percent != null) !== (b.fixed != null), 'Informe percentual OU valor fixo.')), async (req, res) => {
  const { barberId, serviceId, percent, fixed } = req.valid.body;
  if (barberId && !await prisma.barber.findUnique({ where: { id: barberId } })) throw new HttpError(400, 'Barbeiro não encontrado.');
  if (serviceId && !await prisma.service.findUnique({ where: { id: serviceId } })) throw new HttpError(400, 'Serviço não encontrado.');
  const data = { percentBps: percent != null ? Math.round(percent * 100) : null, fixedCents: fixed != null ? Math.round(fixed * 100) : null };
  const existing = await prisma.commissionRule.findFirst({ where: { barberId, serviceId } });
  const r = existing
    ? await prisma.commissionRule.update({ where: { id: existing.id }, data, include: { barber: true, service: true } })
    : await prisma.commissionRule.create({ data: { ...data, barberId, serviceId }, include: { barber: true, service: true } });
  await generateMissingCommissions(); // a primeira regra gera na hora as comissões dos atendimentos já concluídos
  res.json(serializeRule(r));
});
adminFinanceRouter.delete('/finance/commission-rules/:id', async (req, res) => {
  const r = await prisma.commissionRule.deleteMany({ where: { id: req.params.id } });
  if (!r.count) throw new HttpError(404, 'Regra não encontrada.');
  res.status(204).end();
});

/* ---------- Comissões ---------- */

const commInclude = { barber: true, service: true, appointment: { select: { time: true, user: { select: { name: true } } } }, payout: true,
  saleItem: { include: { sale: { select: { number: true, customerName: true, createdAt: true, user: { select: { name: true } } } } } } };
// Comissão de serviço (atendimento) ou de venda no balcão (kind: 'sale', com o item vendido no lugar do serviço).
const saleTime = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: config.TZ_SHOP });
const serializeCommission = (c) => ({
  id: c.id, date: c.date, kind: c.saleItem ? 'sale' : 'service',
  time: c.appointment?.time ?? (c.saleItem ? saleTime(c.saleItem.sale.createdAt) : null),
  client: c.appointment?.user.name ?? c.saleItem?.sale.user?.name ?? c.saleItem?.sale.customerName ?? 'Venda no balcão',
  barberId: c.barberId, barberName: c.barber.name,
  service: c.service?.name ?? `Venda: ${c.saleItem?.description}${c.saleItem?.qty > 1 ? ` (${c.saleItem.qty}x)` : ''}`,
  base: c.baseCents / 100, commission: c.commissionCents / 100, remaining: (c.baseCents - c.commissionCents) / 100, rule: c.rule,
  status: c.status.toLowerCase(), paidOn: c.payout?.paidOn ?? null, cancelReason: c.cancelReason,
});
const commQuery = z.object({ from: date.optional(), to: date.optional(), barberId: z.string().max(40).optional(), status: z.enum(['pending', 'paid', 'cancelled']).optional() });
async function listCommissions(q, barberId) {
  const p = period.safeParse(q);
  if (!p.success) throw new HttpError(400, p.error.issues[0].message);
  const all = await prisma.commission.findMany({ where: { date: { gte: p.data.from, lte: p.data.to }, ...(barberId && { barberId }) }, include: commInclude, orderBy: [{ date: 'desc' }], take: 1000 });
  // Totais do período inteiro (pendentes e pagas), mesmo quando a lista está filtrada por situação.
  const sum = (s) => all.filter((c) => !s || c.status === s).reduce((t, c) => t + c.commissionCents, 0) / 100;
  const list = q.status ? all.filter((c) => c.status === up(q.status)) : all;
  return { period: p.data, commissions: list.map(serializeCommission), totals: { pending: sum('PENDING'), paid: sum('PAID'), all: sum() - sum('CANCELLED') } };
}
adminFinanceRouter.get('/finance/commissions', validate(commQuery, 'query'), async (req, res) => res.json(await listCommissions(req.valid.query, req.valid.query.barberId)));
adminFinanceRouter.post('/finance/commissions/pay', validate(z.object({
  barberId: z.string().min(1).max(40), ids: z.array(z.string().min(1).max(40)).min(1).max(1000),
  paidOn: date.optional(), method: z.enum(METHODS).optional(), notes: z.string().trim().max(300).optional(),
})), async (req, res) => {
  const b = req.valid.body;
  const payout = await payCommissions(b.barberId, [...new Set(b.ids)], { paidOn: b.paidOn ?? nowLocal().date, method: b.method, notes: b.notes, userId: req.user.id });
  res.status(201).json({ id: payout.id, total: payout.totalCents / 100, paidOn: payout.paidOn, count: b.ids.length });
});
// Ajuste: comissão pendente pode ser cancelada com motivo (ex.: atendimento estornado). Paga não volta.
adminFinanceRouter.post('/finance/commissions/:id/cancel', validate(z.object({ reason: z.string().trim().min(3, 'Informe o motivo.').max(200) })), async (req, res) => {
  const r = await prisma.commission.updateMany({ where: { id: req.params.id, status: 'PENDING' }, data: { status: 'CANCELLED', cancelReason: req.valid.body.reason } });
  if (!r.count) throw new HttpError(409, 'Só comissões pendentes podem ser canceladas.');
  res.json(serializeCommission(await prisma.commission.findUnique({ where: { id: req.params.id }, include: commInclude })));
});
adminFinanceRouter.get('/finance/payouts', async (req, res) => {
  const list = await prisma.commissionPayout.findMany({ include: { barber: true, _count: { select: { commissions: true } } }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json(list.map((p) => ({ id: p.id, barberName: p.barber.name, total: p.totalCents / 100, paidOn: p.paidOn, method: p.method, notes: p.notes, count: p._count.commissions })));
});

/* ---------- Barbeiro: as próprias comissões ---------- */

barberFinanceRouter.get('/commissions', validate(commQuery.omit({ barberId: true }), 'query'), async (req, res) => {
  res.json(await listCommissions(req.valid.query, req.barber.id));
});
// Quanto ele recebe na semana e no mês se concluir os agendamentos confirmados que ainda faltam.
barberFinanceRouter.get('/commissions/forecast', async (req, res) => res.json(await forecast(req.barber.id)));
