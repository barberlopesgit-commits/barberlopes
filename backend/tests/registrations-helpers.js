import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { createUser } from './helpers.js';
import { CPF, key } from './orders-helpers.js';

export async function makeEvent(admin, { fee = 0, capacity = null, registrationOpen = true, status = 'published', date = addDays(nowLocal().date, 10) } = {}) {
  const { body } = await request(app).post('/api/admin/events').set(admin.auth)
    .send({ title: 'Batalha de Rima', date, startTime: '19:00', location: 'Barbearia', status, registrationOpen, fee, capacity }).expect(201);
  return body;
}
export const registerAs = (u, eventId, body = {}) => request(app).post(`/api/events/${eventId}/registrations`).set(u.auth)
  .send({ participantName: 'Fulano de Tal', phone: '11988887777', idempotencyKey: key(), cpf: CPF, ...body });
export const seatsOf = async (eventId) => (await prisma.event.findUnique({ where: { id: eventId } })).seatsTaken;
export const providerPaymentOf = async (registrationId) => {
  const p = await prisma.payment.findFirst({ where: { registrationId } });
  return testPayments().payments.get(p.providerPaymentId);
};
export const newAdmin = () => createUser({ role: 'ADMIN' });
