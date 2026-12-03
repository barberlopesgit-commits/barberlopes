import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';
import { provider } from './paymentProvider.js';
import { notify } from './notify.js';
import { ensureCustomer, MIN_CHARGE_CENTS, refundProviderPayment, REFUNDING_MESSAGE } from './orders.js';
import { waMessage } from './waTemplates.js';

// Inscrições em eventos. Mesmas regras da loja, com "vaga" no lugar de "estoque":
// - a vaga é segurada quando a inscrição é criada (UPDATE condicional: nunca passa do limite);
// - devolvida se o pagamento não vier no prazo (EXPIRED) ou se a inscrição for cancelada antes de pagar;
// - pagamento que chega depois do prazo tenta segurar de novo; sem vaga, vai para revisão (estorno);
// - confirmação só pela leitura da cobrança na API do provedor (webhook, "já paguei" ou rotina).
// Gratuita (sem valor): confirma na hora, sem cobrança.

export const registrationInclude = {
  payments: { orderBy: { createdAt: 'desc' } },
  event: { select: { id: true, title: true, date: true, startTime: true, endTime: true, location: true } },
  user: { select: { name: true, email: true, phone: true } },
};
const brDate = (d) => d.split('-').reverse().join('/');

export function serializeRegistration(r, { admin = false } = {}) {
  const pay = r.payments[0];
  return {
    id: r.id, number: r.number, status: r.status.toLowerCase(), amount: r.amountCents / 100,
    participantName: r.participantName, artistName: r.artistName, phone: r.phone?.replace(/^55/, ''), notes: r.notes,
    event: r.event ? { ...r.event, title: r.eventTitle } : { title: r.eventTitle },
    createdAt: r.createdAt, expiresAt: r.expiresAt, confirmedAt: r.confirmedAt,
    payment: pay ? { status: pay.status.toLowerCase(), method: pay.billingType, inPerson: pay.provider === 'balcao' } : null,
    ...(admin && {
      note: r.note, customer: r.user,
      payment: pay ? { status: pay.status.toLowerCase(), method: pay.billingType, inPerson: pay.provider === 'balcao', providerStatus: pay.providerStatus, providerPaymentId: pay.providerPaymentId, amount: pay.amountCents / 100, net: pay.netAmountCents != null ? pay.netAmountCents / 100 : null, confirmedAt: pay.confirmedAt } : null,
    }),
  };
}

/* ---------- Vagas ---------- */

// Segura uma vaga se houver (capacity null = sem limite). Comparar duas colunas exige SQL.
export async function hold(tx, eventId) {
  const n = await tx.$executeRaw`UPDATE "Event" SET "seatsTaken" = "seatsTaken" + 1 WHERE "id" = ${eventId} AND ("capacity" IS NULL OR "seatsTaken" < "capacity")`;
  if (!n) throw new HttpError(409, 'As vagas deste evento acabaram.');
}
// Devolve a vaga uma única vez (seatHeld vira false de forma condicional).
async function release(tx, registrationId) {
  const claimed = await tx.eventRegistration.updateMany({ where: { id: registrationId, seatHeld: true }, data: { seatHeld: false } });
  if (!claimed.count) return;
  const r = await tx.eventRegistration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
  await tx.event.update({ where: { id: r.eventId }, data: { seatsTaken: { decrement: 1 } } });
}

// O evento aceita inscrição agora? (publicado, inscrições abertas e ainda não começou)
export function registrationState(e, now = nowLocal()) {
  if (e.status !== 'PUBLISHED' || !e.registrationOpen) return 'closed';
  if (e.date < now.date || (e.date === now.date && e.startTime <= now.time)) return 'closed';
  if (e.capacity != null && e.seatsTaken >= e.capacity) return 'full';
  return 'open';
}

/* ---------- Inscrição ---------- */

export async function register(user, eventId, { participantName, artistName, phone, notes, idempotencyKey, cpf }) {
  const existing = await prisma.eventRegistration.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } }, include: registrationInclude });
  if (existing) return existing; // clique duplo ou nova tentativa: mesma inscrição, sem cobrar duas vezes

  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new HttpError(404, 'Evento não encontrado.');
  const state = registrationState(event);
  if (state === 'closed') throw new HttpError(409, 'As inscrições para este evento estão encerradas.');
  if (state === 'full') throw new HttpError(409, 'As vagas deste evento acabaram.');
  const active = await prisma.eventRegistration.findFirst({ where: { eventId, userId: user.id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_REVIEW'] } }, include: registrationInclude });
  if (active) throw new HttpError(409, active.status === 'PENDING_PAYMENT' ? 'Você já tem uma inscrição aguardando pagamento neste evento.' : 'Você já está inscrito neste evento.', { registration: serializeRegistration(active) });

  const fee = event.feeCents ?? 0;
  if (fee > 0 && fee < MIN_CHARGE_CENTS) throw new HttpError(409, 'O valor desta inscrição está abaixo do mínimo para pagamento online. Fale com a barbearia.');
  const customer = fee > 0 ? await ensureCustomer(user, cpf, phone) : null;

  let reg;
  try {
    reg = await prisma.$transaction(async (tx) => {
      await hold(tx, eventId);
      return tx.eventRegistration.create({
        data: {
          eventId, userId: user.id, idempotencyKey, participantName, artistName: artistName || null, phone, notes: notes || null,
          eventTitle: event.title, amountCents: fee,
          ...(fee > 0 ? { expiresAt: new Date(Date.now() + config.STORE_RESERVATION_MINUTES * 60 * 1000) } : { status: 'CONFIRMED', confirmedAt: new Date() }),
        },
      });
    });
  } catch (e) {
    if (e.code === 'P2002') {
      const again = await prisma.eventRegistration.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } }, include: registrationInclude });
      if (again) return again;
      throw new HttpError(409, 'Você já tem uma inscrição ativa neste evento.'); // índice parcial: corrida entre duas abas
    }
    throw e;
  }

  if (fee === 0) {
    notifyConfirmed({ ...reg, event });
    return prisma.eventRegistration.findUnique({ where: { id: reg.id }, include: registrationInclude });
  }
  try {
    const p = await provider().createPayment({
      customer, value: fee / 100, dueDate: nowLocal().date,
      description: `Inscrição #${reg.number} - ${event.title} (${brDate(event.date)}) - ${config.SHOP_NAME}`, externalReference: `reg:${reg.id}`,
    });
    await prisma.payment.create({ data: { providerPaymentId: p.id, registrationId: reg.id, providerStatus: p.status, billingType: p.billingType, amountCents: p.amountCents, invoiceUrl: p.invoiceUrl, dueDate: p.dueDate } });
  } catch (e) {
    // Sem cobrança não há inscrição: cancela e devolve a vaga na hora.
    await prisma.$transaction(async (tx) => {
      await release(tx, reg.id);
      await tx.eventRegistration.update({ where: { id: reg.id }, data: { status: 'CANCELLED', closedAt: new Date(), note: 'Falha ao gerar a cobrança.' } });
    });
    console.error('[inscricao]', e.message);
    throw e instanceof HttpError ? e : new HttpError(502, 'O meio de pagamento não respondeu. Nada foi cobrado; tente de novo em instantes.');
  }
  return prisma.eventRegistration.findUnique({ where: { id: reg.id }, include: registrationInclude });
}

/* ---------- Inscrição paga no balcão (venda do caixa) ---------- */

// Dentro da transação da venda: segura a vaga e confirma na hora. Pago (valor > 0): pagamento aprovado "balcao",
// e o lançamento sai em Eventos · Inscrições como as pagas pelo site. O admin pode inscrever mesmo com as
// inscrições pelo site fechadas, desde que o evento esteja publicado, não tenha passado e tenha vaga.
export async function registerAtCounterInTx(tx, { userId, eventId, participantName, artistName, item, method }) {
  const event = await tx.event.findUnique({ where: { id: eventId } });
  const today = nowLocal().date;
  if (!event || event.status !== 'PUBLISHED') throw new HttpError(404, 'Evento não encontrado ou não publicado.');
  if (event.date < today) throw new HttpError(409, 'Este evento já passou.');
  const active = await tx.eventRegistration.findFirst({ where: { eventId, userId, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_REVIEW'] } } });
  if (active) throw new HttpError(409, `O cliente já tem a inscrição nº ${active.number} neste evento.`);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, phone: true } });
  await hold(tx, eventId);
  const reg = await tx.eventRegistration.create({ data: {
    eventId, userId, idempotencyKey: `balcao_${item.id}`, participantName: participantName || user.name, artistName: artistName || null,
    phone: user.phone ?? '', eventTitle: event.title, amountCents: item.totalCents, status: 'CONFIRMED', confirmedAt: new Date(),
    note: 'Inscrição feita e paga no balcão.',
  } });
  let paymentId = null;
  if (item.totalCents > 0) {
    paymentId = (await tx.payment.create({ data: {
      provider: 'balcao', providerPaymentId: `balcao_${item.id}`, registrationId: reg.id, status: 'APPROVED', providerStatus: 'RECEIVED_IN_PERSON',
      billingType: method, amountCents: item.totalCents, dueDate: today, confirmedAt: new Date(),
    } })).id;
  }
  await tx.saleItem.update({ where: { id: item.id }, data: { paymentId, description: `Inscrição nº ${reg.number} · ${event.title}` } });
  return { registrationId: reg.id, paymentId };
}

/* ---------- Confirmação (chamada pelo syncPayment de orders.js) ---------- */

export async function applyRegistrationPayment(registrationId, p, status) {
  const reg = await prisma.eventRegistration.findUnique({ where: { id: registrationId }, include: { event: true, user: true } });
  if (!reg) return;
  if (status === 'APPROVED') {
    if (p.amountCents !== reg.amountCents || (p.externalReference && p.externalReference !== `reg:${reg.id}`)) {
      await prisma.eventRegistration.updateMany({ where: { id: reg.id, status: { in: ['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'] } }, data: { status: 'PAYMENT_REVIEW', note: 'Pagamento com valor ou referência diferente da inscrição. Confira no Asaas.' } });
      return;
    }
    if (reg.status === 'PENDING_PAYMENT') {
      const r = await prisma.eventRegistration.updateMany({ where: { id: reg.id, status: 'PENDING_PAYMENT' }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
      if (r.count) notifyConfirmed(reg);
    } else if (['EXPIRED', 'CANCELLED'].includes(reg.status)) {
      // Pagou depois do prazo: tenta segurar a vaga de novo; se não der, revisão (estorno).
      try {
        await prisma.$transaction(async (tx) => {
          await hold(tx, reg.eventId);
          const r = await tx.eventRegistration.updateMany({ where: { id: reg.id, status: reg.status, seatHeld: false }, data: { status: 'CONFIRMED', confirmedAt: new Date(), seatHeld: true, closedAt: null } });
          if (!r.count) throw new Error('mudou');
        });
        notifyConfirmed(reg);
      } catch {
        await prisma.eventRegistration.updateMany({ where: { id: reg.id, status: reg.status }, data: { status: 'PAYMENT_REVIEW', note: 'Pago depois do prazo e sem vaga disponível. Estorne no Asaas.' } });
      }
    }
  } else if (status === 'REFUNDED') {
    await prisma.$transaction(async (tx) => {
      const r = await tx.eventRegistration.updateMany({ where: { id: reg.id, status: { in: ['CONFIRMED', 'PAYMENT_REVIEW'] } }, data: { status: 'REFUNDED', closedAt: new Date() } });
      if (r.count) await release(tx, reg.id); // estornada: a vaga volta
      return r.count;
    }).then((count) => count && notifyRefunded(reg)); // avisa uma vez, quando de fato estornou
  } else if (status === 'CANCELLED' && reg.status === 'PENDING_PAYMENT') {
    await closeUnpaid(reg.id, 'CANCELLED', 'Cobrança cancelada no meio de pagamento.');
  }
}

function notifyRefunded(reg) {
  notify({ userId: reg.userId, phone: reg.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, `O pagamento da inscrição nº ${reg.number} (${reg.eventTitle}) foi estornado e a vaga foi liberada. No Pix, o valor volta na hora; no cartão, pode levar até 10 dias úteis.`) })
    .catch((err) => console.error('[inscricao] aviso', err.message));
}

export function notifyConfirmed(reg) {
  const e = reg.event;
  notify({ userId: reg.userId, phone: reg.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, `Inscrição nº ${reg.number} confirmada: ${reg.eventTitle}, ${brDate(e.date)} às ${e.startTime}, ${e.location}. Até lá!`) })
    .catch((err) => console.error('[inscricao] aviso', err.message));
}

async function closeUnpaid(id, status, note) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.eventRegistration.updateMany({ where: { id, status: 'PENDING_PAYMENT' }, data: { status, closedAt: new Date(), note } });
    if (r.count) await release(tx, id);
    return r.count > 0;
  });
}

// Cancelamento: aguardando pagamento (cancela a cobrança) ou gratuita confirmada. Paga e confirmada: estorno no Asaas.
export async function cancelRegistration(reg, note, sync) {
  const pay = reg.payments?.[0];
  if (reg.status === 'CONFIRMED' && reg.amountCents === 0) {
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.eventRegistration.updateMany({ where: { id: reg.id, status: 'CONFIRMED' }, data: { status: 'CANCELLED', closedAt: new Date(), note } });
      if (r.count) await release(tx, reg.id);
      return r.count > 0;
    });
    if (!ok) throw new HttpError(409, 'Esta inscrição mudou agora há pouco. Atualize a página.');
    return;
  }
  if (reg.status !== 'PENDING_PAYMENT') throw new HttpError(409, reg.status === 'CONFIRMED' ? 'Inscrição paga: o cancelamento é feito com estorno pela barbearia.' : 'Esta inscrição não pode mais ser cancelada.');
  if (pay) {
    if ((await sync(pay.providerPaymentId)) === 'APPROVED') throw new HttpError(409, 'Esta inscrição acabou de ser paga e não pode mais ser cancelada aqui.');
    await provider().cancelPayment(pay.providerPaymentId);
  }
  if (!await closeUnpaid(reg.id, 'CANCELLED', note)) throw new HttpError(409, 'Esta inscrição não está mais aguardando pagamento.');
}

// Estorno pela barbearia (paga e confirmada, ou em revisão). A vaga volta quando o Asaas confirma o estorno.
export async function refundRegistration(reg) {
  const pay = reg.payments?.[0];
  if (!pay || reg.amountCents === 0 || !['CONFIRMED', 'PAYMENT_REVIEW'].includes(reg.status)) throw new HttpError(409, 'Só inscrições pagas podem ser estornadas.');
  if (pay.provider === 'balcao') return refundAtCounter(reg, pay); // pago no balcão: a barbearia devolve em mãos
  const status = await refundProviderPayment(pay.providerPaymentId, `Estorno da inscrição #${reg.number} - ${reg.eventTitle}`);
  if (status === 'REFUNDING') throw new HttpError(409, REFUNDING_MESSAGE);
  if (status !== 'REFUNDED') throw new HttpError(409, 'O Asaas ainda não confirmou o estorno. Confira no painel do Asaas e use "Conferir no Asaas".');
}

// Paga no balcão: o dinheiro volta em mãos. Aqui só registra: pagamento estornado, inscrição estornada, vaga de volta
// e o lançamento do financeiro cancelado.
async function refundAtCounter(reg, pay) {
  const done = await prisma.$transaction(async (tx) => {
    const r = await tx.eventRegistration.updateMany({ where: { id: reg.id, status: { in: ['CONFIRMED', 'PAYMENT_REVIEW'] } }, data: { status: 'REFUNDED', closedAt: new Date(), note: 'Estornada no balcão (dinheiro devolvido em mãos).' } });
    if (!r.count) return false;
    await tx.payment.update({ where: { id: pay.id }, data: { status: 'REFUNDED', providerStatus: 'REFUNDED_IN_PERSON' } });
    await release(tx, reg.id);
    return true;
  });
  if (!done) throw new HttpError(409, 'Esta inscrição mudou agora há pouco. Atualize a página.');
  const { syncPaymentEntry } = await import('./finance.js');
  await syncPaymentEntry(pay.id);
}

// Rotina: inscrições com prazo vencido. Antes de expirar, confere se não foram pagas (webhook perdido).
export async function expireRegistrations(sync) {
  const due = await prisma.eventRegistration.findMany({ where: { status: 'PENDING_PAYMENT', expiresAt: { lt: new Date() } }, include: { payments: true }, take: 50 });
  for (const r of due) {
    try {
      const pay = r.payments[0];
      if (pay && (await sync(pay.providerPaymentId)) === 'APPROVED') continue;
      if (pay) await provider().cancelPayment(pay.providerPaymentId);
      await closeUnpaid(r.id, 'EXPIRED', 'Prazo de pagamento encerrado; vaga devolvida.');
    } catch (e) { console.error('[inscricao] expirar', r.id, e.message); }
  }
}
