import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { addDays, localDate, nowLocal, weekday } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { csvMoney, toCsv } from '../lib/csv.js';

// Regras do financeiro (cada valor entra uma única vez):
// - Barbearia: atendimento CONCLUÍDO gera receita "a receber" no valor dos serviços MENOS o que o plano VIP cobriu.
//   Vira "recebida" quando o admin confirma (forma de pagamento na barbearia).
// - VIP: cada mensalidade aprovada pelo provedor é receita recebida (competência = vencimento da mensalidade).
// - Venda no balcão (comanda): cada item é receita recebida da Loja, separada dos serviços; comissão de venda
//   só quando o admin digita o % para quem vendeu.
// - Loja: pedido pago é receita recebida (competência = data do pagamento). Estorno cancela o lançamento.
// - Taxas do meio de pagamento ficam separadas (feeCents = bruto - líquido informado pelo provedor).
// - Comissão: gerada na conclusão, sobre o valor bruto de cada serviço (inclusive os cobertos pelo VIP:
//   o barbeiro trabalhou do mesmo jeito). Fica pendente até o admin registrar o pagamento ao barbeiro.
// - Lançamentos automáticos têm (sourceType, sourceId) únicos: sincronizar de novo nunca duplica.

const METHOD = { PIX: 'PIX', CREDIT_CARD: 'CREDIT_CARD', DEBIT_CARD: 'DEBIT_CARD', BOLETO: 'BOLETO', CASH: 'CASH', OTHER: 'OTHER' }; // CASH/OTHER: pagos no balcão

// Atendimentos concluídos como "pagar depois" há mais de um dia: a mesma regra no aviso da visão geral e na lista para dar baixa.
export const awaitingPaymentWhere = () => ({ type: 'INCOME', status: 'PENDING', activity: 'BARBERSHOP', sourceType: 'appointment', date: { lt: addDays(nowLocal().date, -1) } });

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
  // O motivo do valor menor fica no próprio lançamento do caixa (plano VIP e cupom de desconto).
  const money = (c) => (c / 100).toFixed(2).replace('.', ',');
  const notes = [covered && `VIP cobriu ${money(covered)}`, a.couponCode && `cupom ${a.couponCode}: -${money(a.couponDiscountCents ?? 0)}`].filter(Boolean);
  const description = `${serviceNames(a)} - ${a.user.name}${notes.length ? ` (${notes.join('; ')})` : ''}`;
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
// Comissão de uma linha do atendimento: valor fixo vale por unidade (cada criança do serviço infantil).
export const lineCommission = (rule, line) => (rule?.fixedCents != null && line.qty > 1
  ? Math.min(rule.fixedCents, Math.round(line.priceCents / line.qty)) * line.qty
  : commissionFor(rule, line.priceCents));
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
      created.push(await prisma.commission.create({ data: { appointmentId: a.id, serviceId: s.serviceId, barberId: a.barberId, date: a.date, baseCents: s.priceCents, commissionCents: lineCommission(rule, s), rule: label } }));
    } catch (e) { if (e.code !== 'P2002') throw e; } // já gerada: não duplica (e não muda com regra nova)
  }
  return created;
}

// Previsão do barbeiro: o que ele recebe se concluir os agendamentos confirmados de hoje até o fim da semana
// (domingo; a semana vai de segunda a domingo) e até o fim do mês, com as mesmas regras de comissão.
// commission = null quando a barbearia ainda não cadastrou nenhuma regra.
export async function forecast(barberId) {
  const today = nowLocal().date;
  const [y, m] = today.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const weekEnd = addDays(today, (7 - weekday(today)) % 7);
  const last = weekEnd > monthEnd ? weekEnd : monthEnd;
  const [appts, rules] = await Promise.all([
    prisma.appointment.findMany({ where: { barberId, status: 'CONFIRMED', date: { gte: today, lte: last } }, include: { services: true } }),
    prisma.commissionRule.findMany(),
  ]);
  const until = (to) => {
    const list = appts.filter((a) => a.date <= to);
    const services = list.flatMap((a) => a.services);
    const sum = (f) => services.reduce((t, x) => t + f(x), 0) / 100;
    return { from: today, to, appointments: list.length, gross: sum((x) => x.priceCents), commission: rules.length ? sum((x) => lineCommission(pickRule(rules, barberId, x.serviceId), x)) : null };
  };
  return { week: until(weekEnd), month: until(monthEnd) };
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

/* ---------- Fechamento de caixa ---------- */

// Período do fechamento: o dia, a semana (segunda a domingo) ou o mês da data escolhida.
export function closingRange(period, date) {
  if (period === 'day') return { from: date, to: date };
  if (period === 'week') { const from = addDays(date, -((weekday(date) + 6) % 7)); return { from, to: addDays(from, 6) }; }
  const [y, m] = date.split('-').map(Number);
  return { from: `${date.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

// O que aconteceu no período, para o fechamento:
// - dinheiro (pela data do recebimento): balcão por forma de pagamento, vendas online (loja, VIP e eventos, cada um na
//   sua linha), outros lançamentos, despesas pagas, taxas e estornos das vendas do período;
// - atendimentos (pela data do atendimento): concluídos, ainda confirmados, faltas e cancelados, e as comissões;
// - prévia do próximo dia: atendimentos já agendados (no fechamento do dia, o dia seguinte; na semana e no mês, amanhã).
const ST = { confirmed: 'CONFIRMED', completed: 'COMPLETED', noShow: 'NO_SHOW', cancelled: 'CANCELLED' };
export async function cashClosing(period, date) {
  const { from, to } = closingRange(period, date);
  const tomorrow = addDays(nowLocal().date, 1);
  const nextDate = period === 'day' ? addDays(date, 1) : tomorrow;
  const settled = { status: 'SETTLED', settledOn: { gte: from, lte: to } };
  const byDate = [{ settledOn: 'asc' }, { createdAt: 'asc' }];
  const apptInclude = { user: { select: { name: true } }, barber: { select: { name: true } }, services: { orderBy: { sortOrder: 'asc' } } };
  const apptOrder = [{ date: 'asc' }, { startMin: 'asc' }];
  const [incomes, expenses, pending, refunded, appts, next, comms] = await Promise.all([
    prisma.financialEntry.findMany({ where: { type: 'INCOME', ...settled }, orderBy: byDate }),
    prisma.financialEntry.findMany({ where: { type: 'EXPENSE', ...settled }, orderBy: byDate }),
    prisma.financialEntry.findMany({ where: { sourceType: 'appointment', status: 'PENDING', date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }),
    prisma.financialEntry.findMany({ where: { sourceType: 'payment', status: 'CANCELLED', notes: { startsWith: 'Estornado' }, settledOn: { gte: from, lte: to } }, orderBy: byDate }),
    prisma.appointment.findMany({ where: { date: { gte: from, lte: to } }, include: apptInclude, orderBy: apptOrder }),
    prisma.appointment.findMany({ where: { date: nextDate, status: 'CONFIRMED' }, include: apptInclude, orderBy: apptOrder }),
    prisma.commission.findMany({ where: { date: { gte: from, lte: to }, status: { not: 'CANCELLED' } }, select: { status: true, commissionCents: true } }),
  ]);
  const cents = (v) => v / 100;
  const sumOf = (xs, field = 'amountCents') => xs.reduce((t, e) => t + e[field], 0);
  const total = (xs) => cents(sumOf(xs));
  const byMethod = (xs) => Object.entries(xs.reduce((acc, e) => { const k = e.method ?? 'NONE'; (acc[k] ??= []).push(e); return acc; }, {}))
    .map(([method, list]) => ({ method, count: list.length, total: total(list) })).sort((x, y) => y.total - x.total);
  const line = (e) => ({ id: e.id, date: e.settledOn ?? e.date, description: e.description, amount: cents(e.amountCents), fee: cents(e.feeCents), method: e.method });
  const apptLine = (x) => ({ id: x.id, date: x.date, time: x.time, client: x.user.name, barber: x.barber.name, services: `${serviceNames(x)}${x.couponCode ? ` (cupom ${x.couponCode})` : ''}`, price: cents(x.priceCents) });
  const apptGroup = (list) => ({ count: list.length, total: cents(sumOf(list, 'priceCents')), entries: list.map(apptLine) });
  const counter = incomes.filter((e) => e.sourceType === 'appointment');
  const sales = incomes.filter((e) => e.sourceType === 'saleItem'); // itens vendidos no balcão (comanda e nova venda)
  const online = incomes.filter((e) => e.sourceType === 'payment');
  const manual = incomes.filter((e) => !e.sourceType);
  const onlineOf = (activity) => { const list = online.filter((e) => e.activity === activity); return { count: list.length, total: total(list), fees: cents(sumOf(list, 'feeCents')), byMethod: byMethod(list), entries: list.map(line) }; };
  const paidComms = comms.filter((c) => c.status === 'PAID');
  const barbers = Object.entries(next.reduce((acc, x) => { (acc[x.barber.name] ??= []).push(x); return acc; }, {}))
    .map(([name, list]) => ({ name, count: list.length })).sort((x, y) => y.count - x.count);
  return {
    period, from, to,
    counter: { total: total(counter), count: counter.length, byMethod: byMethod(counter), entries: counter.map(line) },
    sales: { total: total(sales), count: sales.length, byMethod: byMethod(sales), entries: sales.map(line) },
    online: { store: onlineOf('STORE'), vip: onlineOf('VIP'), events: onlineOf('EVENTS') },
    other: { total: total(manual), count: manual.length, entries: manual.map(line) },
    expenses: { total: total(expenses), count: expenses.length, entries: expenses.map(line) },
    received: total(incomes),
    fees: cents(sumOf(incomes, 'feeCents')),
    balance: cents(sumOf(incomes) - sumOf(incomes, 'feeCents') - sumOf(expenses)), // o que sobra: entradas - taxas - despesas
    receivable: { total: total(pending), count: pending.length, entries: pending.map(line) },
    refunds: { total: total(refunded), count: refunded.length, entries: refunded.map(line) },
    appointments: Object.fromEntries(Object.entries(ST).map(([k, st]) => [k, apptGroup(appts.filter((x) => x.status === st))])),
    commissions: { count: comms.length, total: cents(sumOf(comms, 'commissionCents')), paid: cents(sumOf(paidComms, 'commissionCents')), pending: cents(sumOf(comms, 'commissionCents') - sumOf(paidComms, 'commissionCents')) },
    next: { date: nextDate, isTomorrow: nextDate === tomorrow, ...apptGroup(next), barbers },
  };
}

// Planilha do fechamento para o Excel em português: BOM de UTF-8, ponto e vírgula e vírgula decimal.
const METHOD_NAMES = { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito', DEBIT_CARD: 'Cartão de débito', CASH: 'Dinheiro', TRANSFER: 'Transferência', BOLETO: 'Boleto', OTHER: 'Outra', NONE: 'Não informada' };
export function closingCsv(c) {
  const brDate = (iso) => iso.split('-').reverse().join('/');
  const rows = [['Fechamento', `${brDate(c.from)} a ${brDate(c.to)}`], [], ['Resumo', 'Valor']];
  const add = (...r) => rows.push(r);
  const num = csvMoney;
  add('Entradas', num(c.received)); add('Taxas', num(c.fees)); add('Despesas pagas', num(c.expenses.total)); add('Saldo', num(c.balance));
  add('A receber', num(c.receivable.total)); add('Estornos', num(c.refunds.total)); add('Comissões geradas', num(c.commissions.total));
  const entries = (title, list) => {
    if (!list.length) return;
    rows.push([], [title], ['Data', 'Descrição', 'Forma', 'Valor', 'Taxa']);
    for (const e of list) add(brDate(e.date), e.description, METHOD_NAMES[e.method] ?? '', num(e.amount), num(e.fee));
  };
  entries('Balcão (atendimentos pagos)', c.counter.entries);
  entries('Vendas no balcão (produtos e avulsos)', c.sales.entries);
  entries('Loja', c.online.store.entries); entries('Plano VIP', c.online.vip.entries); entries('Eventos', c.online.events.entries);
  entries('Outras entradas', c.other.entries); entries('Despesas pagas', c.expenses.entries);
  entries('A receber', c.receivable.entries); entries('Estornos', c.refunds.entries);
  const appts = (title, g) => {
    if (!g.count) return;
    rows.push([], [`${title} (${g.count})`], ['Data', 'Hora', 'Cliente', 'Barbeiro', 'Serviços', 'Valor']);
    for (const x of g.entries) add(brDate(x.date), x.time, x.client, x.barber, x.services, num(x.price));
  };
  appts('Atendimentos concluídos', c.appointments.completed); appts('Agendamentos confirmados', c.appointments.confirmed);
  appts('Faltas', c.appointments.noShow); appts('Cancelados', c.appointments.cancelled);
  appts(`Agendados para ${brDate(c.next.date)}`, c.next);
  return toCsv(rows);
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
