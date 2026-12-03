import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { config } from '../config.js';
import { nowLocal, TIME_RE } from '../lib/time.js';
import { appointmentInclude as include, serializeAppointment as ser, serviceNames } from '../lib/serialize.js';
import { availability, barbersAt, createAppointment, createFamilyAppointments, familyAvailability, familyBarbersAt, MAX_KIDS, MAX_SERVICES, nextAvailable } from '../services/scheduling.js';
import { afterCancel, afterCreate } from '../services/events.js';
import { previewCoupon } from '../services/coupons.js';
import { resolveServices } from '../services/scheduling.js';

export const appointmentsRouter = Router();
// Equipe (recepção): pode ver a agenda de barbeiro fora do agendamento online, escolhendo ele pelo nome.
const isStaff = (req) => ['ADMIN', 'BARBER'].includes(req.user?.role);
// Montado na raiz de /api: o login é exigido só nos caminhos deste roteador (o resto segue para o 404).
appointmentsRouter.use(['/appointments', '/history'], requireAuth);

// Minutos até o início do atendimento (funciona virando o dia: hoje 23:00 -> amanhã 00:30 = 90 min).
const dayNumber = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
export const minutesUntil = (a, now = nowLocal()) => (dayNumber(a.date) - dayNumber(now.date)) * 1440 + a.startMin - now.min;
const clientCanCancel = (a, now) => a.status === 'CONFIRMED' && minutesUntil(a, now) >= config.CLIENT_CANCEL_MIN_MINUTES;
// Lista do cliente: diz se ainda dá para cancelar pelo site (a regra vale no servidor; isso só orienta a tela).
const serClient = (now) => (a) => ({ ...ser(a), canCancel: clientCanCancel(a, now) });

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const barberId = z.string().min(1).max(40).default('any');
const serviceId = z.string().min(1).max(40);
// Na URL: ?serviceIds=cabelo,barba
const serviceIdsQuery = z.string().max(300).optional()
  .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(serviceId).max(MAX_SERVICES + MAX_KIDS).optional());

appointmentsRouter.get('/appointments', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id }, include, orderBy: [{ date: 'asc' }, { startMin: 'asc' }] });
  res.json(list.map(serClient(nowLocal())));
});

appointmentsRouter.get('/appointments/availability', validate(z.object({ date, barberId, serviceIds: serviceIdsQuery }), 'query'), async (req, res) => {
  const q = req.valid.query;
  res.json(await availability(q.date, q.barberId, q.serviceIds, { staff: isStaff(req) }));
});

appointmentsRouter.get('/appointments/next-available', validate(z.object({ barberId, serviceIds: serviceIdsQuery }), 'query'), async (req, res) => {
  res.json(await nextAvailable(req.valid.query.barberId, req.valid.query.serviceIds, { staff: isStaff(req) }));
});

// Depois de escolher o horário: quais barbeiros estão livres para começar nele.
appointmentsRouter.get('/appointments/barbers-at', validate(z.object({ date, time: z.string().regex(TIME_RE, 'Horário inválido'), serviceIds: serviceIdsQuery }), 'query'), async (req, res) => {
  const q = req.valid.query;
  res.json(await barbersAt(q.date, q.time, q.serviceIds));
});

// Família: serviços do adulto (opcional) + quantas crianças no serviço infantil, ao mesmo tempo com barbeiros diferentes.
const familyQuery = { serviceIds: serviceIdsQuery, kidsServiceId: serviceId, kids: z.coerce.number().int().min(1, 'Informe quantas crianças.').max(MAX_KIDS, `No máximo ${MAX_KIDS} crianças.`) };
appointmentsRouter.get('/appointments/family/availability', validate(z.object({ date, ...familyQuery }), 'query'), async (req, res) => {
  const q = req.valid.query;
  res.json(await familyAvailability(q.date, q.serviceIds, q.kidsServiceId, q.kids));
});
appointmentsRouter.get('/appointments/family/barbers-at', validate(z.object({ date, time: z.string().regex(TIME_RE, 'Horário inválido'), ...familyQuery }), 'query'), async (req, res) => {
  const q = req.valid.query;
  res.json(await familyBarbersAt(q.date, q.time, q.serviceIds, q.kidsServiceId, q.kids));
});

// serviceIds (vários serviços) ou serviceId (formato antigo, um serviço só).
const createSchema = z.object({
  serviceIds: z.array(serviceId).min(1, 'Escolha pelo menos um serviço.').max(MAX_SERVICES + MAX_KIDS, 'Serviços demais neste agendamento.').optional(),
  serviceId: serviceId.optional(),
  barberId, date, time: z.string().regex(TIME_RE, 'Horário inválido'),
  couponCode: z.string().trim().max(30).optional(),
}).refine((b) => b.serviceIds || b.serviceId, { message: 'Escolha pelo menos um serviço.', path: ['serviceIds'] })
  .transform(({ serviceId: one, serviceIds, ...rest }) => ({ ...rest, serviceIds: serviceIds ?? [one] }));
const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitos agendamentos seguidos. Tente mais tarde.' } });

// Prévia do cupom antes de confirmar: valor com desconto ou o motivo de não valer (limite contra tentativa de códigos).
const couponLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, message: { message: 'Muitas tentativas de cupom. Aguarde alguns minutos.' } });
const couponSchema = z.object({
  code: z.string().trim().min(1, 'Digite o cupom.').max(30),
  serviceIds: z.array(serviceId).min(1, 'Escolha pelo menos um serviço.').max(MAX_SERVICES + MAX_KIDS, 'Serviços demais neste agendamento.'),
});
appointmentsRouter.post('/appointments/coupon', couponLimiter, validate(couponSchema), async (req, res) => {
  res.json(await previewCoupon(req.valid.body.code, await resolveServices(req.valid.body.serviceIds), req.user));
});

// Nome e telefone vêm sempre da conta logada; preço e duração, do banco. Nada disso é aceito do corpo da requisição.
appointmentsRouter.post('/appointments', createLimiter, validate(createSchema), async (req, res) => {
  const appt = await createAppointment(req.user.id, req.valid.body, include);
  afterCreate(appt);
  res.status(201).json(ser(appt));
});

// Família no mesmo horário: cria o atendimento das crianças e o do adulto juntos (ou nenhum).
appointmentsRouter.post('/appointments/family', createLimiter, validate(z.object({
  serviceIds: z.array(serviceId).max(MAX_SERVICES).default([]), kidsServiceId: serviceId, kids: z.number().int().min(1).max(MAX_KIDS),
  barberId, kidsBarberId: barberId, date, time: z.string().regex(TIME_RE, 'Horário inválido'),
})), async (req, res) => {
  const list = await createFamilyAppointments(req.user.id, req.valid.body, include);
  list.forEach(afterCreate);
  res.status(201).json({ appointments: list.map(ser) });
});

appointmentsRouter.patch('/appointments/:id/cancel', async (req, res) => {
  const a = await prisma.appointment.findFirst({ where: { id: req.params.id, userId: req.user.id }, include }); // só o dono
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  const now = nowLocal();
  if (a.status !== 'CONFIRMED') throw new HttpError(409, 'Este agendamento não pode mais ser cancelado.');
  if (minutesUntil(a, now) <= 0) throw new HttpError(409, 'Esse horário já passou.');
  if (!clientCanCancel(a, now)) {
    const h = config.CLIENT_CANCEL_MIN_MINUTES / 60;
    throw new HttpError(409, `O cancelamento pelo site vai até ${Number.isInteger(h) ? `${h} hora${h === 1 ? '' : 's'}` : `${config.CLIENT_CANCEL_MIN_MINUTES} minutos`} antes do horário. Para desmarcar agora, fale com a barbearia.`);
  }
  // Cancelado sai da trava de sobreposição e libera o horário.
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED' }, include });
  afterCancel(updated, 'client');
  res.json(serClient(now)(updated));
});

appointmentsRouter.get('/history', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id, status: 'COMPLETED' }, include, orderBy: [{ date: 'desc' }, { startMin: 'desc' }], take: 50 });
  res.json(list.map((a) => ({ id: a.id, date: a.date, service: serviceNames(a), barber: a.barber.name, price: a.priceCents / 100, notes: '', image: null })));
});
