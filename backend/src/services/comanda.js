import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { addDays, nowLocal } from '../lib/time.js';
import { periodEnd, recomputeSubscription } from './vip.js';
import { syncPaymentEntry } from './finance.js';
import { notifyConfirmed, registerAtCounterInTx } from './eventRegistrations.js';
import { resolveServices } from './scheduling.js';

// Comanda (só o administrador): no fechamento do atendimento entram serviços a mais e itens vendidos no balcão.
// - Serviço a mais: vira linha do próprio atendimento, pelo preço da tabela. A comissão sai pela regra do barbeiro,
//   como os outros serviços, e o plano VIP cobre se o serviço estiver no plano. Não mexe na agenda.
// - Item vendido (produto da loja ou avulso): fica numa venda ligada ao atendimento, com lançamento próprio no
//   financeiro (Loja), separado dos serviços. Produto baixa o estoque. Comissão de venda: % digitado pelo admin,
//   para o barbeiro que vendeu (zero = sem comissão).
// - Plano VIP (pago no balcão): ativa a assinatura do cliente por um mês (ou renova: mais um mês depois do período
//   pago). Gera um pagamento aprovado "balcao", e daí em diante tudo funciona como no VIP pago pelo site: o
//   lançamento sai em VIP · Mensalidade, cada corte desconta sozinho e o cliente acompanha em "Meu VIP".
//   Venda de plano não tem comissão automática; só a de venda, se o admin digitar o %.
// Tudo é gravado numa transação só, junto com a conclusão: ou a comanda inteira fecha, ou nada muda.

const id = z.string().min(1).max(40);
const money = z.number().min(0, 'Preço inválido.').max(100000).transform((v) => Math.round(v * 100));
const seller = {
  sellerBarberId: id.nullable().default(null),
  commissionPct: z.number().min(0, 'Comissão inválida.').max(100, 'Comissão de no máximo 100%.').default(0),
};
export const saleItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product'), variantId: id, qty: z.number().int().min(1).max(50).default(1), unitPrice: money.optional(), ...seller }),
  z.object({ kind: z.literal('custom'), description: z.string().trim().min(2, 'Descreva o item.').max(80), qty: z.number().int().min(1).max(50).default(1), unitPrice: money, ...seller }),
  z.object({ kind: z.literal('vip'), planId: id, unitPrice: money.optional(), ...seller }),
  z.object({ kind: z.literal('event'), eventId: id, participantName: z.string().trim().max(80).optional(), artistName: z.string().trim().max(80).optional(), unitPrice: money.optional(), ...seller }),
]).refine((i) => !i.commissionPct || i.sellerBarberId, { message: 'Escolha quem vendeu para dar a comissão.' });
export const comandaSchema = {
  extraServiceIds: z.array(id).max(5).default([]),
  items: z.array(saleItemSchema).max(30).default([]),
};

const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Serviços a mais no atendimento (dentro da transação). Devolve o valor somado ao atendimento.
async function addExtraServices(tx, a, serviceIds) {
  if (!serviceIds.length) return 0;
  const ids = [...new Set(serviceIds)];
  const repeated = a.services.find((s) => ids.includes(s.serviceId));
  if (repeated) throw new HttpError(409, `${repeated.name} já está na comanda.`);
  const found = await tx.service.findMany({ where: { id: { in: ids }, active: true } });
  if (found.length !== ids.length) throw new HttpError(404, 'Serviço não encontrado ou desativado.');
  if (found.some((s) => s.kids)) throw new HttpError(400, 'O corte infantil não entra como serviço a mais: agende para a criança.');
  const order = Math.max(-1, ...a.services.map((s) => s.sortOrder));
  await tx.appointmentService.createMany({
    data: ids.map((sid, i) => { const s = found.find((x) => x.id === sid); return { appointmentId: a.id, serviceId: s.id, name: s.name, priceCents: s.priceCents, duration: s.duration, qty: 1, sortOrder: order + 1 + i, extra: true }; }),
  });
  return found.reduce((t, s) => t + s.priceCents, 0);
}

// Linhas da venda com preço e descrição vindos do banco (produto) ou digitados (avulso). Baixa o estoque.
async function buildItems(tx, items, userId) {
  const sellers = [...new Set(items.map((i) => i.sellerBarberId).filter(Boolean))];
  if (sellers.length && (await tx.barber.count({ where: { id: { in: sellers }, removedAt: null } })) !== sellers.length) throw new HttpError(404, 'Barbeiro (quem vendeu) não encontrado.');
  const out = [];
  for (const [i, it] of items.entries()) {
    let description = it.description, unit = it.unitPrice, variantId = null, planId = null, event = null;
    if (it.kind === 'event') {
      if (!userId) throw new HttpError(400, 'A inscrição precisa de um cliente cadastrado (a inscrição fica no nome dele).');
      const e = await tx.event.findUnique({ where: { id: it.eventId } });
      if (!e) throw new HttpError(404, 'Evento não encontrado.');
      description = `Inscrição · ${e.title}`;
      unit ??= e.feeCents ?? 0;
      event = { eventId: e.id, participantName: it.participantName, artistName: it.artistName };
    } else if (it.kind === 'vip') {
      if (!userId) throw new HttpError(400, 'O plano VIP precisa de um cliente cadastrado (é ele quem usa os benefícios).');
      const plan = await tx.vipPlan.findUnique({ where: { id: it.planId } });
      if (!plan || plan.status === 'ARCHIVED') throw new HttpError(404, 'Plano VIP não encontrado.');
      description = plan.name;
      unit ??= plan.priceCents;
      planId = plan.id;
    } else if (it.kind === 'product') {
      const v = await tx.productVariant.findUnique({ where: { id: it.variantId }, include: { product: true } });
      if (!v || !v.active || v.product.status === 'ARCHIVED') throw new HttpError(404, 'Produto não encontrado ou fora de venda.');
      description = [v.product.name, v.size, v.color].filter(Boolean).join(' · ');
      unit ??= v.product.promoPriceCents ?? v.product.priceCents; // o admin pode mudar o preço na hora
      // Condicional: duas vendas ao mesmo tempo nunca deixam o estoque negativo.
      const r = await tx.productVariant.updateMany({ where: { id: v.id, stock: { gte: it.qty } }, data: { stock: { decrement: it.qty } } });
      if (!r.count) throw new HttpError(409, `Sem estoque de ${description} (restam ${v.stock}).`);
      variantId = v.id;
    }
    const qty = ['vip', 'event'].includes(it.kind) ? 1 : it.qty;
    out.push({ kind: it.kind.toUpperCase(), description, variantId, qty, unitPriceCents: unit, totalCents: unit * qty,
      sellerBarberId: it.sellerBarberId, commissionBps: Math.round(it.commissionPct * 100), sortOrder: i, planId, event });
  }
  return out;
}

const brDate = (d) => d.split('-').reverse().join('/');

// Plano VIP pago no balcão: assinatura nova (ou a aberta, do mesmo plano) + um mês pago a partir de hoje ou do fim
// do período já pago. Dentro da transação da venda.
async function activateVipInTx(tx, { userId, planId, item, method }) {
  const today = nowLocal().date;
  const plan = await tx.vipPlan.findUnique({ where: { id: planId } });
  let sub = await tx.subscription.findFirst({ where: { userId, status: { not: 'CANCELLED' } } });
  if (sub && sub.planId !== planId) throw new HttpError(409, `O cliente já tem o ${sub.planName}. Para trocar de plano, cancele o atual em VIP.`);
  if (sub?.providerSubscriptionId) throw new HttpError(409, 'Este cliente paga o VIP pelo site (cobrança online). Cancele a assinatura online antes de receber no balcão.');
  if (!sub) {
    try { sub = await tx.subscription.create({ data: { userId, planId, planName: plan.name, priceCents: item.unitPriceCents } }); }
    catch (e) { if (e.code === 'P2002') throw new HttpError(409, 'O cliente já tem uma assinatura VIP aberta.'); throw e; }
  }
  const start = sub.paidUntil && sub.paidUntil >= today ? addDays(sub.paidUntil, 1) : today;
  if (start > addDays(today, 32)) throw new HttpError(409, `O plano já está pago até ${brDate(sub.paidUntil)}.`);
  const payment = await tx.payment.create({ data: {
    provider: 'balcao', providerPaymentId: `balcao_${item.id}`, subscriptionId: sub.id, status: 'APPROVED', providerStatus: 'RECEIVED_IN_PERSON',
    billingType: method, amountCents: item.totalCents, dueDate: start, confirmedAt: new Date(),
  } });
  await tx.saleItem.update({ where: { id: item.id }, data: { paymentId: payment.id, description: `${plan.name} · ${brDate(start)} a ${brDate(periodEnd(start))}` } });
  return { subscriptionId: sub.id, paymentId: payment.id };
}

export async function createSaleInTx(tx, { appointmentId = null, userId = null, customerName = null, method, items, createdById, date = nowLocal().date }) {
  const lines = await buildItems(tx, items, userId);
  if (lines.filter((l) => l.kind === 'VIP').length > 1) throw new HttpError(400, 'Um plano VIP por venda.');
  const sale = await tx.sale.create({
    data: { appointmentId, userId, customerName, method, totalCents: lines.reduce((t, l) => t + l.totalCents, 0), date, createdById,
      items: { create: lines.map((l) => ({ ...l, planId: undefined, event: undefined })) } },
    include: { items: true },
  });
  const vip = [];
  for (const l of lines.filter((x) => x.planId)) {
    const item = sale.items.find((i) => i.sortOrder === l.sortOrder);
    vip.push(await activateVipInTx(tx, { userId, planId: l.planId, item, method }));
  }
  const events = [];
  for (const l of lines.filter((x) => x.event)) {
    const item = sale.items.find((i) => i.sortOrder === l.sortOrder);
    events.push(await registerAtCounterInTx(tx, { userId, ...l.event, item, method }));
  }
  return { ...sale, vip, events };
}

// Depois da transação: situação da assinatura (ativa, pago até...) e lançamentos/comissões da venda.
export async function afterSale(sale) {
  for (const v of sale.vip ?? []) {
    await recomputeSubscription(v.subscriptionId);
    await syncPaymentEntry(v.paymentId); // VIP · Mensalidade
  }
  for (const ev of sale.events ?? []) {
    if (ev.paymentId) await syncPaymentEntry(ev.paymentId); // Eventos · Inscrições
    const reg = await prisma.eventRegistration.findUnique({ where: { id: ev.registrationId }, include: { event: true } });
    if (reg) notifyConfirmed(reg);
  }
  await syncSaleEntries(sale.id);
}

// Fecha a comanda de um atendimento confirmado: serviços a mais, itens vendidos e a conclusão, juntos.
// Duas pessoas fechando ao mesmo tempo: a segunda recebe 409 e nada dela é gravado.
async function closeInTx(tx, appointmentId, { extraServiceIds, items, method, saleDate }, createdById) {
  const a = await tx.appointment.findUnique({ where: { id: appointmentId }, include: { services: true } });
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  const extra = await addExtraServices(tx, a, extraServiceIds);
  const r = await tx.appointment.updateMany({ where: { id: a.id, status: 'CONFIRMED' }, data: { status: 'COMPLETED', priceCents: { increment: extra } } });
  if (!r.count) throw new HttpError(409, 'Esta comanda já foi fechada. Atualize a lista.');
  const sale = items.length ? await createSaleInTx(tx, { appointmentId: a.id, userId: a.userId, method, items, createdById, ...(saleDate && { date: saleDate }) }) : null;
  return { sale };
}

export async function closeComanda(appointmentId, { extraServiceIds, items, method }, createdById) {
  if (items.length && !method) throw new HttpError(400, 'Escolha a forma de pagamento para fechar a comanda com itens vendidos.');
  return prisma.$transaction((tx) => closeInTx(tx, appointmentId, { extraServiceIds, items, method }, createdById), { maxWait: 5000, timeout: 15000 });
}

// Editar a comanda de um atendimento concluído: desfaz o fechamento (serviços a mais, itens vendidos com o estoque
// de volta, lançamentos, comissões e uso do VIP) e fecha de novo com o que foi corrigido, numa transação só.
// Não edita: comissão já paga (o dinheiro saiu) e venda com plano VIP ou inscrição (ajustados em VIP e Eventos).
const comandaInclude = { services: true, commissions: true, sale: { include: { items: { include: { commission: true } } } } };
export function editBlock(a) {
  if (a.status !== 'COMPLETED') return 'Só dá para editar a comanda de um atendimento concluído.';
  const items = a.sale?.items ?? [];
  if (items.some((i) => ['VIP', 'EVENT'].includes(i.kind))) return 'Esta comanda tem plano VIP ou inscrição em evento: ajuste na tela VIP ou em Eventos.';
  if ([...a.commissions, ...items.map((i) => i.commission)].some((c) => c?.status === 'PAID')) return 'A comissão deste atendimento já foi paga ao barbeiro: não dá para editar. Lance a diferença em Nova venda.';
  return null;
}

// O que está na comanda hoje, para abrir a edição já preenchida.
export async function comandaOf(appointmentId) {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, include: comandaInclude });
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  const entry = await prisma.financialEntry.findUnique({ where: { sourceType_sourceId: { sourceType: 'appointment', sourceId: a.id } } });
  return {
    blocked: editBlock(a),
    extraServiceIds: a.services.filter((s) => s.extra).map((s) => s.serviceId),
    method: a.sale?.method ?? (entry?.status === 'SETTLED' ? entry.method : null),
    items: (a.sale?.items ?? []).sort((x, y) => x.sortOrder - y.sortOrder).map((i) => ({
      kind: i.kind.toLowerCase(), variantId: i.variantId, description: i.description, qty: i.qty, unitPrice: i.unitPriceCents / 100,
      sellerBarberId: i.sellerBarberId, commissionPct: i.commissionBps / 100,
    })),
  };
}

async function reopenInTx(tx, appointmentId) {
  const a = await tx.appointment.findUnique({ where: { id: appointmentId }, include: comandaInclude });
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  const blocked = editBlock(a);
  if (blocked) throw new HttpError(409, blocked);
  const items = a.sale?.items ?? [];
  for (const i of items) if (i.kind === 'PRODUCT' && i.variantId) await tx.productVariant.update({ where: { id: i.variantId }, data: { stock: { increment: i.qty } } });
  await tx.financialEntry.deleteMany({ where: { OR: [{ sourceType: 'appointment', sourceId: a.id }, { sourceType: 'saleItem', sourceId: { in: items.map((i) => i.id) } }] } });
  if (a.sale) await tx.sale.delete({ where: { id: a.sale.id } }); // itens e comissões de venda vão junto
  await tx.commission.deleteMany({ where: { appointmentId: a.id } });
  await tx.vipUsage.deleteMany({ where: { appointmentId: a.id } });
  const extras = a.services.filter((s) => s.extra);
  if (extras.length) await tx.appointmentService.deleteMany({ where: { id: { in: extras.map((s) => s.id) } } });
  const r = await tx.appointment.updateMany({ where: { id: a.id, status: 'COMPLETED' }, data: { status: 'CONFIRMED', priceCents: { decrement: extras.reduce((t, s) => t + s.priceCents, 0) } } });
  if (!r.count) throw new HttpError(409, 'A comanda mudou enquanto você editava. Atualize a lista.');
  return a.sale?.date ?? null; // a venda corrigida fica no mesmo dia da original
}

export async function editComanda(appointmentId, { extraServiceIds, items, method }, createdById) {
  if (items.some((i) => ['vip', 'event'].includes(i.kind))) throw new HttpError(400, 'Plano VIP e inscrição em evento não entram na edição: use a tela VIP ou Eventos.');
  if (items.length && !method) throw new HttpError(400, 'Escolha a forma de pagamento para fechar a comanda com itens vendidos.');
  return prisma.$transaction(async (tx) => {
    const saleDate = await reopenInTx(tx, appointmentId);
    return closeInTx(tx, appointmentId, { extraServiceIds, items, method, saleDate }, createdById);
  }, { maxWait: 5000, timeout: 15000 });
}

// Corte no balcão (sem agendamento): o cliente chegou e foi atendido, por qualquer barbeiro da equipe, inclusive
// quem não aparece no agendamento online. Cria o atendimento já no horário informado (não passa pelas regras da
// agenda: horário de trabalho, intervalo entre inícios), e a conclusão segue como a de qualquer atendimento:
// comissão pela regra do barbeiro, VIP cobre o que estiver no plano, itens vendidos juntos.
// A trava de sobreposição continua: o mesmo barbeiro não fica com dois atendimentos no mesmo horário.
export const walkInSchema = {
  userId: id, barberId: id, serviceIds: z.array(id).min(1, 'Escolha pelo menos um serviço.').max(5),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido.'),
};
export async function createWalkIn({ userId, barberId, serviceIds, date, time }, createdById) {
  const today = nowLocal().date;
  date ??= today;
  if (date > today) throw new HttpError(400, 'O corte no balcão é de hoje (ou de um dia que já passou). Para depois, agende pela Recepção.');
  if (date < addDays(today, -31)) throw new HttpError(400, 'Data muito antiga.');
  const [user, barber] = await Promise.all([prisma.user.findUnique({ where: { id: userId } }), prisma.barber.findUnique({ where: { id: barberId } })]);
  if (!user || user.deletedAt) throw new HttpError(404, 'Cliente não encontrado.');
  if (!barber || barber.removedAt || !barber.active) throw new HttpError(404, 'Barbeiro não encontrado.');
  const services = await resolveServices(serviceIds);
  const [h, m] = time.split(':').map(Number);
  const start = h * 60 + m, end = start + services.duration;
  if (end > 24 * 60) throw new HttpError(400, 'O atendimento passaria da meia-noite. Ajuste o horário.');
  try {
    return await prisma.appointment.create({ data: {
      userId, createdById, barberId, date, time, startMin: start, endMin: end, priceCents: services.priceCents, duration: services.duration,
      services: { create: services.list.map((x, i) => ({ serviceId: x.id, name: x.name, priceCents: x.priceCents, duration: x.duration, qty: x.qty, sortOrder: i })) },
    } });
  } catch (e) {
    if (/Appointment_no_overlap|23P01/.test(`${e?.message} ${e?.meta?.code ?? ''}`)) throw new HttpError(409, `${barber.name} já tem um atendimento nesse horário. Ajuste o horário.`);
    throw e;
  }
}

// Lançamentos e comissões dos itens vendidos. Um lançamento por item (sourceType saleItem): nunca duplica.
export async function syncSaleEntries(saleId) {
  const sale = await prisma.sale.findUnique({ where: { id: saleId }, include: { items: { include: { seller: true } }, user: { select: { name: true } } } });
  if (!sale) return;
  const who = sale.user?.name ?? sale.customerName ?? 'Venda no balcão';
  for (const it of sale.items) {
    // VIP e evento: o lançamento é o do pagamento (VIP · Mensalidade, Eventos); aqui só a comissão de venda.
    if (['PRODUCT', 'CUSTOM'].includes(it.kind) && it.totalCents > 0) {
      const data = { type: 'INCOME', activity: 'STORE', category: 'Vendas no balcão', description: `${it.description}${it.qty > 1 ? ` (${it.qty}x)` : ''} - ${who} (venda #${sale.number})`,
        amountCents: it.totalCents, date: sale.date, settledOn: sale.date, status: 'SETTLED', method: sale.method, sourceType: 'saleItem', sourceId: it.id, createdById: sale.createdById };
      try { await prisma.financialEntry.create({ data }); } catch (e) { if (e.code !== 'P2002') throw e; }
    }
    if (it.sellerBarberId && it.commissionBps > 0 && it.totalCents > 0) {
      const pct = (it.commissionBps / 100).toLocaleString('pt-BR');
      const data = { saleItemId: it.id, barberId: it.sellerBarberId, date: sale.date, baseCents: it.totalCents, commissionCents: Math.round((it.totalCents * it.commissionBps) / 10000), rule: `Venda: ${pct}% de ${brl(it.totalCents)}` };
      try { await prisma.commission.create({ data }); } catch (e) { if (e.code !== 'P2002') throw e; }
    }
  }
}

export const serializeSale = (s) => s && ({
  id: s.id, number: s.number, method: s.method, total: s.totalCents / 100, date: s.date,
  items: s.items.sort((a, b) => a.sortOrder - b.sortOrder).map((i) => ({
    id: i.id, kind: i.kind.toLowerCase(), description: i.description, qty: i.qty, unitPrice: i.unitPriceCents / 100, total: i.totalCents / 100,
    sellerBarberId: i.sellerBarberId, commissionPct: i.commissionBps / 100,
  })),
});

// Catálogo da comanda: serviços ativos, produtos à venda (com estoque por tamanho e cor) e a equipe (quem vendeu).
export async function comandaCatalog() {
  const [services, products, barbers, plans, events] = await Promise.all([
    prisma.service.findMany({ where: { active: true, kids: false }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.product.findMany({ where: { status: { not: 'ARCHIVED' } }, include: { variants: { where: { active: true }, orderBy: [{ size: 'asc' }, { color: 'asc' }] } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.barber.findMany({ where: { removedAt: null, active: true }, orderBy: { name: 'asc' } }),
    prisma.vipPlan.findMany({ where: { status: { not: 'ARCHIVED' } }, include: { services: true }, orderBy: [{ sortOrder: 'asc' }, { priceCents: 'asc' }] }),
    prisma.event.findMany({ where: { status: 'PUBLISHED', date: { gte: nowLocal().date } }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }] }),
  ]);
  return {
    services: services.map((s) => ({ id: s.id, name: s.name, price: s.priceCents / 100 })),
    products: products.filter((p) => p.variants.length).map((p) => ({
      id: p.id, name: p.name, category: p.category, price: (p.promoPriceCents ?? p.priceCents) / 100,
      variants: p.variants.map((v) => ({ id: v.id, size: v.size, color: v.color, stock: v.stock })),
    })),
    barbers: barbers.map((b) => ({ id: b.id, name: b.name, online: b.onlineBooking })),
    events: events.map((e) => ({ id: e.id, title: e.title, date: e.date, startTime: e.startTime, fee: (e.feeCents ?? 0) / 100, seatsLeft: e.capacity == null ? null : Math.max(0, e.capacity - e.seatsTaken) })),
    plans: plans.map((p) => ({ id: p.id, name: p.name, price: p.priceCents / 100, serviceIds: p.services.map((x) => x.serviceId) })),
  };
}
