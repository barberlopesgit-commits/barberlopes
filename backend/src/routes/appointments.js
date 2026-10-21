import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal, TIME_RE } from '../lib/time.js';
import { appointmentInclude as include, serializeAppointment as ser, serviceNames } from '../lib/serialize.js';
import { availability, createAppointment, MAX_SERVICES, nextAvailable } from '../services/scheduling.js';
import { afterCancel, afterCreate } from '../services/events.js';

export const appointmentsRouter = Router();
// Montado na raiz de /api: o login é exigido só nos caminhos deste roteador (o resto segue para o 404).
appointmentsRouter.use(['/appointments', '/history'], requireAuth);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const barberId = z.string().min(1).max(40).default('any');
const serviceId = z.string().min(1).max(40);
// Na URL: ?serviceIds=cabelo,barba
const serviceIdsQuery = z.string().max(300).optional()
  .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(serviceId).max(MAX_SERVICES).optional());

appointmentsRouter.get('/appointments', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id }, include, orderBy: [{ date: 'asc' }, { startMin: 'asc' }] });
  res.json(list.map(ser));
});

appointmentsRouter.get('/appointments/availability', validate(z.object({ date, barberId, serviceIds: serviceIdsQuery }), 'query'), async (req, res) => {
  const q = req.valid.query;
  res.json(await availability(q.date, q.barberId, q.serviceIds));
});

appointmentsRouter.get('/appointments/next-available', validate(z.object({ barberId, serviceIds: serviceIdsQuery }), 'query'), async (req, res) => {
  res.json(await nextAvailable(req.valid.query.barberId, req.valid.query.serviceIds));
});

// serviceIds (vários serviços) ou serviceId (formato antigo, um serviço só).
const createSchema = z.object({
  serviceIds: z.array(serviceId).min(1, 'Escolha pelo menos um serviço.').max(MAX_SERVICES, `Escolha no máximo ${MAX_SERVICES} serviços.`).optional(),
  serviceId: serviceId.optional(),
  barberId, date, time: z.string().regex(TIME_RE, 'Horário inválido'),
}).refine((b) => b.serviceIds || b.serviceId, { message: 'Escolha pelo menos um serviço.', path: ['serviceIds'] })
  .transform(({ serviceId: one, serviceIds, ...rest }) => ({ ...rest, serviceIds: serviceIds ?? [one] }));
const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitos agendamentos seguidos. Tente mais tarde.' } });

// Nome e telefone vêm sempre da conta logada; preço e duração, do banco. Nada disso é aceito do corpo da requisição.
appointmentsRouter.post('/appointments', createLimiter, validate(createSchema), async (req, res) => {
  const appt = await createAppointment(req.user.id, req.valid.body, include);
  afterCreate(appt);
  res.status(201).json(ser(appt));
});

appointmentsRouter.patch('/appointments/:id/cancel', async (req, res) => {
  const a = await prisma.appointment.findFirst({ where: { id: req.params.id, userId: req.user.id }, include }); // só o dono
  if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
  const now = nowLocal();
  if (a.status !== 'CONFIRMED') throw new HttpError(409, 'Este agendamento não pode mais ser cancelado.');
  if (a.date < now.date || (a.date === now.date && a.startMin <= now.min)) throw new HttpError(409, 'Esse horário já passou.');
  // Cancelado sai da trava de sobreposição e libera o horário.
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED' }, include });
  afterCancel(updated, 'client');
  res.json(ser(updated));
});

appointmentsRouter.get('/history', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id, status: 'COMPLETED' }, include, orderBy: [{ date: 'desc' }, { startMin: 'desc' }], take: 50 });
  res.json(list.map((a) => ({ id: a.id, date: a.date, service: serviceNames(a), barber: a.barber.name, price: a.priceCents / 100, notes: '', image: null })));
});
