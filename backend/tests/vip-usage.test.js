import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';
import { createPlan, remoteCharges, subscribeAs } from './vip-helpers.js';

let admin, client, barber;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client, barber] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' })]);
});
const book = (time, serviceIds) => request(app).post('/api/appointments').set(client.auth).send({ serviceIds, barberId: 'rafael', date: nextOpenDate(), time }).expect(201).then((r) => r.body);
const complete = async (id) => (await bringToToday(id), request(app).patch(`/api/barber/appointments/${id}/status`).set(barber.auth).send({ status: 'completed' }).expect(200).then((r) => r.body));

describe('VIP: uso dos benefícios', () => {
  it('cliente sem plano pago: nada coberto', async () => {
    const { body: plan } = await createPlan(admin).expect(201);
    await subscribeAs(client, plan.id).expect(201); // ainda não pagou
    const a = await book('10:00', ['cabelo']);
    expect(await complete(a.id)).toMatchObject({ vipCovered: 0, toCharge: 50 });
  });

  it('com plano pago: cobre os serviços incluídos até a quantidade do mês; o resto é cobrado', async () => {
    const { body: plan } = await createPlan(admin).expect(201); // cabelo: 1/mês, sobrancelha: ilimitado; barba não incluída
    const { body: sub } = await subscribeAs(client, plan.id).expect(201);
    (await remoteCharges(sub.id))[0].status = 'RECEIVED';
    await request(app).post('/api/vip/me/refresh').set(client.auth).expect(200);

    const a1 = await book('10:00', ['cabelo', 'barba', 'sobrancelha']);
    const { body: agenda } = await request(app).get('/api/barber/agenda').set(barber.auth).query({ date: a1.date }).expect(200);
    expect(agenda.appointments[0].vip).toEqual({ plan: 'VIP Imperial', coveredServices: ['Corte de cabelo', 'Sobrancelha'] });
    expect(await complete(a1.id)).toMatchObject({ vipCovered: 70, toCharge: 40 }); // 50 + 20 cobertos; barba 40 cobrada

    const a2 = await book('14:00', ['cabelo', 'sobrancelha']);
    expect(await complete(a2.id)).toMatchObject({ vipCovered: 20, toCharge: 50 }); // cota de corte do mês esgotada

    const { body: me } = await request(app).get('/api/vip/me').set(client.auth).expect(200);
    expect(me.subscription.usage.services.find((s) => s.serviceId === 'cabelo')).toMatchObject({ included: 1, used: 1 });
    expect(me.subscription.usageHistory).toHaveLength(3);

    const { body: list } = await request(app).get('/api/admin/vip/subscriptions').query({ status: 'active' }).set(admin.auth).expect(200);
    expect(list).toHaveLength(1);
    const { body: detail } = await request(app).get(`/api/admin/vip/subscriptions/${sub.id}`).set(admin.auth).expect(200);
    expect(detail).toMatchObject({ customer: { email: client.user.email }, status: 'active' });
    expect(detail.usageHistory.map((u) => u.service).sort()).toEqual(['Corte de cabelo', 'Sobrancelha', 'Sobrancelha']);
    await request(app).get('/api/admin/vip/subscriptions').set(client.auth).expect(403);
    const { body: cancelled } = await request(app).post(`/api/admin/vip/subscriptions/${sub.id}/cancel`).set(admin.auth).expect(200);
    expect(cancelled.status).toBe('cancelled');
  });
});
