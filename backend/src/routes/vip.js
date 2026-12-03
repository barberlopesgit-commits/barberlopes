import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { paymentsConfigured, provider } from '../services/paymentProvider.js';
import { MIN_CHARGE_CENTS, syncPayment } from '../services/orders.js';
import { cancelSubscription, refreshSubscription, subInclude, subscribe, usageSummary } from '../services/vip.js';

// /api/vip (planos públicos e assinatura do cliente) e /api/admin/vip (gestão).
export const vipRouter = Router();
export const adminVipRouter = Router();
vipRouter.use('/me', requireAuth);
vipRouter.use('/subscribe', requireAuth);
adminVipRouter.use(requireAuth, requireAdmin);

const limiter = (limit) => rateLimit({ windowMs: 60 * 1000, limit, message: { message: 'Muitas tentativas. Aguarde um pouco.' } });
const planInclude = { services: { include: { service: true } } };
const servicesOf = (p) => p.services.map((s) => ({ serviceId: s.serviceId, name: s.service.name, quantityPerCycle: s.quantityPerCycle, value: s.service.priceCents / 100 }));
const serializePlan = (p) => ({ id: p.id, name: p.name, description: p.description, price: p.priceCents / 100, benefits: p.benefits, rules: p.rules, services: servicesOf(p) });
const serializePayment = (p) => ({ id: p.id, status: p.status.toLowerCase(), method: p.billingType, amount: p.amountCents / 100, dueDate: p.dueDate, confirmedAt: p.confirmedAt, inPerson: p.provider === 'balcao' }); // inPerson: pago no balcão
async function serializeSub(s, { admin = false } = {}) {
  return {
    id: s.id, status: s.status.toLowerCase(), planId: s.planId, planName: s.planName, price: s.priceCents / 100,
    paidUntil: s.paidUntil, nextDueDate: s.nextDueDate, createdAt: s.createdAt, cancelledAt: s.cancelledAt,
    inPerson: !s.providerSubscriptionId, // paga no balcão: renova lá (sem cobrança online)
    plan: serializePlan(s.plan),
    payments: s.payments.map(serializePayment),
    usage: await usageSummary(s),
    ...(admin && { customer: s.user, cancelReason: s.cancelReason, providerSubscriptionId: s.providerSubscriptionId }),
  };
}
const current = (userId) => prisma.subscription.findFirst({ where: { userId }, include: subInclude, orderBy: { createdAt: 'desc' } });

/* ---------- Público e cliente ---------- */

vipRouter.get('/plans', async (req, res) => {
  const plans = await prisma.vipPlan.findMany({ where: { status: 'ACTIVE' }, include: planInclude, orderBy: [{ sortOrder: 'asc' }, { priceCents: 'asc' }] });
  res.set('Cache-Control', 'no-cache').json(plans.map(serializePlan));
});

vipRouter.get('/me', async (req, res) => {
  const s = await current(req.user.id);
  const usages = s ? await prisma.vipUsage.findMany({ where: { subscriptionId: s.id }, include: { service: true, appointment: { select: { date: true, time: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }) : [];
  res.json({
    subscription: s ? { ...await serializeSub(s), usageHistory: usages.map((u) => ({ id: u.id, service: u.service.name, date: u.appointment.date, time: u.appointment.time, covered: u.coveredCents / 100 })) } : null,
    needsCpf: !req.user.asaasCustomerId, enabled: paymentsConfigured(),
  });
});

vipRouter.post('/subscribe', limiter(5), validate(z.object({ planId: z.string().min(1).max(40), cpf: z.string().trim().max(20).optional(), phone: z.string().trim().max(20).optional() })), async (req, res) => {
  if (!paymentsConfigured()) throw new HttpError(503, 'Pagamentos ainda não configurados no servidor.');
  const s = await subscribe(req.user, req.valid.body.planId, req.valid.body);
  res.status(201).json(await serializeSub(s));
});

// "Já paguei": o servidor consulta o Asaas (não aceita "pago" vindo do navegador).
vipRouter.post('/me/refresh', limiter(12), async (req, res) => {
  const s = await current(req.user.id);
  if (!s) throw new HttpError(404, 'Você não tem assinatura.');
  await refreshSubscription(s);
  res.json(await serializeSub(await current(req.user.id)));
});

vipRouter.get('/me/pix', limiter(20), async (req, res) => {
  const s = await current(req.user.id);
  const open = s?.payments.filter((p) => ['PENDING', 'OVERDUE'].includes(p.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  if (!open) throw new HttpError(409, 'Nenhuma mensalidade em aberto.');
  try {
    const q = await provider().pixQrCode(open.providerPaymentId);
    res.json({ paymentId: open.id, amount: open.amountCents / 100, dueDate: open.dueDate, image: q.encodedImage, payload: q.payload });
  } catch (e) {
    console.error('[vip pix]', e.message);
    await syncPayment(open.providerPaymentId).catch(() => {}); // talvez tenha acabado de ser paga
    const now = await current(req.user.id);
    if (!now.payments.some((p) => p.id === open.id && ['PENDING', 'OVERDUE'].includes(p.status))) return res.status(409).json({ message: 'Esta mensalidade não está mais em aberto.', subscription: await serializeSub(now) });
    throw new HttpError(502, 'Não foi possível gerar o QR Code agora. Tente de novo em instantes.');
  }
});

vipRouter.post('/me/cancel', limiter(5), async (req, res) => {
  const s = await current(req.user.id);
  if (!s) throw new HttpError(404, 'Você não tem assinatura.');
  await cancelSubscription(s, 'Cancelada pelo cliente.');
  res.json(await serializeSub(await current(req.user.id)));
});

/* ---------- Admin: planos ---------- */

const money = z.number().max(100000, 'Valor inválido.').transform((v) => Math.round(v * 100)).refine((c) => c >= MIN_CHARGE_CENTS, `A mensalidade mínima é R$ ${(MIN_CHARGE_CENTS / 100).toFixed(2).replace('.', ',')} (regra do meio de pagamento).`);
const planFields = {
  name: z.string().trim().min(2, 'Nome muito curto.').max(80),
  description: z.string().trim().max(1000).default(''),
  price: money,
  benefits: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  rules: z.string().trim().max(2000).default(''),
  status: z.enum(['active', 'inactive', 'archived']).default('inactive'),
  services: z.array(z.object({ serviceId: z.string().min(1).max(40), quantityPerCycle: z.number().int().min(1).max(100).nullable() })).max(30).default([])
    .refine((a) => new Set(a.map((s) => s.serviceId)).size === a.length, 'Serviço repetido no plano.'),
};
const partial = z.object(Object.fromEntries(Object.entries(planFields).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])));

async function savePlan(id, b) {
  const { price, status, services, ...rest } = b;
  if (services?.length) {
    const found = await prisma.service.count({ where: { id: { in: services.map((s) => s.serviceId) } } });
    if (found !== services.length) throw new HttpError(400, 'Serviço não encontrado.');
  }
  const data = { ...rest, ...(price !== undefined && { priceCents: price }), ...(status && { status: status.toUpperCase() }) };
  return prisma.$transaction(async (tx) => {
    const p = id ? await tx.vipPlan.update({ where: { id }, data }) : await tx.vipPlan.create({ data });
    if (services) {
      await tx.vipPlanService.deleteMany({ where: { planId: p.id } });
      if (services.length) await tx.vipPlanService.createMany({ data: services.map((s) => ({ ...s, planId: p.id })) });
    }
    return tx.vipPlan.findUnique({ where: { id: p.id }, include: { ...planInclude, _count: { select: { subscriptions: true } } } });
  });
}
const serializeAdminPlan = async (p) => {
  const counts = await prisma.subscription.groupBy({ by: ['status'], where: { planId: p.id }, _count: true });
  return { ...serializePlan(p), status: p.status.toLowerCase(), subscribers: Object.fromEntries(counts.map((c) => [c.status.toLowerCase(), c._count])) };
};

adminVipRouter.get('/vip/plans', async (req, res) => {
  const plans = await prisma.vipPlan.findMany({ include: planInclude, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  res.json(await Promise.all(plans.map(serializeAdminPlan)));
});
adminVipRouter.post('/vip/plans', validate(z.object(planFields)), async (req, res) => {
  res.status(201).json(await serializeAdminPlan(await savePlan(null, req.valid.body)));
});
// Mudar o preço vale para novas adesões. Assinaturas existentes mantêm o valor contratado (congelado na adesão).
adminVipRouter.patch('/vip/plans/:id', validate(partial), async (req, res) => {
  if (!await prisma.vipPlan.findUnique({ where: { id: req.params.id } })) throw new HttpError(404, 'Plano não encontrado.');
  res.json(await serializeAdminPlan(await savePlan(req.params.id, req.valid.body)));
});
// Plano com assinantes (mesmo antigos) não é apagado: é arquivado, para manter o histórico.
adminVipRouter.delete('/vip/plans/:id', async (req, res) => {
  const p = await prisma.vipPlan.findUnique({ where: { id: req.params.id }, include: { _count: { select: { subscriptions: true } } } });
  if (!p) throw new HttpError(404, 'Plano não encontrado.');
  if (p._count.subscriptions) throw new HttpError(409, 'Este plano já teve assinantes. Arquive em vez de excluir.');
  await prisma.vipPlan.delete({ where: { id: p.id } });
  res.status(204).end();
});

/* ---------- Admin: assinaturas ---------- */

const STATUSES = ['pending', 'active', 'overdue', 'cancelled'];
adminVipRouter.get('/vip/subscriptions', validate(z.object({ status: z.enum(STATUSES).optional(), planId: z.string().max(40).optional() }), 'query'), async (req, res) => {
  const { status, planId } = req.valid.query;
  const list = await prisma.subscription.findMany({ where: { ...(status && { status: status.toUpperCase() }), ...(planId && { planId }) }, include: subInclude, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json(await Promise.all(list.map((s) => serializeSub(s, { admin: true }))));
});
const adminSub = async (id) => {
  const s = await prisma.subscription.findUnique({ where: { id }, include: subInclude });
  if (!s) throw new HttpError(404, 'Assinatura não encontrada.');
  return s;
};
adminVipRouter.get('/vip/subscriptions/:id', async (req, res) => {
  const s = await adminSub(req.params.id);
  const usages = await prisma.vipUsage.findMany({ where: { subscriptionId: s.id }, include: { service: true, appointment: { select: { date: true, time: true } } }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json({ ...await serializeSub(s, { admin: true }), usageHistory: usages.map((u) => ({ id: u.id, service: u.service.name, date: u.appointment.date, time: u.appointment.time, covered: u.coveredCents / 100 })) });
});
adminVipRouter.post('/vip/subscriptions/:id/refresh', async (req, res) => {
  await refreshSubscription(await adminSub(req.params.id));
  res.json(await serializeSub(await adminSub(req.params.id), { admin: true }));
});
adminVipRouter.post('/vip/subscriptions/:id/cancel', async (req, res) => {
  await cancelSubscription(await adminSub(req.params.id), 'Cancelada pela barbearia.');
  res.json(await serializeSub(await adminSub(req.params.id), { admin: true }));
});
