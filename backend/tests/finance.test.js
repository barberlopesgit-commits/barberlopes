import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { syncAll } from '../src/services/finance.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';
import { createPlan, remoteCharges, subscribeAs } from './vip-helpers.js';

let admin, client, barber;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client, barber] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' })]);
});
const date = () => nextOpenDate();
const book = (serviceIds, time = '10:00', u = client) => request(app).post('/api/appointments').set(u.auth).send({ serviceIds, barberId: 'rafael', date: date(), time }).expect(201).then((r) => r.body);
const complete = async (id) => (await bringToToday(id), request(app).patch(`/api/barber/appointments/${id}/status`).set(barber.auth).send({ status: 'completed' }).expect(200));
const fin = (path) => request(app).get(`/api/admin/finance${path}`).set(admin.auth);
const range = () => ({ from: addDays(nowLocal().date, -40), to: addDays(nowLocal().date, 40) });
const summaryNow = async (q = {}) => (await fin('/summary').query({ ...range(), ...q }).expect(200)).body;

describe('financeiro: lançamentos automáticos (sem contar duas vezes)', () => {
  it('atendimento concluído vira "a receber" uma única vez; o admin confirma o recebimento', async () => {
    const a = await book(['cabelo', 'barba']);
    await complete(a.id);
    await syncAll(); await syncAll(); // sincronizar de novo não duplica
    const entries = await prisma.financialEntry.findMany();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: 'INCOME', activity: 'BARBERSHOP', amountCents: 9000, status: 'PENDING', sourceType: 'appointment' });
    let s = await summaryNow();
    expect(s.totals).toMatchObject({ grossRevenue: 90, receivable: 90, received: 0 });
    await request(app).patch(`/api/admin/finance/entries/${entries[0].id}`).set(admin.auth).send({ status: 'settled', method: 'CASH', amount: 1 }).expect(200);
    const e = await prisma.financialEntry.findUnique({ where: { id: entries[0].id } });
    expect(e).toMatchObject({ status: 'SETTLED', method: 'CASH', amountCents: 9000, settledOn: nowLocal().date }); // valor vem do atendimento, não do formulário
    s = await summaryNow();
    expect(s.totals).toMatchObject({ grossRevenue: 90, receivable: 0, received: 90 });
  });

  it('VIP: a parte coberta pelo plano não entra de novo no atendimento; a mensalidade entra com a taxa separada', async () => {
    const { body: plan } = await createPlan(admin).expect(201); // cobre cabelo (1/mês)
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    const [charge] = await remoteCharges(sub.id);
    charge.status = 'RECEIVED'; charge.netValue = 97.91; charge.billingType = 'PIX';
    await request(app).post('/api/vip/me/refresh').set(client.auth).expect(200);
    const a = await book(['cabelo', 'barba']);
    await complete(a.id);
    const s = await summaryNow();
    // 99,90 (mensalidade) + 40,00 (barba, cobrada na barbearia). O corte (50) foi pago pela mensalidade.
    expect(s.totals).toMatchObject({ grossRevenue: 139.9, fees: 1.99, received: 99.9, receivable: 40 });
    expect(s.byActivity.find((x) => x.activity === 'vip')).toMatchObject({ grossRevenue: 99.9, received: 99.9, fees: 1.99 });
    expect(s.byActivity.find((x) => x.activity === 'barbershop')).toMatchObject({ grossRevenue: 40 });
  });

  it('loja: pago entra recebido com a taxa; estorno cancela e sai dos totais; manual não mexe em lançamento do provedor', async () => {
    const { variantId } = await makeProduct({ stock: 3, price: 60 });
    const { body: order } = await checkoutAs(client, { items: [{ variantId, qty: 1 }] }).expect(201);
    const pay = await providerPayment(order.id);
    pay.status = 'CONFIRMED'; pay.netValue = 57.5; pay.billingType = 'CREDIT_CARD';
    await request(app).post(`/api/store/orders/${order.id}/refresh`).set(client.auth).expect(200);
    let s = await summaryNow({ activity: 'store' });
    expect(s.totals).toMatchObject({ grossRevenue: 60, fees: 2.5, received: 60 });
    const entry = await prisma.financialEntry.findFirst({ where: { activity: 'STORE' } });
    expect(entry).toMatchObject({ method: 'CREDIT_CARD', status: 'SETTLED' });
    await request(app).patch(`/api/admin/finance/entries/${entry.id}`).set(admin.auth).send({ status: 'pending' }).expect(409);
    await request(app).post(`/api/admin/finance/entries/${entry.id}/cancel`).set(admin.auth).send({ reason: 'teste' }).expect(409);
    pay.status = 'REFUNDED';
    await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(admin.auth).expect(200);
    s = await summaryNow({ activity: 'store' });
    expect(s.totals.grossRevenue).toBe(0);
    expect((await prisma.financialEntry.findUnique({ where: { id: entry.id } })).status).toBe('CANCELLED');
  });

  it('despesas e receitas manuais: a pagar x pago, validações, cancelamento e só admin', async () => {
    const today = nowLocal().date;
    const post = (b, u = admin) => request(app).post('/api/admin/finance/entries').set(u.auth).send({ type: 'expense', activity: 'barbershop', category: 'Aluguel', description: 'Aluguel do mês', amount: 1500, date: today, ...b });
    await post({}, client).expect(403);
    await post({ amount: 0 }).expect(400);
    await post({ type: 'income', activity: 'events', category: 'Ingressos', description: 'Batalha', amount: 100, fee: 150 }).expect(400); // taxa > valor
    const { body: rent } = await post({ dueDate: addDays(today, 5) }).expect(201);
    expect(rent).toMatchObject({ status: 'pending', settledOn: null, origin: 'manual' });
    await post({ category: 'Produtos', description: 'Pomadas', amount: 300, status: 'settled', method: 'PIX' }).expect(201);
    await post({ type: 'income', activity: 'events', category: 'Ingressos', description: 'Batalha de rima', amount: 450, status: 'settled', method: 'CASH' }).expect(201);
    let s = await summaryNow();
    expect(s.totals).toMatchObject({ expenses: 1800, expensesPaid: 300, expensesPending: 1500, grossRevenue: 450, estimatedProfit: 450 - 1800 });
    expect(s.byActivity.find((x) => x.activity === 'events')).toMatchObject({ grossRevenue: 450, received: 450 });
    await request(app).patch(`/api/admin/finance/entries/${rent.id}`).set(admin.auth).send({ status: 'settled', method: 'TRANSFER' }).expect(200);
    await request(app).post(`/api/admin/finance/entries/${rent.id}/cancel`).set(admin.auth).send({ reason: 'lançado em duplicidade' }).expect(200);
    s = await summaryNow();
    expect(s.totals.expenses).toBe(300);
    const { body } = await fin('/entries').query({ ...range(), type: 'expense' }).expect(200);
    expect(body.entries).toHaveLength(2);
    expect(body.categories).toEqual(expect.arrayContaining(['Aluguel', 'Produtos', 'Ingressos']));
  });

  it('previsto (agendamentos confirmados), filtro por período validado', async () => {
    await book(['cabelo'], '10:00');
    await book(['barba'], '14:00');
    const s = await summaryNow();
    expect(s.totals.forecast).toBe(90);
    await fin('/summary').query({ from: '2026-10-10', to: '2026-10-01' }).expect(400);
    await fin('/summary').query({ from: '2025-01-01', to: '2026-12-31' }).expect(400); // mais de 1 ano
  });
});
