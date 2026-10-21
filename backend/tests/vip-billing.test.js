import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { periodEnd, vipTick } from '../src/services/vip.js';
import { createUser, resetDb } from './helpers.js';

import { createPlan, mySub, remoteCharges, subscribeAs } from './vip-helpers.js';

const today = () => nowLocal().date;
let admin, client, plan;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
  plan = (await createPlan(admin).expect(201)).body;
});


// Arquivo próprio: o limite de adesões por minuto vale por arquivo de teste.
describe('VIP: cobrança, inadimplência e cancelamento', () => {
  it('inadimplência: período pago terminou e a mensalidade nova venceu sem pagamento', async () => {
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const [first] = await remoteCharges(sub.id);
    first.status = 'RECEIVED'; first.dueDate = addDays(today(), -40); // pago há 40 dias: cobriu até ~10 dias atrás
    const s = await prisma.subscription.findUnique({ where: { id: sub.id } });
    const second = testPayments().payments.get(testPayments().addSubscriptionCharge(s.providerSubscriptionId, addDays(today(), -9)));
    second.status = 'OVERDUE';
    await vipTick(); // rotina (sem webhook)
    const me = await mySub(client);
    expect(me.status).toBe('overdue');
    expect(me.paidUntil < today()).toBe(true);
    expect(me.usage).toBeNull(); // sem benefícios hoje
    second.status = 'RECEIVED';
    const { body } = await request(app).post('/api/vip/me/refresh').set(client.auth).expect(200); // "já paguei"
    expect(body.status).toBe('active');
  });

  it('cancelar: encerra no provedor (que remove as mensalidades em aberto) e os benefícios valem até o fim do período pago', async () => {
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const [first] = await remoteCharges(sub.id);
    first.status = 'RECEIVED';
    await request(app).post('/api/vip/me/refresh').set(client.auth).expect(200);
    const s = await prisma.subscription.findUnique({ where: { id: sub.id } });
    testPayments().addSubscriptionCharge(s.providerSubscriptionId, addDays(today(), 30));
    const { body } = await request(app).post('/api/vip/me/cancel').set(client.auth).expect(200);
    expect(body).toMatchObject({ status: 'cancelled', paidUntil: periodEnd(today()) });
    expect(testPayments().calls.some(([k]) => k === 'cancelSubscription')).toBe(true);
    expect(body.payments.map((p) => p.status).sort()).toEqual(['approved', 'cancelled']);
    expect(body.usage).not.toBeNull(); // ainda dentro do período pago
    await request(app).post('/api/vip/me/cancel').set(client.auth).expect(409);
    await vipTick();
    expect((await mySub(client)).status).toBe('cancelled'); // a rotina não "ressuscita"
    await subscribeAs(client, plan.id).expect(201); // pode assinar de novo depois de cancelar
  });

  it('Pix da mensalidade em aberto; já paga devolve a assinatura atualizada', async () => {
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const { body: pix } = await request(app).get('/api/vip/me/pix').set(client.auth).expect(200);
    expect(pix).toMatchObject({ amount: 99.9, payload: expect.stringMatching(/^000201/) });
    (await remoteCharges(sub.id))[0].status = 'RECEIVED';
    const { body } = await request(app).get('/api/vip/me/pix').set(client.auth).expect(409);
    expect(body.subscription.status).toBe('active');
  });
});
