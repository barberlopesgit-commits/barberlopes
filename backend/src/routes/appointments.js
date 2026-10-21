import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';
import { appointmentInclude as include, serializeAppointment as ser } from '../lib/serialize.js';
import { availability, createAppointment, nextAvailable } from '../services/scheduling.js';
import { afterCancel, afterCreate } from '../services/events.js';

export const appointmentsRouter = Router();
// Montado na raiz de /api: o login é exigido só nos caminhos deste roteador (o resto segue para o 404).
appointmentsRouter.use(['/appointments', '/history'], requireAuth);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const barberId = z.string().min(1).max(40).default('any');

appointmentsRouter.get('/appointments', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id }, include, orderBy: [{ date: 'asc' }, { time: 'asc' }] });
  res.json(list.map(ser));
});

appointmentsRouter.get('/appointments/availability', validate(z.object({ date, barberId }), 'query'), async (req, res) => {
  res.json(await availability(req.valid.query.date, req.valid.query.barberId));
});

appointmentsRouter.get('/appointments/next-available', validate(z.object({ barberId }), 'query'), async (req, res) => {
  res.json(await nextAvailable(req.valid.query.barberId));
});

const createSchema = z.object({ serviceId: z.string().min(1).max(40), barberId, date, time: z.string().regex(/^\d{2}:\d{2}$/) });
const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitos agendamentos seguidos. Tente mais tarde.' } });

// Nome e telefone vêm sempre da conta logada, nunca do corpo da requisição.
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
  if (a.date < now.date || (a.date === now.date && a.time <= now.time)) throw new HttpError(409, 'Esse horário já passou.');
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { status: 'CANCELLED', activeSlot: null }, include }); // libera o horário
  afterCancel(updated, 'client');
  res.json(ser(updated));
});

appointmentsRouter.get('/history', async (req, res) => {
  const list = await prisma.appointment.findMany({ where: { userId: req.user.id, status: 'COMPLETED' }, include, orderBy: [{ date: 'desc' }, { time: 'desc' }], take: 50 });
  res.json(list.map((a) => ({ id: a.id, date: a.date, service: a.service.name, barber: a.barber.name, price: a.priceCents / 100, notes: '', image: null })));
});
