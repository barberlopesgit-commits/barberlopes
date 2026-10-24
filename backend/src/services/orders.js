import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';
import { quoteCart } from './catalog.js';
import { mapStatus, provider, REFUND_IN_PROGRESS } from './paymentProvider.js';
import { notify } from './notify.js';
import { recomputeSubscription, refreshByProviderId } from './vip.js';
import { syncPaymentEntry } from './finance.js';
import { applyRegistrationPayment, expireRegistrations } from './eventRegistrations.js';
import { waMessage } from './waTemplates.js';

// Regras do estoque na loja:
// - reservado (baixado) quando o pedido é criado, com UPDATE condicional: nunca vende o que não tem;
// - devolvido se o pagamento não vier no prazo (EXPIRED) ou se o pedido for cancelado antes de pagar;
// - pagamento que chega depois do prazo tenta reservar de novo; sem estoque, o pedido vai para revisão (estorno);
// - estorno de pedido já pago NÃO devolve ao estoque automaticamente (a peça pode estar com o cliente): o admin ajusta.

// O Asaas não aceita cobrança menor que R$ 5,00 (testado no sandbox: "O valor mínimo ... é R$ 5,00").
export const MIN_CHARGE_CENTS = 500;
const brlCents = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function isValidCpf(value) {
  const d = String(value ?? '').replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export const orderInclude = { items: true, payments: { orderBy: { createdAt: 'desc' } }, user: { select: { name: true, email: true, phone: true } } };

export function serializeOrder(o, { admin = false } = {}) {
  const pay = o.payments[0];
  return {
    id: o.id, number: o.number, status: o.status.toLowerCase(), total: o.totalCents / 100,
    createdAt: o.createdAt, expiresAt: o.expiresAt, paidAt: o.paidAt,
    items: o.items.map((i) => ({ productName: i.productName, size: i.size, color: i.color, qty: i.qty, unitPrice: i.unitPriceCents / 100, lineTotal: (i.unitPriceCents * i.qty) / 100 })),
    payment: pay ? { status: pay.status.toLowerCase(), method: pay.billingType, invoiceUrl: o.status === 'PENDING_PAYMENT' ? pay.invoiceUrl : null } : null,
    ...(admin && {
      note: o.note, customer: o.user,
      payment: pay ? { status: pay.status.toLowerCase(), method: pay.billingType, providerStatus: pay.providerStatus, providerPaymentId: pay.providerPaymentId, amount: pay.amountCents / 100, net: pay.netAmountCents != null ? pay.netAmountCents / 100 : null, confirmedAt: pay.confirmedAt } : null,
    }),
  };
}

/* ---------- Estoque ---------- */

async function reserve(tx, lines) {
  for (const l of lines) {
    const r = await tx.productVariant.updateMany({
      where: { id: l.variantId, active: true, stock: { gte: l.qty }, product: { status: 'ACTIVE' } },
      data: { stock: { decrement: l.qty } },
    });
    if (!r.count) throw new HttpError(409, `${l.name} (${l.size}, ${l.color}) acabou de esgotar ou não tem essa quantidade. Atualize o carrinho.`);
  }
}

// Devolve o estoque uma única vez (stockReserved vira false de forma condicional).
async function release(tx, orderId) {
  const claimed = await tx.order.updateMany({ where: { id: orderId, stockReserved: true }, data: { stockReserved: false } });
  if (!claimed.count) return;
  const items = await tx.orderItem.findMany({ where: { orderId } });
  for (const i of items) await tx.productVariant.update({ where: { id: i.variantId }, data: { stock: { increment: i.qty } } });
}

/* ---------- Compra ---------- */

export async function ensureCustomer(user, cpf, phone) {
  if (user.asaasCustomerId) return user.asaasCustomerId;
  if (!cpf) throw new HttpError(400, 'Informe seu CPF para pagar (exigência do meio de pagamento).');
  if (!isValidCpf(cpf)) throw new HttpError(400, 'CPF inválido.');
  let id;
  try {
    id = await provider().createCustomer({ name: user.name, cpfCnpj: cpf.replace(/\D/g, ''), email: user.email, mobilePhone: phone || user.phone?.replace(/^55/, '') || undefined, externalReference: user.id });
  } catch (e) {
    if (e.status === 400) throw new HttpError(400, `Não foi possível cadastrar seus dados no meio de pagamento: ${e.providerErrors?.[0]?.description ?? 'confira o CPF'}`);
    throw e;
  }
  await prisma.user.update({ where: { id: user.id }, data: { asaasCustomerId: id } });
  return id;
}

export async function checkout(user, { items, idempotencyKey, cpf, phone }) {
  const existing = await prisma.order.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } }, include: orderInclude });
  if (existing) return existing; // clique duplo ou nova tentativa: mesmo pedido, sem cobrar duas vezes

  const customer = await ensureCustomer(user, cpf, phone);
  let order;
  try {
    order = await prisma.$transaction(async (tx) => {
      const q = await quoteCart(items, tx); // preço e disponibilidade sempre do banco
      if (!q.ok) throw new HttpError(409, q.lines.find((l) => l.error)?.error ?? 'Revise o carrinho.');
      if (q.totalCents < MIN_CHARGE_CENTS) throw new HttpError(400, `O valor mínimo para pagar online é ${brlCents(MIN_CHARGE_CENTS)}.`);
      await reserve(tx, q.lines);
      return tx.order.create({
        data: {
          userId: user.id, idempotencyKey, totalCents: q.totalCents,
          expiresAt: new Date(Date.now() + config.STORE_RESERVATION_MINUTES * 60 * 1000),
          items: { create: q.lines.map((l) => ({ variantId: l.variantId, productName: l.name, size: l.size, color: l.color, unitPriceCents: l._unitCents, qty: l.qty })) },
        },
      });
    });
  } catch (e) {
    if (e.code === 'P2002') return prisma.order.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } }, include: orderInclude });
    throw e;
  }

  try {
    const p = await provider().createPayment({
      customer, value: order.totalCents / 100, dueDate: nowLocal().date,
      description: `Pedido #${order.number} - ${config.SHOP_NAME}`, externalReference: order.id,
      successUrl: `${config.FRONTEND_URL}/pedidos/${order.id}`,
    });
    await prisma.payment.create({ data: { providerPaymentId: p.id, orderId: order.id, providerStatus: p.status, billingType: p.billingType, amountCents: p.amountCents, invoiceUrl: p.invoiceUrl, dueDate: p.dueDate } });
  } catch (e) {
    // Sem cobrança não há pedido: cancela e devolve o estoque na hora.
    await prisma.$transaction(async (tx) => {
      await release(tx, order.id);
      await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', closedAt: new Date(), note: 'Falha ao gerar a cobrança.' } });
    });
    console.error('[checkout]', e.message);
    throw e instanceof HttpError ? e : new HttpError(502, 'O meio de pagamento não respondeu. Nada foi cobrado; tente de novo em instantes.');
  }
  return prisma.order.findUnique({ where: { id: order.id }, include: orderInclude });
}

/* ---------- Confirmação (webhook, verificação manual e rotina) ---------- */

// Lê a cobrança NA API do provedor (com a nossa chave) e aplica ao pedido. Nunca usa o que o navegador
// ou o corpo do webhook dizem sobre o status. Seguro para rodar várias vezes (transições condicionais).
export async function syncPayment(providerPaymentId) {
  const payment = await prisma.payment.findUnique({ where: { providerPaymentId }, include: { order: { include: { user: true } } } });
  if (!payment) return null; // cobrança que não é nossa (ou de outro sistema na mesma conta)
  const p = await provider().getPayment(providerPaymentId);
  const status = mapStatus(p);
  await prisma.payment.update({
    where: { id: payment.id },
    data: { status, providerStatus: p.status, billingType: p.billingType, netAmountCents: p.netAmountCents, ...(status === 'APPROVED' && !payment.confirmedAt && { confirmedAt: new Date() }) },
  });
  await syncPaymentEntry(payment.id); // financeiro: recebido (aprovado) ou cancelado (estorno)
  if (payment.subscriptionId) { await recomputeSubscription(payment.subscriptionId); return status; } // mensalidade VIP
  if (payment.registrationId) { await applyRegistrationPayment(payment.registrationId, p, status); return status; } // inscrição em evento
  const order = payment.order;
  if (!order) return status;

  if (status === 'APPROVED') {
    const mismatch = p.amountCents !== order.totalCents || (p.externalReference && p.externalReference !== order.id);
    if (mismatch) {
      await prisma.order.updateMany({ where: { id: order.id, status: { in: ['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'] } }, data: { status: 'PAYMENT_REVIEW', note: 'Pagamento com valor ou referência diferente do pedido. Confira no Asaas.' } });
      return status;
    }
    if (order.status === 'PENDING_PAYMENT') {
      const r = await prisma.order.updateMany({ where: { id: order.id, status: 'PENDING_PAYMENT' }, data: { status: 'PAID', paidAt: new Date() } });
      if (r.count) notifyPaid(order);
    } else if (['EXPIRED', 'CANCELLED'].includes(order.status)) {
      // Pagou depois do prazo: tenta reservar de novo; se não der, revisão (estorno).
      try {
        await prisma.$transaction(async (tx) => {
          const items = await tx.orderItem.findMany({ where: { orderId: order.id } });
          await reserve(tx, items.map((i) => ({ variantId: i.variantId, qty: i.qty, name: i.productName, size: i.size, color: i.color })));
          const r = await tx.order.updateMany({ where: { id: order.id, status: order.status, stockReserved: false }, data: { status: 'PAID', paidAt: new Date(), stockReserved: true, closedAt: null } });
          if (!r.count) throw new Error('mudou');
        });
        notifyPaid(order);
      } catch {
        await prisma.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: 'PAYMENT_REVIEW', note: 'Pago depois do prazo e sem estoque para reservar de novo. Estorne no Asaas.' } });
      }
    }
  } else if (status === 'REFUNDED') {
    const r = await prisma.order.updateMany({ where: { id: order.id, status: { in: ['PAID', 'READY_FOR_PICKUP', 'DELIVERED', 'PAYMENT_REVIEW'] } }, data: { status: 'REFUNDED', closedAt: new Date() } });
    if (r.count) notifyRefunded(order); // pelo painel, pelo Asaas ou concluído depois: avisa uma vez, quando de fato estornou
  } else if (status === 'CANCELLED' && order.status === 'PENDING_PAYMENT') {
    await closeUnpaid(order.id, 'CANCELLED', 'Cobrança cancelada no meio de pagamento.');
  }
  return status;
}

function notifyRefunded(order) {
  notify({ userId: order.userId, phone: order.user?.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, `O pagamento do pedido nº ${order.number} foi estornado. No Pix, o valor volta na hora; no cartão, pode levar até 10 dias úteis para aparecer na fatura.`) })
    .catch((e) => console.error('[estorno] aviso', e.message));
}

function notifyPaid(order) {
  notify({ userId: order.userId, phone: order.user?.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, `Pagamento do pedido nº ${order.number} confirmado. Avisaremos quando estiver pronto para retirar.`) })
    .catch((e) => console.error('[orders] aviso', e.message));
}

async function closeUnpaid(orderId, status, note) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.order.updateMany({ where: { id: orderId, status: 'PENDING_PAYMENT' }, data: { status, closedAt: new Date(), note } });
    if (r.count) await release(tx, orderId);
    return r.count > 0;
  });
}

// Cancelamento antes do pagamento (cliente ou admin): cancela a cobrança no provedor e devolve o estoque.
export async function cancelUnpaid(order, note) {
  const pay = order.payments?.[0];
  if (pay) {
    if ((await syncPayment(pay.providerPaymentId)) === 'APPROVED') throw new HttpError(409, 'Este pedido acabou de ser pago e não pode mais ser cancelado.');
    await provider().cancelPayment(pay.providerPaymentId);
  }
  if (!await closeUnpaid(order.id, 'CANCELLED', note)) throw new HttpError(409, 'Este pedido não está mais aguardando pagamento.');
}

/* ---------- Estorno (pedido pela barbearia no painel) ---------- */

export const REFUNDABLE_METHODS = ['PIX', 'CREDIT_CARD'];
const METHOD_NAME = { BOLETO: 'boleto', DEBIT_CARD: 'cartão de débito', UNDEFINED: 'forma ainda não identificada' };

// Pede ao provedor o estorno integral e aplica lendo a cobrança de volta (como na confirmação: nada de
// marcar "estornado" sem o provedor dizer). Usado por pedidos e inscrições.
// Devolve REFUNDED (concluído) ou REFUNDING (pedido ao Asaas e ainda em andamento: conclui pelo webhook ou pela rotina).
const refundState = async (providerPaymentId, status) => {
  if (status === 'REFUNDED') return 'REFUNDED';
  const { providerStatus } = await prisma.payment.findUnique({ where: { providerPaymentId }, select: { providerStatus: true } });
  return REFUND_IN_PROGRESS.includes(providerStatus) ? 'REFUNDING' : status;
};
export const REFUNDING_MESSAGE = 'Estorno pedido ao Asaas e ainda em andamento. A situação muda para Estornado e o cliente é avisado assim que o Asaas concluir.';
export async function refundProviderPayment(providerPaymentId, description) {
  const before = await refundState(providerPaymentId, await syncPayment(providerPaymentId));
  if (['REFUNDED', 'REFUNDING'].includes(before)) return before; // já estornado ou já pedido (ex.: pelo painel do Asaas): não pede de novo
  // O Asaas só estorna pela API o que foi pago com Pix ou cartão de crédito (testado no sandbox). Boleto e débito: pelo painel.
  const { billingType } = await prisma.payment.findUnique({ where: { providerPaymentId }, select: { billingType: true } });
  if (!REFUNDABLE_METHODS.includes(billingType)) throw new HttpError(409, `Pago com ${METHOD_NAME[billingType] ?? billingType}: o Asaas só estorna automaticamente Pix e cartão de crédito. Faça a devolução pelo painel do Asaas; quando ele registrar o estorno, o sistema atualiza sozinho.`);
  try { await provider().refundPayment(providerPaymentId, { description }); }
  catch (e) {
    if (e.status === 400) throw new HttpError(409, `O Asaas recusou o estorno: ${e.providerErrors?.[0]?.description ?? e.message}`);
    console.error('[estorno]', e.message);
    throw new HttpError(502, 'O meio de pagamento não respondeu. Confira no Asaas se o estorno foi feito antes de tentar de novo.');
  }
  return refundState(providerPaymentId, await syncPayment(providerPaymentId));
}

const REFUNDABLE_ORDER = ['PAID', 'READY_FOR_PICKUP', 'DELIVERED', 'PAYMENT_REVIEW'];
// restock: as peças voltam ao estoque (ex.: o cliente devolveu ou nem retirou). Sem isso, o estoque fica como está.
export async function refundOrder(order, { restock = false } = {}) {
  const pay = order.payments?.[0];
  if (!REFUNDABLE_ORDER.includes(order.status) || !pay) throw new HttpError(409, 'Só pedidos pagos podem ser estornados.');
  const status = await refundProviderPayment(pay.providerPaymentId, `Estorno do pedido #${order.number} - ${config.SHOP_NAME}`);
  if (status === 'REFUNDING') throw new HttpError(409, `${REFUNDING_MESSAGE}${restock ? ' Depois, devolva as peças ao estoque pelo cadastro do produto.' : ''}`);
  if (status !== 'REFUNDED') throw new HttpError(409, 'O Asaas ainda não confirmou o estorno. Confira no painel do Asaas e use "Conferir no Asaas".');
  if (restock) await prisma.$transaction((tx) => release(tx, order.id)); // devolve uma vez só (stockReserved)
}

// Rotina: pedidos com prazo vencido. Antes de expirar, confere se não foram pagos (webhook perdido).
export async function expireOrders() {
  const due = await prisma.order.findMany({ where: { status: 'PENDING_PAYMENT', expiresAt: { lt: new Date() } }, include: { payments: true }, take: 50 });
  for (const o of due) {
    try {
      const pay = o.payments[0];
      if (pay && (await syncPayment(pay.providerPaymentId)) === 'APPROVED') continue;
      if (pay) await provider().cancelPayment(pay.providerPaymentId);
      await closeUnpaid(o.id, 'EXPIRED', 'Prazo de pagamento encerrado; estoque devolvido.');
    } catch (e) { console.error('[orders] expirar', o.id, e.message); }
  }
}

// Rotina: confere no provedor as cobranças pendentes de pedidos e inscrições (garante a confirmação mesmo sem webhook).
export async function reconcilePending() {
  const pending = await prisma.payment.findMany({
    where: {
      updatedAt: { lt: new Date(Date.now() - 60 * 1000) },
      OR: [
        { status: { in: ['PENDING', 'OVERDUE', 'DECLINED'] }, OR: [{ order: { status: 'PENDING_PAYMENT' } }, { registration: { status: 'PENDING_PAYMENT' } }] },
        { providerStatus: { in: REFUND_IN_PROGRESS } }, // estorno em andamento: conclui mesmo sem webhook
      ],
    },
    take: 50,
  });
  for (const p of pending) await syncPayment(p.providerPaymentId).catch((e) => console.error('[orders] reconciliar', e.message));
}

export function startOrderJobs() {
  const tick = () => expireOrders().then(() => expireRegistrations(syncPayment)).then(reconcilePending).then(retryFailedWebhooks).catch((e) => console.error('[orders]', e.message));
  setInterval(tick, 60 * 1000).unref();
}

/* ---------- Webhook ---------- */

// Processa um evento já gravado. Se falhar (ex.: Asaas fora do ar naquele segundo), guarda o erro e
// retryFailedWebhooks tenta de novo.
async function processWebhook(body) {
  const paymentId = body.payment?.id;
  try {
    // Cobrança que ainda não conhecemos, de uma assinatura VIP (o Asaas gera a de cada mês): busca as cobranças da assinatura.
    if (paymentId && String(body.event).startsWith('PAYMENT_') && (await syncPayment(paymentId)) === null && body.payment.subscription) await refreshByProviderId(body.payment.subscription);
    if (String(body.event).startsWith('SUBSCRIPTION_') && body.subscription?.id) await refreshByProviderId(body.subscription.id);
    await prisma.webhookEvent.update({ where: { id: body.id }, data: { processedAt: new Date(), error: null } });
  } catch (e) {
    await prisma.webhookEvent.update({ where: { id: body.id }, data: { error: String(e.message).slice(0, 300) } }).catch(() => {});
    console.error('[webhook]', body.id, e.message);
  }
}

// Guarda o evento (id único = idempotência) e processa depois de responder 200.
// O reenvio de um evento que falhou ao processar é processado de novo (não conta como repetido).
export async function receiveWebhook(body) {
  try { await prisma.webhookEvent.create({ data: { id: body.id, provider: 'asaas', event: String(body.event), payload: body } }); }
  catch (e) {
    if (e.code !== 'P2002') throw e;
    const prev = await prisma.webhookEvent.findUnique({ where: { id: body.id } });
    if (prev.processedAt || !prev.error) return { duplicate: true };
  }
  return { duplicate: false, processing: processWebhook(body) };
}

// Rotina: eventos dos últimos 3 dias que falharam ao processar (ex.: estorno feito pelo painel do Asaas).
export async function retryFailedWebhooks() {
  const failed = await prisma.webhookEvent.findMany({ where: { processedAt: null, error: { not: null }, receivedAt: { gt: new Date(Date.now() - 3 * 86400000), lt: new Date(Date.now() - 60 * 1000) } }, orderBy: { receivedAt: 'asc' }, take: 50 });
  for (const ev of failed) await processWebhook(ev.payload);
}
