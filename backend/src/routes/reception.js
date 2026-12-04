import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal, TIME_RE } from '../lib/time.js';
import { nationalPhone, phoneSchema } from '../lib/phone.js';
import { appointmentInclude as include, serializeAppointment as ser } from '../lib/serialize.js';
import { createAppointment, MAX_KIDS, MAX_SERVICES } from '../services/scheduling.js';
import { afterCreate } from '../services/events.js';
import { emailTypo, emailTypoMessage } from '../lib/emailTypo.js';
import { findClient, sendContactCode, verifyContactCode } from '../services/reception.js';
import { previewCoupon } from '../services/coupons.js';
import { resolveServices } from '../services/scheduling.js';
import { coverageDetail } from '../services/vip.js';

// Recepção: quem está no balcão (administrador ou barbeiro) busca ou cadastra o cliente, confirma o contato e agenda por ele.
export const receptionRouter = Router();
receptionRouter.use(requireAuth, (req, res, next) => {
  if (req.user.role !== 'ADMIN' && req.user.role !== 'BARBER') throw new HttpError(403, 'Acesso restrito à equipe da barbearia.');
  next();
});

const limiter = (limit, windowMin = 60) => rateLimit({
  windowMs: windowMin * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user.id, message: { message: 'Muitas ações seguidas. Aguarde alguns minutos.' },
});
const name = z.string().trim().min(2, 'Nome muito curto').max(80);
const email = z.string().trim().toLowerCase().email('E-mail inválido').max(120)
  .superRefine((v, ctx) => { const s = emailTypo(v); if (s) ctx.addIssue({ code: 'custom', message: emailTypoMessage(s) }); });
const phone = phoneSchema;

async function serializeClients(users) {
  const today = nowLocal().date;
  const social = new Set((await prisma.socialAccount.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { userId: true } })).map((x) => x.userId));
  const next = await prisma.appointment.findMany({
    where: { userId: { in: users.map((u) => u.id) }, status: 'CONFIRMED', date: { gte: today } },
    orderBy: [{ date: 'asc' }, { startMin: 'asc' }], select: { userId: true, date: true, time: true, barber: { select: { name: true } } },
  });
  return users.map((u) => {
    const n = next.find((a) => a.userId === u.id);
    return {
      id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone),
      verified: !!u.contactVerifiedAt, // contato confirmado por código na recepção
      hasLogin: !!u.passwordHash, // já criou senha (ou entra só com Google / ainda não acessou o site)
      // Cliente novo: cadastrado na recepção e ainda sem acesso próprio (sem senha nem Google). Só para ele
      // a recepção oferece confirmar o contato por código; quem já tem conta criou e usa o próprio contato.
      newAtCounter: !!u.registeredById && !u.passwordHash && !social.has(u.id),
      nextAppointment: n ? { date: n.date, time: n.time, barberName: n.barber.name } : null,
    };
  });
}

// Busca por nome, e-mail ou WhatsApp (só clientes ativos).
receptionRouter.get('/clients', validate(z.object({ q: z.string().trim().min(2, 'Digite pelo menos 2 letras.').max(60) }), 'query'), async (req, res) => {
  const { q } = req.valid.query;
  const digits = q.replace(/\D/g, '');
  const users = await prisma.user.findMany({
    where: { role: 'CLIENT', deletedAt: null, OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] },
    orderBy: { name: 'asc' }, take: 10,
  });
  res.json(await serializeClients(users));
});

// Cadastro no balcão: sem senha. Depois o cliente entra pelo "Esqueci minha senha" ou com o Google, usando o mesmo e-mail.
receptionRouter.post('/clients', limiter(60), validate(z.object({ name, email, phone })), async (req, res) => {
  const { name: n, email: e, phone: p } = req.valid.body;
  const existing = await prisma.user.findUnique({ where: { email: e } });
  if (existing) {
    const usable = existing.role === 'CLIENT' && !existing.deletedAt;
    throw new HttpError(409, usable ? 'Já existe um cliente com este e-mail. Selecione o cadastro dele.' : 'Este e-mail já está em uso por outra conta.', usable ? { existingId: existing.id } : undefined);
  }
  const user = await prisma.user.create({ data: { name: n, email: e, phone: p, registeredById: req.user.id, returnMessages: false } });
  res.status(201).json((await serializeClients([user]))[0]);
});

// Corrigir nome, WhatsApp e e-mail. O e-mail só muda em cliente cadastrado no balcão que ainda não tem acesso próprio
// (sem senha nem Google): para quem já entra no site, o e-mail é o login e só ele muda. Trocar o contato exige nova confirmação.
receptionRouter.put('/clients/:id', limiter(120), validate(z.object({ name, phone, email: email.optional() })), async (req, res) => {
  const u = await findClient(req.params.id);
  const { name: n, phone: p } = req.valid.body;
  const e = req.valid.body.email ?? u.email;
  if (e !== u.email) {
    const own = !!u.passwordHash || (await prisma.socialAccount.count({ where: { userId: u.id } })) > 0;
    if (own) throw new HttpError(409, 'Este cliente já entra no site com este e-mail: só ele pode trocar, pelo perfil.');
    const other = await prisma.user.findUnique({ where: { email: e } });
    if (other) {
      const usable = other.role === 'CLIENT' && !other.deletedAt;
      throw new HttpError(409, usable ? `Este e-mail já é do cadastro de ${other.name}. Use aquele cadastro.` : 'Este e-mail já está em uso por outra conta.', usable ? { existingId: other.id } : undefined);
    }
  }
  const changed = p !== u.phone || e !== u.email;
  const user = await prisma.user.update({ where: { id: u.id }, data: { name: n, phone: p, email: e, ...(changed && { contactVerifiedAt: null, contactCodeHash: null }) } });
  res.json((await serializeClients([user]))[0]);
});

receptionRouter.post('/clients/:id/code', limiter(30), async (req, res) => {
  res.json(await sendContactCode(req.params.id));
});

receptionRouter.post('/clients/:id/verify', limiter(60), validate(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'O código tem 6 números.') })), async (req, res) => {
  res.json((await serializeClients([await verifyContactCode(req.params.id, req.valid.body.code)]))[0]);
});

// Agendar pelo cliente: mesmas regras do site (horários, conflitos, limite de agendamentos e desconto de retorno dele).
const bookSchema = z.object({
  userId: z.string().min(1).max(40),
  serviceIds: z.array(z.string().min(1).max(40)).min(1, 'Escolha pelo menos um serviço.').max(MAX_SERVICES + MAX_KIDS, 'Serviços demais neste agendamento.'),
  barberId: z.string().min(1).max(40).default('any'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida'),
  time: z.string().regex(TIME_RE, 'Horário inválido'),
  couponCode: z.string().trim().max(30).optional(),
});
// Prévia do cupom para o cliente escolhido (considera o desconto de retorno dele).
const couponSchema = z.object({ userId: z.string().min(1).max(40), code: z.string().trim().min(1, 'Digite o cupom.').max(30), serviceIds: bookSchema.shape.serviceIds });
receptionRouter.post('/coupon', limiter(120), validate(couponSchema), async (req, res) => {
  const { userId, code, serviceIds } = req.valid.body;
  res.json(await previewCoupon(code, await resolveServices(serviceIds), await findClient(userId), { byStaff: true }));
});

// Prévia do VIP antes de confirmar: o que o plano do cliente cobre nesses serviços na data escolhida.
// Só mostra: o desconto do plano entra no caixa, ao concluir (com a quantidade do mês naquele dia).
const vipPreviewSchema = z.object({ userId: bookSchema.shape.userId, serviceIds: bookSchema.shape.serviceIds, date: bookSchema.shape.date });
receptionRouter.post('/vip-preview', limiter(600), validate(vipPreviewSchema), async (req, res) => {
  const { userId, serviceIds, date } = req.valid.body;
  await findClient(userId);
  const { list } = await resolveServices(serviceIds);
  const { covered, vip } = await coverageDetail({ id: 'preview', userId, date, services: list.map((s) => ({ serviceId: s.id, priceCents: s.priceCents })) });
  res.json({ covered: covered / 100, vip });
});

receptionRouter.post('/appointments', limiter(200), validate(bookSchema), async (req, res) => {
  const { userId, ...body } = req.valid.body;
  await findClient(userId);
  const appt = await createAppointment(userId, body, include, { createdById: req.user.id });
  afterCreate(appt);
  res.status(201).json(ser(appt));
});
