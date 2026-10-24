import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { toMin } from '../src/lib/time.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

// Cenário da agenda inteligente: cabelo 40 + barba 30 = 70 min e um serviço de 60 min.
// Os compromissos de cenário entram direto no banco (o limite de 20 reservas por hora vale por arquivo de teste).
export const ctx = {};
export async function resetAgenda() {
  await resetDb();
  await prisma.service.update({ where: { id: 'cabelo' }, data: { duration: 40 } });
  await prisma.service.create({ data: { id: 'pigmentacao', name: 'Pigmentação', priceCents: 6000, duration: 60 } });
  ctx.client = await createUser();
  ctx.date = nextOpenDate();
}

export const seed = async (time, minutes, { barberId = 'rafael', status = 'CONFIRMED' } = {}) => {
  const { user } = await createUser();
  const s = toMin(time);
  return prisma.appointment.create({ data: { userId: user.id, barberId, date: ctx.date, time, startMin: s, endMin: s + minutes, status, priceCents: 0, duration: minutes } });
};
// Agenda do exemplo: A 10:00–11:10, B 14:00–14:30, C 15:00–16:00 (barbeiro Rafael).
export const exampleDay = () => Promise.all([seed('10:00', 70), seed('14:00', 30), seed('15:00', 60)]);

export const slots = (serviceIds, query = {}) => request(app).get('/api/appointments/availability').set(ctx.client.auth)
  .query({ date: ctx.date, barberId: 'rafael', serviceIds, ...query }).expect(200).then((r) => r.body);
export const times = (...args) => slots(...args).then((list) => list.map((s) => s.time));
export const book = (time, serviceIds, extra = {}, u = ctx.client) => request(app).post('/api/appointments').set(u.auth)
  .send({ barberId: 'rafael', date: ctx.date, time, serviceIds, ...extra });
