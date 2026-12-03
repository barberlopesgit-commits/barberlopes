import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { phoneSchema } from '../lib/phone.js';
import { paymentsConfigured, provider } from '../services/paymentProvider.js';
import { syncPayment } from '../services/orders.js';
import { cancelRegistration, refundRegistration, register, registrationInclude, serializeRegistration } from '../services/eventRegistrations.js';

// /api/events/:id/registrations e /api/event-registrations/... (cliente logado); /api/admin/... (admin).
export const customerRegistrationsRouter = Router();
export const adminRegistrationsRouter = Router();
customerRegistrationsRouter.use(['/events/:id/registrations', '/events/:id/registration-info', '/event-registrations'], requireAuth);
adminRegistrationsRouter.use(['/events/:id/registrations', '/event-registrations'], requireAuth, requireAdmin);

const limiter = (limit) => rateLimit({ windowMs: 60 * 1000, limit, message: { message: 'Muitas tentativas. Aguarde um pouco.' } });
const mine = async (req) => {
  const r = await prisma.eventRegistration.findFirst({ where: { id: req.params.id, userId: req.user.id }, include: registrationInclude }); // só o dono
  if (!r) throw new HttpError(404, 'Inscrição não encontrada.');
  return r;
};

/* ---------- Cliente ---------- */

// O que a tela precisa saber antes de mostrar o resumo: se pede CPF (cobrança) e se o pagamento está ligado.
customerRegistrationsRouter.get('/events/:id/registration-info', async (req, res) => {
  const e = await prisma.event.findUnique({ where: { id: req.params.id }, select: { feeCents: true } });
  if (!e) throw new HttpError(404, 'Evento não encontrado.');
  const paid = (e.feeCents ?? 0) > 0;
  res.json({ paid, paymentsEnabled: !paid || paymentsConfigured(), needsCpf: paid && !req.user.asaasCustomerId, phone: req.user.phone?.replace(/^55/, '') ?? '' });
});

const registerSchema = z.object({
  participantName: z.string().trim().min(3, 'Informe o nome completo.').max(80),
  artistName: z.string().trim().max(40).optional(),
  phone: phoneSchema,
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().regex(/^[\w-]{8,64}$/, 'Chave da tentativa inválida.'),
  cpf: z.string().trim().max(20).optional(),
});
// Cria a inscrição (segurando a vaga) e, se for paga, a cobrança. O valor vem do banco, nunca do navegador.
customerRegistrationsRouter.post('/events/:id/registrations', limiter(10), validate(registerSchema), async (req, res) => {
  const e = await prisma.event.findUnique({ where: { id: req.params.id }, select: { feeCents: true } });
  if ((e?.feeCents ?? 0) > 0 && !paymentsConfigured()) throw new HttpError(503, 'Pagamentos ainda não configurados no servidor.');
  const r = await register(req.user, req.params.id, req.valid.body);
  res.status(201).json(serializeRegistration(r));
});

customerRegistrationsRouter.get('/event-registrations', async (req, res) => {
  const list = await prisma.eventRegistration.findMany({ where: { userId: req.user.id }, include: registrationInclude, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json(list.map((r) => serializeRegistration(r)));
});
customerRegistrationsRouter.get('/event-registrations/:id', async (req, res) => res.json(serializeRegistration(await mine(req))));

// "Já paguei": o servidor consulta o provedor (não aceita "pago" vindo do navegador).
customerRegistrationsRouter.post('/event-registrations/:id/refresh', limiter(12), async (req, res) => {
  const r = await mine(req);
  if (r.payments[0]) await syncPayment(r.payments[0].providerPaymentId);
  res.json(serializeRegistration(await mine(req)));
});

customerRegistrationsRouter.get('/event-registrations/:id/pix', limiter(20), async (req, res) => {
  const r = await mine(req);
  if (r.status !== 'PENDING_PAYMENT' || !r.payments[0]) throw new HttpError(409, 'Esta inscrição não está aguardando pagamento.');
  try {
    const q = await provider().pixQrCode(r.payments[0].providerPaymentId);
    res.json({ image: q.encodedImage, payload: q.payload, expiresAt: q.expirationDate ?? null });
  } catch (e) {
    console.error('[pix]', e.message);
    // Igual à loja: se a cobrança acabou de ser paga ou encerrada, devolve a inscrição atualizada em vez de erro.
    await syncPayment(r.payments[0].providerPaymentId).catch(() => {});
    const now = await mine(req);
    if (now.status !== 'PENDING_PAYMENT') return res.status(409).json({ message: 'Esta inscrição não está mais aguardando pagamento.', registration: serializeRegistration(now) });
    throw new HttpError(502, 'Não foi possível gerar o QR Code agora. Tente de novo em instantes.');
  }
});

customerRegistrationsRouter.post('/event-registrations/:id/cancel', limiter(10), async (req, res) => {
  await cancelRegistration(await mine(req), 'Cancelada pelo participante.', syncPayment);
  res.json(serializeRegistration(await mine(req)));
});

/* ---------- Admin ---------- */

const STATUSES = ['pending_payment', 'confirmed', 'expired', 'cancelled', 'refunded', 'payment_review'];
adminRegistrationsRouter.get('/events/:id/registrations', validate(z.object({ status: z.enum(STATUSES).optional() }), 'query'), async (req, res) => {
  const e = await prisma.event.findUnique({ where: { id: req.params.id }, select: { id: true, title: true, capacity: true, seatsTaken: true, feeCents: true } });
  if (!e) throw new HttpError(404, 'Evento não encontrado.');
  const list = await prisma.eventRegistration.findMany({ where: { eventId: e.id, ...(req.valid.query.status && { status: req.valid.query.status.toUpperCase() }) }, include: registrationInclude, orderBy: { createdAt: 'asc' }, take: 1000 });
  const confirmed = list.filter((r) => r.status === 'CONFIRMED');
  res.json({
    event: { id: e.id, title: e.title, capacity: e.capacity, seatsTaken: e.seatsTaken, fee: (e.feeCents ?? 0) / 100 },
    totals: { confirmed: confirmed.length, pending: list.filter((r) => r.status === 'PENDING_PAYMENT').length, review: list.filter((r) => r.status === 'PAYMENT_REVIEW').length, received: confirmed.reduce((s, r) => s + r.amountCents, 0) / 100 },
    registrations: list.map((r) => serializeRegistration(r, { admin: true })),
  });
});

const adminFind = async (id) => {
  const r = await prisma.eventRegistration.findUnique({ where: { id }, include: registrationInclude });
  if (!r) throw new HttpError(404, 'Inscrição não encontrada.');
  return r;
};
adminRegistrationsRouter.post('/event-registrations/:id/refresh', async (req, res) => {
  const r = await adminFind(req.params.id);
  if (r.payments[0] && r.payments[0].provider !== 'balcao') await syncPayment(r.payments[0].providerPaymentId); // balcão: nada a conferir no Asaas
  res.json(serializeRegistration(await adminFind(r.id), { admin: true }));
});
// Estorno integral pelo Asaas; a vaga é liberada quando o Asaas confirma.
adminRegistrationsRouter.post('/event-registrations/:id/refund', async (req, res) => {
  await refundRegistration(await adminFind(req.params.id));
  res.json(serializeRegistration(await adminFind(req.params.id), { admin: true }));
});
adminRegistrationsRouter.post('/event-registrations/:id/cancel', async (req, res) => {
  await cancelRegistration(await adminFind(req.params.id), 'Cancelada pela barbearia.', syncPayment);
  res.json(serializeRegistration(await adminFind(req.params.id), { admin: true }));
});
