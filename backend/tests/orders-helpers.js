import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser } from './helpers.js';

export const CPF = '529.982.247-25'; // CPF válido de exemplo (dígitos verificadores corretos)
export const TOKEN = process.env.ASAAS_WEBHOOK_TOKEN;
let n = 0;
export const key = () => `tentativa-${Date.now()}-${++n}`;

export async function makeProduct({ stock = 2, price = 50 } = {}) {
  const admin = await createUser({ role: 'ADMIN' });
  const { body } = await request(app).post('/api/admin/products').set(admin.auth)
    .send({ name: 'Boné Imperial', category: 'Bonés', price, status: 'active', variants: [{ size: 'Único', color: 'Preto', stock }] }).expect(201);
  return { admin, product: body, variantId: body.variants[0].id };
}
export const stockOf = async (variantId) => (await prisma.productVariant.findUnique({ where: { id: variantId } })).stock;
export const checkoutAs = (u, body) => request(app).post('/api/store/checkout').set(u.auth).send({ idempotencyKey: key(), cpf: CPF, ...body });
export const providerPayment = async (orderId) => {
  const p = await prisma.payment.findFirst({ where: { orderId } });
  return testPayments().payments.get(p.providerPaymentId);
};
export const webhook = (body, token = TOKEN) => request(app).post('/api/webhooks/asaas').set('asaas-access-token', token).send(body);
let ev = 0;
export const event = (paymentId, type = 'PAYMENT_RECEIVED', payment = {}) => ({ id: `evt_${Date.now()}_${++ev}`, event: type, payment: { id: paymentId, ...payment } });
export async function waitStatus(orderId, status, timeout = 3000) {
  const start = Date.now();
  for (;;) {
    const o = await prisma.order.findUnique({ where: { id: orderId } });
    if (o.status === status || Date.now() - start > timeout) return o.status;
    await new Promise((r) => setTimeout(r, 25));
  }
}
