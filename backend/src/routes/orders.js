import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { MAX_QTY_PER_LINE } from '../services/catalog.js';
import { paymentsConfigured, provider } from '../services/paymentProvider.js';
import { notify } from '../services/notify.js';
import { cancelUnpaid, checkout, MIN_CHARGE_CENTS, orderInclude, receiveWebhook, refundOrder, serializeOrder, syncPayment } from '../services/orders.js';
import { waMessage } from '../services/waTemplates.js';

// /api/store/... (cliente logado), /api/admin/orders (admin) e /api/webhooks/asaas (provedor).
export const customerOrdersRouter = Router();
export const adminOrdersRouter = Router();
export const webhookRouter = Router();
customerOrdersRouter.use(['/checkout', '/orders'], requireAuth);
adminOrdersRouter.use(requireAuth, requireAdmin);

const id = z.string().min(1).max(40);
const limiter = (limit, windowMs = 60 * 1000) => rateLimit({ windowMs, limit, message: { message: 'Muitas tentativas. Aguarde um pouco.' } });
const mine = async (req) => {
  const o = await prisma.order.findFirst({ where: { id: req.params.id, userId: req.user.id }, include: orderInclude }); // só o dono
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  return o;
};

/* ---------- Cliente ---------- */

customerOrdersRouter.get('/checkout/info', (req, res) => {
  res.json({ enabled: paymentsConfigured(), needsCpf: !req.user.asaasCustomerId, reservationMinutes: config.STORE_RESERVATION_MINUTES, minTotal: MIN_CHARGE_CENTS / 100 });
});

const checkoutSchema = z.object({
  items: z.array(z.object({ variantId: id, qty: z.number().int().min(1).max(MAX_QTY_PER_LINE) })).min(1).max(30),
  idempotencyKey: z.string().regex(/^[\w-]{8,64}$/, 'Chave da tentativa inválida.'),
  cpf: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(20).optional(),
});
// Cria o pedido (reservando o estoque) e a cobrança no provedor. O preço vem do banco, nunca do navegador.
customerOrdersRouter.post('/checkout', limiter(10), validate(checkoutSchema), async (req, res) => {
  if (!paymentsConfigured()) throw new HttpError(503, 'Pagamentos ainda não configurados no servidor.');
  const order = await checkout(req.user, req.valid.body);
  res.status(201).json(serializeOrder(order));
});

customerOrdersRouter.get('/orders', async (req, res) => {
  const list = await prisma.order.findMany({ where: { userId: req.user.id }, include: orderInclude, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json(list.map((o) => serializeOrder(o)));
});
customerOrdersRouter.get('/orders/:id', async (req, res) => res.json(serializeOrder(await mine(req))));

// "Já paguei": o servidor consulta o provedor (não aceita "pago" vindo do navegador).
customerOrdersRouter.post('/orders/:id/refresh', limiter(12), async (req, res) => {
  const o = await mine(req);
  if (o.payments[0]) await syncPayment(o.payments[0].providerPaymentId);
  res.json(serializeOrder(await mine(req)));
});

customerOrdersRouter.get('/orders/:id/pix', limiter(20), async (req, res) => {
  const o = await mine(req);
  if (o.status !== 'PENDING_PAYMENT' || !o.payments[0]) throw new HttpError(409, 'Este pedido não está aguardando pagamento.');
  try {
    const q = await provider().pixQrCode(o.payments[0].providerPaymentId);
    res.json({ image: q.encodedImage, payload: q.payload, expiresAt: q.expirationDate ?? null });
  } catch (e) {
    console.error('[pix]', e.message);
    // O provedor recusa QR de cobrança já paga ("Esta cobrança não pode mais ser paga"): antes de mostrar erro,
    // confere a cobrança; se o pedido mudou (ex.: acabou de ser pago), devolve o pedido atualizado.
    await syncPayment(o.payments[0].providerPaymentId).catch(() => {});
    const now = await mine(req);
    if (now.status !== 'PENDING_PAYMENT') return res.status(409).json({ message: 'Este pedido não está mais aguardando pagamento.', order: serializeOrder(now) });
    throw new HttpError(502, 'Não foi possível gerar o QR Code agora. Use o pagamento pela página do Asaas.');
  }
});

customerOrdersRouter.post('/orders/:id/cancel', limiter(10), async (req, res) => {
  const o = await mine(req);
  if (o.status !== 'PENDING_PAYMENT') throw new HttpError(409, 'Só pedidos aguardando pagamento podem ser cancelados aqui.');
  await cancelUnpaid(o, 'Cancelado pelo cliente.');
  res.json(serializeOrder(await mine(req)));
});

/* ---------- Admin ---------- */

const STATUSES = ['pending_payment', 'paid', 'ready_for_pickup', 'delivered', 'expired', 'cancelled', 'refunded', 'payment_review'];
adminOrdersRouter.get('/orders', validate(z.object({ status: z.enum(STATUSES).optional() }), 'query'), async (req, res) => {
  const { status } = req.valid.query;
  const list = await prisma.order.findMany({ where: status ? { status: status.toUpperCase() } : {}, include: orderInclude, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json(list.map((o) => serializeOrder(o, { admin: true })));
});

// Andamento da retirada. Pagamento e estorno não são marcados à mão: vêm do provedor.
const NEXT = { PAID: ['READY_FOR_PICKUP', 'DELIVERED'], READY_FOR_PICKUP: ['DELIVERED'], PENDING_PAYMENT: ['CANCELLED'] };
adminOrdersRouter.patch('/orders/:id/status', validate(z.object({ status: z.enum(['ready_for_pickup', 'delivered', 'cancelled']) })), async (req, res) => {
  const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude });
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  const to = req.valid.body.status.toUpperCase();
  if (!NEXT[o.status]?.includes(to)) throw new HttpError(409, 'Mudança de situação não permitida para este pedido.');
  if (to === 'CANCELLED') await cancelUnpaid(o, 'Cancelado pela barbearia.');
  else {
    const r = await prisma.order.updateMany({ where: { id: o.id, status: o.status }, data: { status: to, ...(to === 'DELIVERED' && { closedAt: new Date() }) } });
    if (!r.count) throw new HttpError(409, 'O pedido mudou agora há pouco. Atualize a lista.');
    // Cumpre o "avisaremos quando estiver pronto" da mensagem de pagamento confirmado.
    if (to === 'READY_FOR_PICKUP') {
      notify({ userId: o.userId, phone: o.user?.phone, ...waMessage('aviso_cliente', config.SHOP_NAME, `Seu pedido nº ${o.number} está pronto para retirar${config.SHOP_ADDRESS ? ` em ${config.SHOP_ADDRESS}` : ''}.`) })
        .catch((e) => console.error('[orders] aviso', e.message));
    }
  }
  res.json(serializeOrder(await prisma.order.findUnique({ where: { id: o.id }, include: orderInclude }), { admin: true }));
});

// Estorno integral pelo Asaas. restock: as peças voltam ao estoque.
adminOrdersRouter.post('/orders/:id/refund', validate(z.object({ restock: z.boolean().default(false) })), async (req, res) => {
  const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude });
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  await refundOrder(o, req.valid.body);
  res.json(serializeOrder(await prisma.order.findUnique({ where: { id: o.id }, include: orderInclude }), { admin: true }));
});

adminOrdersRouter.post('/orders/:id/refresh', async (req, res) => {
  const o = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude });
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  if (o.payments[0]) await syncPayment(o.payments[0].providerPaymentId);
  res.json(serializeOrder(await prisma.order.findUnique({ where: { id: o.id }, include: orderInclude }), { admin: true }));
});

/* ---------- Webhook do Asaas ---------- */

const sameToken = (a, b) => typeof a === 'string' && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Autenticado pelo header asaas-access-token (configurado no painel do Asaas). Responde 200 rápido;
// o processamento busca a cobrança na API do Asaas antes de mudar qualquer pedido.
webhookRouter.post('/asaas', limiter(600), async (req, res) => {
  if (!sameToken(req.get('asaas-access-token'), config.ASAAS_WEBHOOK_TOKEN)) throw new HttpError(401, 'Token inválido.');
  const body = req.body ?? {};
  if (typeof body.id !== 'string' || !body.event) throw new HttpError(400, 'Evento inválido.');
  const r = await receiveWebhook(body);
  res.json({ received: true, duplicate: r.duplicate });
});
