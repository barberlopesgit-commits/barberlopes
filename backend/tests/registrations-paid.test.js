import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { syncPayment } from '../src/services/orders.js';
import { expireRegistrations } from '../src/services/eventRegistrations.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { event, key, webhook } from './orders-helpers.js';
import { makeEvent, newAdmin, providerPaymentOf, registerAs, seatsOf } from './registrations-helpers.js';

let admin, e;
beforeEach(async () => {
  await resetDb(); testPayments().calls.length = 0;
  admin = await newAdmin();
  e = await makeEvent(admin, { fee: 25, capacity: 1 });
});
const waitReg = async (id, status, timeout = 3000) => {
  const start = Date.now();
  for (;;) {
    const r = await prisma.eventRegistration.findUnique({ where: { id } });
    if (r.status === status || Date.now() - start > timeout) return r.status;
    await new Promise((res) => setTimeout(res, 25));
  }
};

describe('inscrição paga: cobrança e confirmação pelo provedor', () => {
  it('cria a cobrança com o valor do banco; mesma tentativa não cobra duas vezes; CPF obrigatório', async () => {
    const u = await createUser();
    const info = await request(app).get(`/api/events/${e.id}/registration-info`).set(u.auth).expect(200);
    expect(info.body).toMatchObject({ paid: true, needsCpf: true });
    await registerAs(u, e.id, { cpf: undefined }).expect(400);
    const k = key();
    const { body: r } = await registerAs(u, e.id, { idempotencyKey: k, amount: 1 }).expect(201); // "amount" do navegador é ignorado
    expect(r).toMatchObject({ status: 'pending_payment', amount: 25, payment: { status: 'pending' } });
    const { body: same } = await registerAs(u, e.id, { idempotencyKey: k }).expect(201);
    expect(same.id).toBe(r.id);
    expect(testPayments().calls.filter(([c]) => c === 'createPayment')).toHaveLength(1);
    expect(testPayments().calls.find(([c]) => c === 'createPayment')[1]).toMatchObject({ value: 25, externalReference: `reg:${r.id}` });
    // a vaga fica segurada enquanto aguarda: o próximo não consegue
    await registerAs(await createUser(), e.id).expect(409);
    await request(app).get(`/api/event-registrations/${r.id}/pix`).set(u.auth).expect(200);
  });

  it('webhook + leitura do provedor confirmam; financeiro registra como Eventos; "já paguei" não marca sozinho', async () => {
    const u = await createUser();
    const { body: r } = await registerAs(u, e.id).expect(201);
    const pay = await providerPaymentOf(r.id);
    const { body: still } = await request(app).post(`/api/event-registrations/${r.id}/refresh`).set(u.auth).expect(200);
    expect(still.status).toBe('pending_payment'); // ainda não pago no provedor
    pay.status = 'RECEIVED'; pay.billingType = 'PIX'; pay.netValue = 24.01;
    await webhook(event(pay.id)).expect(200);
    expect(await waitReg(r.id, 'CONFIRMED')).toBe('CONFIRMED');
    const entry = await prisma.financialEntry.findFirst({ where: { activity: 'EVENTS' } });
    expect(entry).toMatchObject({ amountCents: 2500, feeCents: 99, category: 'Inscrições em eventos', status: 'SETTLED' });
    expect(entry.description).toContain(`Inscrição #${r.number}`);
    await request(app).post(`/api/event-registrations/${r.id}/cancel`).set(u.auth).expect(409); // paga: só com estorno
    // estorno no provedor: inscrição estornada, vaga devolvida, financeiro cancelado
    pay.status = 'REFUNDED';
    await syncPayment(pay.id);
    expect((await prisma.eventRegistration.findUnique({ where: { id: r.id } })).status).toBe('REFUNDED');
    expect(await seatsOf(e.id)).toBe(0);
    expect((await prisma.financialEntry.findFirst({ where: { activity: 'EVENTS' } })).status).toBe('CANCELLED');
  });

  it('prazo vencido: cancela a cobrança e devolve a vaga; pago depois do prazo sem vaga vai para revisão', async () => {
    const u = await createUser();
    const { body: r } = await registerAs(u, e.id).expect(201);
    await prisma.eventRegistration.update({ where: { id: r.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireRegistrations(syncPayment);
    expect((await prisma.eventRegistration.findUnique({ where: { id: r.id } })).status).toBe('EXPIRED');
    expect(await seatsOf(e.id)).toBe(0);
    const pid = (await prisma.payment.findFirst({ where: { registrationId: r.id } })).providerPaymentId;
    expect(testPayments().calls).toContainEqual(['cancelPayment', pid]);

    // outra pessoa pega a única vaga; o primeiro paga atrasado: sem vaga, revisão (estorno)
    const other = await createUser();
    await registerAs(other, e.id).expect(201);
    const pay = await providerPaymentOf(r.id);
    pay.status = 'RECEIVED'; pay.deleted = false;
    await syncPayment(pay.id);
    expect((await prisma.eventRegistration.findUnique({ where: { id: r.id } })).status).toBe('PAYMENT_REVIEW');
    expect(await seatsOf(e.id)).toBe(1);
  });

  it('valor pago diferente do registrado vai para revisão; admin confere e cancela pendentes', async () => {
    const u = await createUser();
    const { body: r } = await registerAs(u, e.id).expect(201);
    const pay = await providerPaymentOf(r.id);
    pay.status = 'RECEIVED'; pay.value = 5;
    await request(app).post(`/api/admin/event-registrations/${r.id}/refresh`).set(admin.auth).expect(200);
    expect((await prisma.eventRegistration.findUnique({ where: { id: r.id } })).status).toBe('PAYMENT_REVIEW');
    const { body: ov } = await request(app).get('/api/admin/overview').set(admin.auth).expect(200);
    expect(ov.attention).toContainEqual(expect.objectContaining({ level: 'critical', area: 'events', text: expect.stringContaining('1 inscrição') }));

    const e2 = await makeEvent(admin, { fee: 10 });
    const { body: r2 } = await registerAs(u, e2.id).expect(201);
    const { body: c } = await request(app).post(`/api/admin/event-registrations/${r2.id}/cancel`).set(admin.auth).expect(200);
    expect(c.status).toBe('cancelled');
    expect(await seatsOf(e2.id)).toBe(0);
  });
});
