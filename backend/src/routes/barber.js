import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireBarber } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { signState, verifyState } from '../lib/jwt.js';
import { appointmentInclude as include, serializeAppointment as ser, serializeBlock } from '../lib/serialize.js';
import { fromMin, nowLocal, TIME_RE } from '../lib/time.js';
import { getDay } from '../services/hours.js';
import { coverageOn, recordUsage } from '../services/vip.js';
import { onAppointmentCompleted } from '../services/finance.js';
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
  const [appointments, blocks, day] = await Promise.all([
    prisma.appointment.findMany({ where: { barberId: req.barber.id, date: d, status: { not: 'CANCELLED' } }, include, orderBy: { startMin: 'asc' } }),
    prisma.block.findMany({ where: { barberId: req.barber.id, date: d }, orderBy: { startMin: 'asc' } }),
    getDay(d),
  ]);
  const hours = day.open
    ? { open: true, openTime: fromMin(day.openMin), closeTime: fromMin(day.closeMin), breakStart: day.breakStartMin != null ? fromMin(day.breakStartMin) : null, breakEnd: day.breakEndMin != null ? fromMin(day.breakEndMin) : null, reason: day.reason ?? null }
    : { open: false, reason: day.reason };
  // Cliente com plano VIP em dia nesse dia: o barbeiro vê quais serviços o plano cobre.
  const vip = await Promise.all(appointments.map(async (a) => {
    const cov = await coverageOn(a.userId, d);
    if (!cov) return null;
    const ids = new Set(cov.subscription.plan.services.map((s) => s.serviceId));
    return { plan: cov.subscription.planName, coveredServices: a.services.filter((s) => ids.has(s.serviceId)).map((s) => s.name) };
  }));
  res.json({ appointments: appointments.map((a, i) => ({ ...ser(a), vip: vip[i] })), blocks: blocks.map(serializeBlock), hours });
});

barberRouter.patch('/appointments/:id/status', validate(z.object({ status: z.enum(['completed', 'no_show', 'cancelled']) })), async (req, res) => {
  const a = await prisma.appointment.findFirst({ where: { id: req.params.id, barberId: req.barber.id, status: 'CONFIRMED' }, include }); // só os do próprio barbeiro
  if (!a) throw new HttpError(404, 'Agendamento não encontrado ou já finalizado.');
  const status = req.valid.body.status.toUpperCase();
  // Concluir antes do horário no mesmo dia pode (terminou mais cedo); em dia futuro não (geraria receita e comissão antes da hora).
  if (status !== 'CANCELLED' && a.date > nowLocal().date) throw new HttpError(409, 'Só dá para concluir ou marcar falta a partir do dia do atendimento.');
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { status }, include });
  if (status === 'CANCELLED') afterCancel(updated, 'barber');
  // Concluído: registra o uso dos serviços cobertos pelo plano VIP (respeita a quantidade do mês; não conta duas vezes).
  const usages = status === 'COMPLETED' ? await recordUsage(updated.id) : [];
  if (status === 'COMPLETED') await onAppointmentCompleted(updated.id); // receita a receber + comissões
  const covered = usages.reduce((s, u) => s + u.coveredCents, 0);
  res.json({ ...ser(updated), vipCovered: covered / 100, toCharge: (updated.priceCents - covered) / 100 });
});

const time = z.string().regex(TIME_RE, 'Horário inválido');
const blockSchema = z.object({ date, start: time, end: time, reason: z.string().trim().max(80).optional() });
barberRouter.post('/blocks', validate(blockSchema), async (req, res) => {
  const b = await createBlock(req.barber.id, req.valid.body);
  res.status(201).json(serializeBlock(b));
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
