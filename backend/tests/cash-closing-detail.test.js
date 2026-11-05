import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { bringToToday, completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';

// Fechamento detalhado: cada coisa do período, a prévia do próximo dia e a planilha para baixar.
let admin, client, barber;
beforeEach(async () => {
  await resetDb();
  [admin, client, barber] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' })]);
});
const book = (serviceIds, time) => request(app).post('/api/appointments').set(client.auth)
  .send({ serviceIds, barberId: 'rafael', date: nextOpenDate(), time }).expect(201).then((r) => r.body);
const closing = (query = {}) => request(app).get('/api/admin/finance/cash-closing').set(admin.auth).query(query).expect(200).then((r) => r.body);
const paidOrder = async (price = 30) => {
  const p = await makeProduct({ stock: 2, price });
  const { body: order } = await checkoutAs(client, { items: [{ variantId: p.variantId, qty: 1 }] }).expect(201);
  Object.assign(await providerPayment(order.id), { status: 'RECEIVED', billingType: 'PIX', netValue: price - 1.99 });
  await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(admin.auth).expect(200);
  return { ...p, order };
};

describe('fechamento detalhado', () => {
  it('agendamentos por situação, estornos, comissões, taxas e saldo do dia', async () => {
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    const done = await book(['cabelo'], '10:00'); // 50
    const noShow = await book(['barba'], '11:00'); // 40
    const cancelled = await book(['sobrancelha'], '14:00'); // 20
    const confirmed = await book(['barba'], '15:00'); // 40
    await completeAsOwner(admin, done.id, 'PIX');
    for (const a of [noShow, cancelled, confirmed]) await bringToToday(a.id);
    await request(app).patch(`/api/barber/appointments/${noShow.id}/status`).set(barber.auth).send({ status: 'no_show' }).expect(200);
    await request(app).patch(`/api/admin/appointments/${cancelled.id}/cancel`).set(admin.auth).expect(200);
    await paidOrder(30);
    const { order: refunded, admin: seller2 } = await paidOrder(70);
    await request(app).post(`/api/admin/orders/${refunded.id}/refund`).set(seller2.auth).send({}).expect(200);

    const c = await closing();
    expect(c.appointments.completed).toMatchObject({ count: 1, total: 50 });
    expect(c.appointments.noShow).toMatchObject({ count: 1, total: 40 });
    expect(c.appointments.cancelled).toMatchObject({ count: 1, total: 20 });
    expect(c.appointments.confirmed).toMatchObject({ count: 1, total: 40 });
    expect(c.appointments.noShow.entries[0]).toMatchObject({ client: client.user.name, barber: 'Rafael', services: 'Barba', time: '11:00', price: 40 });
    expect(c.online.store).toMatchObject({ count: 1, total: 30, fees: 1.99 });
    expect(c.online.store.entries[0].description).toContain('Pedido #');
    expect(c.refunds).toMatchObject({ count: 1, total: 70 });
    expect(c.commissions).toMatchObject({ count: 1, total: 20, pending: 20, paid: 0 });
    expect(c).toMatchObject({ received: 80, fees: 1.99, balance: 78.01 }); // 50 + 30 - 1,99
  });

  it('prévia: o dia seguinte ao fechamento do dia; na semana e no mês, amanhã', async () => {
    const today = nowLocal().date, tomorrow = addDays(today, 1);
    const a = await book(['cabelo'], '10:00');
    const b = await book(['barba'], '11:00');
    const other = await book(['barba'], '15:00');
    await prisma.appointment.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { date: tomorrow } });
    await prisma.appointment.update({ where: { id: other.id }, data: { date: addDays(today, 2), status: 'CANCELLED' } });

    const c = await closing();
    expect(c.next).toMatchObject({ date: tomorrow, isTomorrow: true, count: 2, total: 90, barbers: [{ name: 'Rafael', count: 2 }] });
    expect(c.next.entries.map((x) => x.time)).toEqual(['10:00', '11:00']);
    expect((await closing({ date: addDays(today, -3) })).next).toMatchObject({ date: addDays(today, -2), isTomorrow: false, count: 0 });
    expect((await closing({ period: 'month' })).next).toMatchObject({ date: tomorrow, count: 2 });
    expect((await closing({ date: addDays(today, 1) })).next).toMatchObject({ date: addDays(today, 2), count: 0 }); // cancelado não entra
  });

  it('planilha para o Excel: BOM, ponto e vírgula, vírgula decimal, e nome de cliente não vira fórmula', async () => {
    await prisma.user.update({ where: { id: client.user.id }, data: { name: '=HYPERLINK("http://x";"Cliente")' } });
    const a = await book(['cabelo'], '10:00');
    await completeAsOwner(admin, a.id, 'CASH');
    const res = await request(app).get('/api/admin/finance/cash-closing/export').set(admin.auth).buffer(true).parse((r, cb) => { let s = ''; r.setEncoding('utf8'); r.on('data', (d) => { s += d; }); r.on('end', () => cb(null, s)); }).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('fechamento-');
    const csv = res.body;
    expect(csv.charCodeAt(0)).toBe(0xFEFF);
    expect(csv).toContain('"Entradas";50,00');
    expect(csv).toContain('"Dinheiro";50,00;0,00');
    expect(csv).toContain(`"'=HYPERLINK(""http://x"";""Cliente"")"`); // apóstrofo: o Excel trata como texto
    expect(csv).not.toMatch(/(^|;)"=HYPERLINK/m);
    await request(app).get('/api/admin/finance/cash-closing/export').set(client.auth).expect(403);
    await request(app).get('/api/admin/finance/cash-closing/export').expect(401);
  });
});
