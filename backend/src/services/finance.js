import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { addDays, localDate, nowLocal } from '../lib/time.js';

// Regras do financeiro (cada valor entra uma única vez):
// - Barbearia: atendimento CONCLUÍDO gera receita "a receber" no valor dos serviços MENOS o que o plano VIP cobriu.
//   Vira "recebida" quando o admin confirma (forma de pagamento na barbearia).
// - VIP: cada mensalidade aprovada pelo provedor é receita recebida (competência = vencimento da mensalidade).
// - Loja: pedido pago é receita recebida (competência = data do pagamento). Estorno cancela o lançamento.
// - Taxas do meio de pagamento ficam separadas (feeCents = bruto - líquido informado pelo provedor).
// - Comissão: gerada na conclusão, sobre o valor bruto de cada serviço (inclusive os cobertos pelo VIP:
//   o barbeiro trabalhou do mesmo jeito). Fica pendente até o admin registrar o pagamento ao barbeiro.
// - Lançamentos automáticos têm (sourceType, sourceId) únicos: sincronizar de novo nunca duplica.

const METHOD = { PIX: 'PIX', CREDIT_CARD: 'CREDIT_CARD', DEBIT_CARD: 'DEBIT_CARD', BOLETO: 'BOLETO' };

/* ---------- Lançamentos automáticos ---------- */

export async function syncAppointmentEntry(appointmentId) {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, include: { services: true, vipUsages: true, user: { select: { name: true } } } });
  if (!a || a.status !== 'COMPLETED') return null;
  const covered = a.vipUsages.reduce((s, u) => s + u.coveredCents, 0);
  const amount = a.priceCents - covered;
  const existing = await prisma.financialEntry.findUnique({ where: { sourceType_sourceId: { sourceType: 'appointment', sourceId: a.id } } });
  if (amount <= 0) { // tudo coberto pelo plano: a receita é a mensalidade VIP
    if (existing && existing.status === 'PENDING') await prisma.financialEntry.update({ where: { id: existing.id }, data: { status: 'CANCELLED', notes: 'Coberto pelo plano VIP.' } });
    return null;
  }
  const description = `${a.services.map((s) => s.name).join(' + ')} - ${a.user.name}${covered ? ` (VIP cobriu ${(covered / 100).toFixed(2).replace('.', ',')})` : ''}`;
  if (existing) return prisma.financialEntry.update({ where: { id: existing.id }, data: { amountCents: amount, description } }); // status/recebimento são do admin
  try {
    return await prisma.financialEntry.create({ data: { type: 'INCOME', activity: 'BARBERSHOP', category: 'Serviços', description, amountCents: amount, date: a.date, status: 'PENDING', sourceType: 'appointment', sourceId: a.id } });
  } catch (e) { if (e.code === 'P2002') return null; throw e; } // outra sincronização criou ao mesmo tempo
}

export async function syncPaymentEntry(paymentId) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, include: { order: { include: { user: { select: { name: true } } } }, subscription: { include: { user: { select: { name: true } } } }, registration: true } });
  if (!p || (!p.order && !p.subscription && !p.registration)) return null;
  const key = { sourceType_sourceId: { sourceType: 'payment', sourceId: p.id } };
  const existing = await prisma.financialEntry.findUnique({ where: key });
  if (p.status === 'APPROVED') {
    const paidOn = localDate(p.confirmedAt ?? new Date());
    const vip = !!p.subscription, reg = p.registration;
    const data = {
      type: 'INCOME', activity: vip ? 'VIP' : reg ? 'EVENTS' : 'STORE', category: vip ? 'Mensalidade VIP' : reg ? 'Inscrições em eventos' : 'Vendas da loja',
      description: vip ? `${p.subscription.planName} - ${p.subscription.user.name} (venc. ${p.dueDate.split('-').reverse().join('/')})` : reg ? `Inscrição #${reg.number} - ${reg.eventTitle} - ${reg.participantName}` : `Pedido #${p.order.number} - ${p.order.user.name}`,
      amountCents: p.amountCents, feeCents: p.netAmountCents != null ? Math.max(0, Math.min(p.amountCents, p.amountCents - p.netAmountCents)) : 0,
      date: vip ? p.dueDate : paidOn, settledOn: paidOn, status: 'SETTLED', method: METHOD[p.billingType] ?? 'OTHER',
    };
    if (existing) return prisma.financialEntry.update({ where: { id: existing.id }, data: { ...data, notes: existing.status === 'CANCELLED' ? null : existing.notes } });
    try { return await prisma.financialEntry.create({ data: { ...data, sourceType: 'payment', sourceId: p.id } }); }
    catch (e) { if (e.code === 'P2002') return null; throw e; }
  }
  if (existing && existing.status !== 'CANCELLED' && ['REFUNDED', 'CANCELLED'].includes(p.status)) {
    return prisma.financialEntry.update({ where: { id: existing.id }, data: { status: 'CANCELLED', notes: p.status === 'REFUNDED' ? 'Estornado no meio de pagamento.' : 'Cobrança cancelada.' } });
  }
  return existing;
}

/* ---------- Comissões ---------- */

export const describeRule = (r) => (r.percentBps != null ? `${(r.percentBps / 100).toLocaleString('pt-BR')}%` : `R$ ${(r.fixedCents / 100).toFixed(2).replace('.', ',')} fixo`);

// Regra mais específica: barbeiro+serviço > barbeiro > serviço > geral.
export function pickRule(rules, barberId, serviceId) {
  const score = (r) => (r.barberId === barberId && r.serviceId === serviceId ? 4 : r.barberId === barberId && !r.serviceId ? 3 : !r.barberId && r.serviceId === serviceId ? 2 : !r.barberId && !r.serviceId ? 1 : 0);
  return rules.map((r) => [score(r), r]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])[0]?.[1] ?? null;
}
export const commissionFor = (rule, baseCents) => (!rule ? 0 : rule.percentBps != null ? Math.round((baseCents * rule.percentBps) / 10000) : Math.min(rule.fixedCents, baseCents));

export async function generateCommissions(appointmentId) {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, include: { services: true } });
  if (!a || a.status !== 'COMPLETED') return [];
  const rules = await prisma.commissionRule.findMany({ include: { barber: true, service: true } });
  // Sem nenhuma regra cadastrada ainda: não gera (senão os atendimentos antigos ficariam com comissão zero para sempre).
  // Quando o admin criar a primeira regra, a sincronização gera as que faltam.
  if (!rules.length) return [];
  const created = [];
  for (const s of a.services) {
    const rule = pickRule(rules, a.barberId, s.serviceId);
    const label = rule ? `${describeRule(rule)}${rule.barber || rule.service ? ` (${[rule.barber?.name, rule.service?.name].filter(Boolean).join(', ')})` : ' (regra geral)'}` : 'Sem regra de comissão';
    try {
      created.push(await prisma.commission.create({ data: { appointmentId: a.id, serviceId: s.serviceId, barberId: a.barberId, date: a.date, baseCents: s.priceCents, commissionCents: commissionFor(rule, s.priceCents), rule: label } }));
    } catch (e) { if (e.code !== 'P2002') throw e; } // já gerada: não duplica (e não muda com regra nova)
  }
  return created;
}

// Atendimentos concluídos ainda sem comissão (ex.: anteriores à primeira regra): gera agora.
export async function generateMissingCommissions() {
  const appts = await prisma.appointment.findMany({ where: { status: 'COMPLETED', date: { gte: addDays(nowLocal().date, -400) }, commissions: { none: {} } }, select: { id: true } });
  for (const a of appts) await generateCommissions(a.id);
  return appts.length;
}

export async function onAppointmentCompleted(appointmentId) {
  await syncAppointmentEntry(appointmentId);
  await generateCommissions(appointmentId);
}

// Paga comissões pendentes de um barbeiro de uma vez. Condicional: se alguma já foi paga/cancelada
// (ex.: dois cliques, duas abas), nada é gravado.
export async function payCommissions(barberId, ids, { paidOn, method, notes, userId }) {
  return prisma.$transaction(async (tx) => {
    const list = await tx.commission.findMany({ where: { id: { in: ids }, barberId, status: 'PENDING' } });
    if (list.length !== ids.length) throw new HttpError(409, 'Alguma comissão escolhida já foi paga, cancelada ou é de outro barbeiro. Atualize a lista.');
    const payout = await tx.commissionPayout.create({ data: { barberId, totalCents: list.reduce((s, c) => s + c.commissionCents, 0), paidOn, method, notes, createdById: userId } });
    const r = await tx.commission.updateMany({ where: { id: { in: ids }, status: 'PENDING' }, data: { status: 'PAID', payoutId: payout.id } });
    if (r.count !== ids.length) throw new HttpError(409, 'As comissões mudaram durante o pagamento. Tente de novo.');
    return payout;
  });
}

/* ---------- Sincronização geral ---------- */

// Garante lançamentos e comissões de tudo que já aconteceu (inclusive o anterior ao módulo). Idempotente.
export async function syncAll() {
  const since = addDays(nowLocal().date, -400);
  const appts = await prisma.appointment.findMany({ where: { status: 'COMPLETED', date: { gte: since } }, select: { id: true } });
  for (const a of appts) await onAppointmentCompleted(a.id);
  const pays = await prisma.payment.findMany({ where: { status: { in: ['APPROVED', 'REFUNDED', 'CANCELLED'] } }, select: { id: true } });
  for (const p of pays) await syncPaymentEntry(p.id);
  return { appointments: appts.length, payments: pays.length };
}
export function startFinanceJobs() {
  const tick = () => syncAll().catch((e) => console.error('[finance]', e.message));
  setTimeout(tick, 30 * 1000).unref(); // logo após subir
  setInterval(tick, 10 * 60 * 1000).unref();
}

/* ---------- Relatório ---------- */

const ACTIVITIES = ['BARBERSHOP', 'VIP', 'STORE', 'EVENTS', 'OTHER'];

export async function summary({ from, to, activity, barberId }) {
  const inRange = { gte: from, lte: to };
  let apptIds = null;
  if (barberId) apptIds = (await prisma.appointment.findMany({ where: { barberId, date: inRange }, select: { id: true } })).map((a) => a.id);
  const entryWhere = {
    ...(activity && { activity }),
    ...(barberId && { activity: 'BARBERSHOP', sourceType: 'appointment', sourceId: { in: apptIds } }),
  };
  const [byCompetence, settledInRange, commissions, forecastAppts] = await Promise.all([
    prisma.financialEntry.findMany({ where: { ...entryWhere, date: inRange, status: { not: 'CANCELLED' } } }),
    prisma.financialEntry.findMany({ where: { ...entryWhere, settledOn: inRange, status: 'SETTLED' } }),
    prisma.commission.findMany({ where: { date: inRange, status: { not: 'CANCELLED' }, ...(barberId && { barberId }) }, include: { barber: true } }),
    (!activity || activity === 'BARBERSHOP')
      ? prisma.appointment.findMany({ where: { status: 'CONFIRMED', date: { gte: from > nowLocal().date ? from : nowLocal().date, lte: to }, ...(barberId && { barberId }) }, select: { priceCents: true } })
      : [],
  ]);
  const sum = (xs, f = (x) => x.amountCents) => xs.reduce((s, x) => s + f(x), 0);
  const metrics = (entries, settled) => {
    const inc = entries.filter((e) => e.type === 'INCOME'), exp = entries.filter((e) => e.type === 'EXPENSE');
    return {
      grossRevenue: sum(inc), fees: sum(inc, (e) => e.feeCents),
      received: sum(settled.filter((e) => e.type === 'INCOME')), receivable: sum(inc.filter((e) => e.status === 'PENDING')),
      expenses: sum(exp), expensesPaid: sum(settled.filter((e) => e.type === 'EXPENSE')), expensesPending: sum(exp.filter((e) => e.status === 'PENDING')),
    };
  };
  const totals = metrics(byCompetence, settledInRange);
  const comm = { generated: sum(commissions, (c) => c.commissionCents), paid: sum(commissions.filter((c) => c.status === 'PAID'), (c) => c.commissionCents), pending: sum(commissions.filter((c) => c.status === 'PENDING'), (c) => c.commissionCents) };
  // Comissões são custo da barbearia: entram no lucro do total e da atividade "barbearia".
  const commInActivity = !activity || activity === 'BARBERSHOP' ? comm.generated : 0;
  const barbers = new Map();
  for (const c of commissions) {
    const b = barbers.get(c.barberId) ?? { barberId: c.barberId, name: c.barber.name, services: 0, gross: 0, commission: 0 };
    b.services++; b.gross += c.baseCents; b.commission += c.commissionCents;
    barbers.set(c.barberId, b);
  }
  // Centavos -> reais só nos campos de dinheiro (contagens, como "services", ficam como estão).
  const COUNTS = new Set(['services']);
  const cents = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' && !COUNTS.has(k) ? v / 100 : v]));
  return {
    period: { from, to }, filters: { activity: activity?.toLowerCase() ?? null, barberId: barberId ?? null },
    totals: cents({ ...totals, commissions: comm.generated, commissionsPaid: comm.paid, commissionsPending: comm.pending,
      forecast: sum(forecastAppts, (a) => a.priceCents), estimatedProfit: totals.grossRevenue - totals.fees - totals.expenses - commInActivity }),
    byActivity: (activity ? [activity] : ACTIVITIES).map((act) => {
      const m = metrics(byCompetence.filter((e) => e.activity === act), settledInRange.filter((e) => e.activity === act));
      const c = act === 'BARBERSHOP' ? comm.generated : 0;
      return cents({ activity: act.toLowerCase(), ...m, commissions: c, estimatedProfit: m.grossRevenue - m.fees - m.expenses - c });
    }),
    byBarber: [...barbers.values()].map((b) => cents({ ...b, remaining: b.gross - b.commission })).sort((a, b) => b.gross - a.gross),
  };
}
