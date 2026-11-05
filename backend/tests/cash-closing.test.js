import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { addDays, nowLocal, weekday } from '../src/lib/time.js';
import { closingRange } from '../src/services/finance.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';

// Fechamento de caixa (dia, semana e mês) e histórico do cliente com a forma de pagamento.
let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const book = (serviceIds, time, barberId = 'rafael') => request(app).post('/api/appointments').set(client.auth)
  .send({ serviceIds, barberId, date: nextOpenDate(), time }).expect(201).then((r) => r.body);
const closing = (query = {}, u = admin) => request(app).get('/api/admin/finance/cash-closing').set(u.auth).query(query);

describe('fechamento de caixa', () => {
  it('separa balcão por forma, vendas online por tipo, outros lançamentos, despesas e o que falta receber', async () => {
    const today = nowLocal().date;
    const [a1, a2, a3] = [await book(['cabelo'], '10:00'), await book(['barba'], '11:00'), await book(['sobrancelha'], '14:00')];
    await completeAsOwner(admin, a1.id, 'PIX'); // 50
    await completeAsOwner(admin, a2.id, 'CASH'); // 40
    await completeAsOwner(admin, a3.id); // 20, vai pagar depois

    // venda online da loja (Pix pelo Asaas)
    const p = await makeProduct({ stock: 2, price: 30 });
    const { body: order } = await checkoutAs(client, { items: [{ variantId: p.variantId, qty: 1 }] }).expect(201);
    const pay = await providerPayment(order.id);
    Object.assign(pay, { status: 'RECEIVED', billingType: 'PIX', netValue: 28.01 });
    await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(admin.auth).expect(200);

    const entry = (b) => request(app).post('/api/admin/finance/entries').set(admin.auth).send({ activity: 'barbershop', category: 'Outros', date: today, status: 'settled', method: 'CASH', ...b }).expect(201);
    await entry({ type: 'income', description: 'Venda de pomada no balcão', amount: 25 });
    await entry({ type: 'expense', description: 'Produtos de limpeza', amount: 15 });

    await closing({}, client).expect(403);
    const { body } = await closing().expect(200);
    expect(body).toMatchObject({ period: 'day', from: today, to: today });
    expect(body.counter).toMatchObject({ total: 90, count: 2 });
    expect(body.counter.byMethod).toEqual([{ method: 'PIX', count: 1, total: 50 }, { method: 'CASH', count: 1, total: 40 }]);
    expect(body.counter.entries[0].description).toContain('Corte de cabelo');
    expect(body.online.store).toMatchObject({ count: 1, total: 30, fees: 1.99, byMethod: [{ method: 'PIX', count: 1, total: 30 }] });
    expect(body.online.vip).toMatchObject({ count: 0, total: 0 });
    expect(body.online.events).toMatchObject({ count: 0, total: 0 });
    expect(body.other).toMatchObject({ total: 25 });
    expect(body.expenses).toMatchObject({ total: 15 });
    expect(body).toMatchObject({ received: 145, fees: 1.99, balance: 128.01 }); // 90 + 30 + 25 - 1,99 de taxa - 15
    expect(body.receivable).toMatchObject({ total: 20, count: 1 });

    const { body: month } = await closing({ period: 'month' }).expect(200);
    expect(month.counter.total).toBe(90);
    await closing({ period: 'year' }).expect(400);
  });

  it('a semana vai de segunda a domingo; o mês do primeiro ao último dia', () => {
    const d = nextOpenDate(5);
    const w = closingRange('week', d);
    expect(weekday(w.from)).toBe(1);
    expect(w.to).toBe(addDays(w.from, 6));
    expect(w.from <= d && d <= w.to).toBe(true);
    expect(closingRange('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(closingRange('day', '2026-02-10')).toEqual({ from: '2026-02-10', to: '2026-02-10' });
  });
});

describe('histórico do cliente', () => {
  it('mostra cada atendimento com valor e forma de pagamento', async () => {
    const a = await book(['cabelo'], '10:00');
    await completeAsOwner(admin, a.id, 'DEBIT_CARD');
    const b = await book(['barba'], '15:00');
    const { body } = await request(app).get(`/api/admin/clients/${client.user.id}`).set(admin.auth).expect(200);
    expect(body.appointments.find((x) => x.id === a.id)).toMatchObject({ serviceName: 'Corte de cabelo', price: 50, status: 'completed', payment: { status: 'settled', method: 'DEBIT_CARD', amount: 50 } });
    expect(body.appointments.find((x) => x.id === b.id)).toMatchObject({ status: 'confirmed', payment: null });
  });
});
