import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireBarber } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { signState, verifyState } from '../lib/jwt.js';
import { appointmentInclude as include, serializeAppointment as ser } from '../lib/serialize.js';
import { createBlock } from '../services/scheduling.js';
import { afterCancel } from '../services/events.js';
import * as google from '../services/google.js';

export const barberRouter = Router();

// Retorno do Google: público (o navegador vem do Google sem token), protegido pelo "state" assinado.
barberRouter.get('/google/callback', async (req, res) => {
  const back = (s) => res.redirect(`${config.FRONTEND_URL}/painel?google=${s}`);
  try {
    if (req.query.error) return back('error');
    const { sub } = verifyState(String(req.query.state || ''), 'gcal');
    const barber = await prisma.barber.findUnique({ where: { userId: sub } });
    if (!barber) return back('error');
    await google.saveConnection(barber.id, await google.exchangeCode(String(req.query.code)));
    back('connected');
  } catch (e) { console.error('[gcal-callback]', e.message); back('error'); }
});

barberRouter.use(requireAuth, requireBarber);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');

barberRouter.get('/agenda', validate(z.object({ date }), 'query'), async (req, res) => {
  const d = req.valid.query.date;
  const [appointments, blocks] = await Promise.all([
    prisma.appointment.findMany({ where: { barberId: req.barber.id, date: d, status: { not: 'CANCELLED' } }, include, orderBy: { time: 'asc' } }),
    prisma.block.findMany({ where: { barberId: req.barber.id, date: d }, orderBy: { time: 'asc' } }),
  ]);
  res.json({ appointments: appointments.map(ser), blocks: blocks.map((b) => ({ id: b.id, date: b.date, time: b.time, reason: b.reason })) });
});

barberRouter.patch('/appointments/:id/status', validate(z.object({ status: z.enum(['completed', 'no_show', 'cancelled']) })), async (req, res) => {
  const a = await prisma.appointment.findFirst({ where: { id: req.params.id, barberId: req.barber.id, status: 'CONFIRMED' }, include }); // só os do próprio barbeiro
  if (!a) throw new HttpError(404, 'Agendamento não encontrado ou já finalizado.');
  const status = req.valid.body.status.toUpperCase();
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { status, ...(status === 'CANCELLED' && { activeSlot: null }) }, include });
  if (status === 'CANCELLED') afterCancel(updated, 'barber');
  res.json(ser(updated));
});

const blockSchema = z.object({ date, time: z.string().regex(/^\d{2}:\d{2}$/), reason: z.string().trim().max(80).optional() });
barberRouter.post('/blocks', validate(blockSchema), async (req, res) => {
  const b = await createBlock(req.barber.id, req.valid.body);
  res.status(201).json({ id: b.id, date: b.date, time: b.time, reason: b.reason });
});
barberRouter.delete('/blocks/:id', async (req, res) => {
  const r = await prisma.block.deleteMany({ where: { id: req.params.id, barberId: req.barber.id } });
  if (!r.count) throw new HttpError(404, 'Bloqueio não encontrado.');
  res.status(204).end();
});

barberRouter.get('/notifications', async (req, res) => {
  const list = await prisma.notification.findMany({ where: { barberId: req.barber.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json(list.map((n) => ({ id: n.id, createdAt: n.createdAt, message: n.message, status: n.status.toLowerCase() })));
});

barberRouter.get('/google', (req, res) => res.json({ connected: !!req.barber.googleRefreshTokenEnc, email: req.barber.googleEmail, configured: google.googleConfigured() }));
barberRouter.post('/google/connect', (req, res) => {
  if (!google.googleConfigured()) throw new HttpError(503, 'Google Agenda ainda não configurado no servidor.');
  res.json({ url: google.authUrl(signState({ sub: req.user.id }, 'gcal')) });
});
barberRouter.delete('/google', async (req, res) => { await google.disconnect(req.barber); res.status(204).end(); });
