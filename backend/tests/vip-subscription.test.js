import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { periodEnd } from '../src/services/vip.js';
import { createUser, resetDb } from './helpers.js';
import { event, webhook } from './orders-helpers.js';
import { createPlan, mySub, remoteCharges, subscribeAs } from './vip-helpers.js';

const today = () => nowLocal().date;
let admin, client, plan;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
  plan = (await createPlan(admin).expect(201)).body;
});
const settle = async (fn, timeout = 3000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > timeout) return v; await new Promise((r) => setTimeout(r, 25)); } };

describe('VIP: assinatura', () => {
  it('adesão cria a assinatura mensal no provedor e traz a 1ª mensalidade (vence hoje); só uma por cliente', async () => {
    await request(app).post('/api/vip/subscribe').send({ planId: plan.id }).expect(401);
    await subscribeAs(client, plan.id, { cpf: undefined }).expect(400); // CPF exigido pelo provedor
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    expect(sub).toMatchObject({ status: 'pending', planName: 'VIP Imperial', price: 99.9, paidUntil: null });
    expect(sub.payments).toEqual([expect.objectContaining({ status: 'pending', amount: 99.9, dueDate: today(), method: 'PIX' })]);
    expect(sub.payments[0].invoiceUrl).toBeUndefined();
    const call = testPayments().calls.find(([k]) => k === 'createSubscription')[1];
    expect(call).toMatchObject({ value: 99.9, nextDueDate: today(), externalReference: expect.any(String) });
    await subscribeAs(client, plan.id).expect(409);
    // Trava no banco: nem por fora da API nasce uma segunda assinatura em aberto.
    await expect(prisma.subscription.create({ data: { userId: client.user.id, planId: plan.id, planName: 'x', priceCents: 100 } })).rejects.toThrow();
  });

  it('pago (confirmado pela API do provedor via webhook): ativa e cobre um mês a partir do vencimento', async () => {
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const [charge] = await remoteCharges(sub.id);
    await webhook(event(charge.id, 'PAYMENT_RECEIVED', { status: 'RECEIVED' })).expect(200); // provedor ainda diz PENDING
    await new Promise((r) => setTimeout(r, 150));
    expect((await mySub(client)).status).toBe('pending');
    charge.status = 'RECEIVED';
    await webhook(event(charge.id)).expect(200);
    const active = await settle(async () => { const s = await mySub(client); return s.status === 'active' && s; });
    expect(active).toMatchObject({ status: 'active', paidUntil: periodEnd(today()) });
    expect(active.payments[0]).toMatchObject({ status: 'approved' });
    expect(active.usage).toMatchObject({ periodStart: today(), services: expect.arrayContaining([expect.objectContaining({ serviceId: 'cabelo', included: 1, used: 0 })]) });
  });

  it('mensalidade do mês seguinte, gerada pelo provedor e ainda desconhecida, é descoberta pelo webhook', async () => {
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const s = await prisma.subscription.findUnique({ where: { id: sub.id } });
    const next = testPayments().addSubscriptionCharge(s.providerSubscriptionId, addDays(today(), 30));
    await webhook(event(next, 'PAYMENT_CREATED', { subscription: s.providerSubscriptionId })).expect(200);
    const found = await settle(() => prisma.payment.findUnique({ where: { providerPaymentId: next } }));
    expect(found).toMatchObject({ subscriptionId: sub.id, status: 'PENDING' });
  });
});
