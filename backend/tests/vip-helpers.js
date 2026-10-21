import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { CPF } from './orders-helpers.js';

export const createPlan = (admin, body = {}) => request(app).post('/api/admin/vip/plans').set(admin.auth).send({
  name: 'VIP Imperial', price: 99.9, status: 'active', benefits: ['1 corte por mês', 'Barba ilimitada'],
  services: [{ serviceId: 'cabelo', quantityPerCycle: 1 }, { serviceId: 'sobrancelha', quantityPerCycle: null }], ...body,
});
export const subscribeAs = (u, planId, body = {}) => request(app).post('/api/vip/subscribe').set(u.auth).send({ planId, cpf: CPF, ...body });
export const mySub = async (u) => (await request(app).get('/api/vip/me').set(u.auth)).body.subscription;
// Cobranças da assinatura no provedor falso (o "Asaas" dos testes).
export const remoteCharges = async (subId) => {
  const s = await prisma.subscription.findUnique({ where: { id: subId } });
  return [...testPayments().payments.values()].filter((p) => p.subscription === s.providerSubscriptionId);
};
