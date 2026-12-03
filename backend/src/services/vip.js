import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { addDays, nowLocal } from '../lib/time.js';
import { mapStatus, provider } from './paymentProvider.js';
import { ensureCustomer, MIN_CHARGE_CENTS } from './orders.js';
import { notify } from './notify.js';
import { syncPaymentEntry } from './finance.js';
import { waMessage } from './waTemplates.js';

// Regras do plano VIP:
// - Adesão cria a assinatura MENSAL no Asaas, só Pix; a cobrança de cada mês é gerada por ele e paga pelo cliente no site.
// - Um pagamento aprovado cobre um mês a partir do vencimento da cobrança (ex.: vence 21/10 -> cobre até 20/11).
// - Situação: ACTIVE se hoje está coberto; OVERDUE se há cobrança vencida sem pagamento; PENDING se aguardando.
// - Cancelar encerra a assinatura no Asaas (ele remove as cobranças em aberto); o que já foi pago vale até o fim do período.

export const addMonths = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last)); // 31/01 + 1 mês = 28 ou 29/02
  return t.toISOString().slice(0, 10);
};
export const periodEnd = (dueDate) => addDays(addMonths(dueDate, 1), -1);

const subInclude = {
  plan: { include: { services: { include: { service: true } } } },
  payments: { orderBy: { dueDate: 'desc' } },
  user: { select: { id: true, name: true, email: true, phone: true } },
};

/* ---------- Situação ---------- */

export async function recomputeSubscription(subscriptionId) {
  const sub = await prisma.subscription.findUnique({ where: { id: subscriptionId }, include: { payments: true, user: true } });
  if (!sub) return null;
  const today = nowLocal().date;
  const approved = sub.payments.filter((p) => p.status === 'APPROVED');
  const paidUntil = approved.map((p) => periodEnd(p.dueDate)).sort().at(-1) ?? null;
  const open = sub.payments.filter((p) => ['PENDING', 'OVERDUE'].includes(p.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  let status = sub.status;
  if (sub.status !== 'CANCELLED') {
    if (paidUntil && paidUntil >= today) status = 'ACTIVE';
    else if (open.some((p) => p.status === 'OVERDUE' || p.dueDate < today)) status = 'OVERDUE';
    else status = 'PENDING';
  }
  const nextDueDate = open[0]?.dueDate ?? (paidUntil ? addDays(paidUntil, 1) : sub.nextDueDate);
  const updated = await prisma.subscription.update({ where: { id: sub.id }, data: { status, paidUntil, nextDueDate } });
  if (status !== sub.status) {
    const msg = {
      ACTIVE: `Pagamento do ${sub.planName} confirmado! Seus benefícios valem até ${paidUntil.split('-').reverse().join('/')}.`,
      OVERDUE: `A mensalidade do ${sub.planName} está em aberto. Pague para continuar com os benefícios.`,
    }[status];
    if (msg) notify({ userId: sub.userId, phone: sub.user.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, msg) }).catch(() => {});
  }
  return updated;
}

// Traz do Asaas as cobranças da assinatura (inclui as dos meses novos, que ele gera sozinho) e atualiza tudo.
// Os dados vêm da API do provedor com a nossa chave: é a mesma fonte confiável usada para os pedidos.
export async function refreshSubscription(sub) {
  if (!sub.providerSubscriptionId) return recomputeSubscription(sub.id);
  const charges = await provider().listSubscriptionPayments(sub.providerSubscriptionId);
  for (const p of charges) {
    const status = mapStatus(p);
    const data = { status, providerStatus: p.status, billingType: p.billingType, netAmountCents: p.netAmountCents, invoiceUrl: p.invoiceUrl, dueDate: p.dueDate };
    await prisma.payment.upsert({
      where: { providerPaymentId: p.id },
      update: data,
      create: { ...data, providerPaymentId: p.id, subscriptionId: sub.id, amountCents: p.amountCents, ...(status === 'APPROVED' && { confirmedAt: new Date() }) },
    });
    // confirmedAt só na primeira aprovação
    if (status === 'APPROVED') await prisma.payment.updateMany({ where: { providerPaymentId: p.id, confirmedAt: null }, data: { confirmedAt: new Date() } });
    const local = await prisma.payment.findUnique({ where: { providerPaymentId: p.id }, select: { id: true } });
    await syncPaymentEntry(local.id); // financeiro
  }
  return recomputeSubscription(sub.id);
}
export async function refreshByProviderId(providerSubscriptionId) {
  const sub = await prisma.subscription.findUnique({ where: { providerSubscriptionId } });
  return sub ? refreshSubscription(sub) : null;
}

/* ---------- Adesão e cancelamento ---------- */

export async function subscribe(user, planId, { cpf, phone }) {
  const plan = await prisma.vipPlan.findFirst({ where: { id: planId, status: 'ACTIVE' } });
  if (!plan) throw new HttpError(404, 'Plano não encontrado ou indisponível.');
  if (plan.priceCents < MIN_CHARGE_CENTS) throw new HttpError(400, 'Plano com valor abaixo do mínimo aceito pelo meio de pagamento.');
  if (await prisma.subscription.findFirst({ where: { userId: user.id, status: { not: 'CANCELLED' } } })) throw new HttpError(409, 'Você já tem uma assinatura VIP. Cancele a atual para trocar de plano.');
  const customer = await ensureCustomer(user, cpf, phone);

  let sub;
  try {
    sub = await prisma.subscription.create({ data: { userId: user.id, planId: plan.id, planName: plan.name, priceCents: plan.priceCents } });
  } catch (e) {
    if (e.code === 'P2002') throw new HttpError(409, 'Você já tem uma assinatura VIP.'); // trava no banco (uma aberta por cliente)
    throw e;
  }
  try {
    const remote = await provider().createSubscription({
      customer, value: plan.priceCents / 100, nextDueDate: nowLocal().date,
      description: `${plan.name} - ${config.SHOP_NAME}`, externalReference: sub.id,
    });
    sub = await prisma.subscription.update({ where: { id: sub.id }, data: { providerSubscriptionId: remote.id, nextDueDate: remote.nextDueDate } });
  } catch (e) {
    await prisma.subscription.delete({ where: { id: sub.id } }).catch(() => {});
    console.error('[vip] adesão', e.message);
    throw e instanceof HttpError ? e : new HttpError(502, 'O meio de pagamento não respondeu. Nada foi cobrado; tente de novo em instantes.');
  }
  await refreshSubscription(sub); // traz a 1ª cobrança (vence hoje)
  return prisma.subscription.findUnique({ where: { id: sub.id }, include: subInclude });
}

export async function cancelSubscription(sub, reason) {
  if (sub.status === 'CANCELLED') throw new HttpError(409, 'Esta assinatura já está cancelada.');
  if (sub.providerSubscriptionId) await provider().cancelSubscription(sub.providerSubscriptionId);
  const r = await prisma.subscription.updateMany({ where: { id: sub.id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
  if (!r.count) throw new HttpError(409, 'Esta assinatura já está cancelada.');
  await refreshSubscription({ ...sub, status: 'CANCELLED' }).catch((e) => console.error('[vip] cancelar', e.message));
}

/* ---------- Benefícios ---------- */

// Assinatura com pagamento aprovado cobrindo a data (vale também para cancelada, até o fim do período pago).
export async function coverageOn(userId, date) {
  const subs = await prisma.subscription.findMany({ where: { userId, paidUntil: { gte: date } }, include: { payments: { where: { status: 'APPROVED' } }, plan: { include: { services: true } } } });
  for (const s of subs) {
    const p = s.payments.find((x) => x.dueDate <= date && periodEnd(x.dueDate) >= date);
    if (p) return { subscription: s, periodStart: p.dueDate, periodEnd: periodEnd(p.dueDate) };
  }
  return null;
}

const kidsServiceIds = async () => new Set((await prisma.service.findMany({ where: { kids: true }, select: { id: true } })).map((s) => s.id));

// Para cada serviço do atendimento, o item do plano que paga: o próprio serviço ou um combo que o inclui
// (plano com "Cabelo e barba" cobre só o corte, só a barba, ou os dois). Cada item do plano gasta 1 da quantidade
// do mês por atendimento: corte + barba pelo combo = 1 combo. O item direto tem preferência sobre o combo.
// O contrário também: agendou o combo e o plano cobre só uma parte (plano com corte, agendou "Cabelo e barba"):
// desconta o preço avulso dessa parte (no máximo o preço do combo) e cobra o resto.
// Resultado: { [serviceId]: { state: 'covered', quota } | { state: 'partial', parts: [{ serviceId, name, quota, cents }] }
//   | { state: 'limit' } } ('limit': no plano, mas a quantidade acabou).
async function planFor(a, cov) {
  const kidsIds = await kidsServiceIds();
  const entries = cov.subscription.plan.services;
  const combos = await prisma.service.findMany({ where: { id: { in: entries.map((e) => e.serviceId) } }, select: { id: true, includes: true } });
  const covers = (e, sid) => e.serviceId === sid || !!combos.find((c) => c.id === e.serviceId)?.includes.includes(sid);
  const used = new Map();
  const usedOf = async (quota) => {
    if (!used.has(quota)) {
      const rows = await prisma.vipUsage.findMany({
        where: { subscriptionId: cov.subscription.id, periodStart: cov.periodStart, appointmentId: { not: a.id }, OR: [{ quotaServiceId: quota }, { quotaServiceId: null, serviceId: quota }] },
        distinct: ['appointmentId'], select: { appointmentId: true },
      });
      used.set(quota, rows.length);
    }
    return used.get(quota);
  };
  const pickFor = async (sid) => {
    const cands = entries.filter((e) => covers(e, sid)).sort((x, y) => (y.serviceId === sid) - (x.serviceId === sid));
    if (!cands.length) return null;
    for (const e of cands) if (e.quantityPerCycle == null || (await usedOf(e.serviceId)) < e.quantityPerCycle) return { quota: e.serviceId };
    return { limit: true };
  };
  const booked = await prisma.service.findMany({ where: { id: { in: a.services.map((s) => s.serviceId) } }, select: { id: true, includes: true } });
  const out = {};
  for (const s of a.services) {
    if (kidsIds.has(s.serviceId)) continue; // corte das crianças não entra no plano do assinante
    const p = await pickFor(s.serviceId);
    if (p?.quota) { out[s.serviceId] = { state: 'covered', quota: p.quota }; continue; }
    const partIds = booked.find((b) => b.id === s.serviceId)?.includes ?? [];
    const parts = [];
    let limit = !!p?.limit;
    if (partIds.length) {
      const partSvcs = await prisma.service.findMany({ where: { id: { in: partIds } }, select: { id: true, name: true, priceCents: true } });
      let left = s.priceCents;
      for (const ps of partSvcs) {
        const pp = await pickFor(ps.id);
        if (pp?.limit) limit = true;
        if (!pp?.quota || left <= 0) continue;
        const cents = Math.min(ps.priceCents, left);
        left -= cents;
        parts.push({ serviceId: ps.id, name: ps.name, quota: pp.quota, cents });
      }
    }
    if (parts.length) out[s.serviceId] = { state: 'partial', parts };
    else if (limit) out[s.serviceId] = { state: 'limit' };
  }
  return out;
}

// O que o plano cobre neste atendimento, serviço a serviço, sem gravar nada (o dono vê antes de concluir).
// services: { [serviceId]: 'covered' | 'limit' }. Sem cobertura na data e com assinatura aberta: avisa que venceu/atrasou.
export async function coverageDetail(a) {
  const cov = await coverageOn(a.userId, a.date);
  if (!cov) {
    const sub = await prisma.subscription.findFirst({ where: { userId: a.userId, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' } });
    return { covered: 0, vip: sub ? { planName: sub.planName, state: sub.status === 'OVERDUE' ? 'overdue' : 'expired', paidUntil: sub.paidUntil, inPerson: !sub.providerSubscriptionId, services: {} } : null };
  }
  const plan = await planFor(a, cov);
  const covered = a.services.reduce((t, s) => t + coveredOf(plan[s.serviceId], s), 0);
  return { covered, vip: { planName: cov.subscription.planName, state: 'active', paidUntil: cov.subscription.paidUntil, inPerson: !cov.subscription.providerSubscriptionId,
    services: Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, v.state])), partial: partialOf(plan) } };
}
export const coveragePreview = async (a) => (await coverageDetail(a)).covered;
const coveredOf = (p, s) => (p?.state === 'covered' ? s.priceCents : p?.state === 'partial' ? p.parts.reduce((t, x) => t + x.cents, 0) : 0);
// Combo coberto em parte: { [serviceId]: { covered: reais, parts: ['Corte de cabelo'] } }
const partialOf = (plan) => Object.fromEntries(Object.entries(plan).filter(([, v]) => v.state === 'partial')
  .map(([k, v]) => [k, { covered: v.parts.reduce((t, x) => t + x.cents, 0) / 100, parts: v.parts.map((x) => x.name) }]));

// Ao concluir um atendimento: registra o uso dos serviços cobertos pelo plano, respeitando a quantidade do mês.
// Idempotente (único por atendimento + serviço): concluir de novo não conta duas vezes.
export async function recordUsage(appointmentId) {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, include: { services: true } });
  if (!a || a.status !== 'COMPLETED') return [];
  const cov = await coverageOn(a.userId, a.date);
  if (!cov) return [];
  const plan = await planFor(a, cov);
  const created = [];
  for (const s of a.services) {
    const p = plan[s.serviceId];
    // Combo coberto em parte: o uso fica no nome da parte (ex.: "Corte de cabelo"), com o valor descontado dela.
    const rows = p?.state === 'covered' ? [{ serviceId: s.serviceId, quotaServiceId: p.quota, coveredCents: s.priceCents }]
      : p?.state === 'partial' ? p.parts.map((x) => ({ serviceId: x.serviceId, quotaServiceId: x.quota, coveredCents: x.cents })) : [];
    for (const r of rows) {
      try {
        created.push(await prisma.vipUsage.create({ data: { subscriptionId: cov.subscription.id, appointmentId: a.id, periodStart: cov.periodStart, ...r } }));
      } catch (e) { if (e.code !== 'P2002') throw e; }
    }
  }
  return created;
}

// Resumo do mês atual do plano: quantas vezes cada item foi usado (atendimentos) e o que ele cobre (combo: as partes).
export async function usageSummary(sub, date = nowLocal().date) {
  const cov = await coverageOn(sub.userId, date);
  if (!cov || cov.subscription.id !== sub.id) return null;
  const rows = await prisma.vipUsage.findMany({ where: { subscriptionId: sub.id, periodStart: cov.periodStart }, select: { appointmentId: true, serviceId: true, quotaServiceId: true } });
  const combos = await prisma.service.findMany({ where: { id: { in: sub.plan.services.map((s) => s.serviceId) } }, select: { id: true, includes: true } });
  return {
    periodStart: cov.periodStart, periodEnd: cov.periodEnd,
    services: sub.plan.services.map((s) => ({
      serviceId: s.serviceId, name: s.service.name, included: s.quantityPerCycle,
      used: new Set(rows.filter((r) => (r.quotaServiceId ?? r.serviceId) === s.serviceId).map((r) => r.appointmentId)).size,
      covers: [s.serviceId, ...(combos.find((c) => c.id === s.serviceId)?.includes ?? [])],
    })),
  };
}

/* ---------- Rotina ---------- */

// A cada 10 min: descobre cobranças novas dos meses seguintes e confirma pagamentos (cobre webhook perdido),
// e recalcula situações que mudam só com o tempo (período pago terminou, cobrança venceu).
export async function vipTick() {
  const subs = await prisma.subscription.findMany({ where: { OR: [{ status: { not: 'CANCELLED' } }, { payments: { some: { status: { in: ['PENDING', 'OVERDUE'] } } } }] }, take: 200 });
  for (const s of subs) await refreshSubscription(s).catch((e) => console.error('[vip] rotina', s.id, e.message));
}
export function startVipJobs() { setInterval(() => vipTick().catch((e) => console.error('[vip]', e.message)), 10 * 60 * 1000).unref(); }

export { subInclude };
