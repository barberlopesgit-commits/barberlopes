import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';

// Corte infantil: o dono marca o serviço e quem corta infantil; o cliente marca o corte dele e quantas crianças
// precisar (até 5) no mesmo agendamento, sempre com um barbeiro que corta infantil.
let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
  await prisma.service.create({ data: { id: 'infantil', name: 'Corte infantil', priceCents: 3000, duration: 30, kids: true } });
  await prisma.barber.update({ where: { id: 'bruno' }, data: { kids: true } });
});
const kids = (n) => Array(n).fill('infantil');
const book = (serviceIds, barberId = 'any', time = '10:00') => request(app).post('/api/appointments').set(client.auth).send({ serviceIds, barberId, date: nextOpenDate(), time });

describe('corte infantil', () => {
  it('o cliente marca o corte dele e 2 crianças: soma tempo e valor, só com quem corta infantil', async () => {
    const { body: a } = await book(['cabelo', ...kids(2)]).expect(201);
    expect(a).toMatchObject({ barberId: 'bruno', price: 110, duration: 105, serviceName: 'Corte de cabelo + 2x Corte infantil' }); // 50 + 2x30; 45 + 2x30
    expect(a.services).toEqual([expect.objectContaining({ id: 'cabelo', qty: 1, price: 50 }), expect.objectContaining({ id: 'infantil', qty: 2, price: 60, duration: 60 })]);
    expect(a.endTime).toBe('11:45');

    await book(['infantil'], 'rafael', '14:00').expect(400); // o Rafael não corta infantil
    const { body: slots } = await request(app).get('/api/appointments/availability').set(client.auth).query({ date: nextOpenDate(), barberId: 'any', serviceIds: 'infantil,infantil' }).expect(200);
    expect(slots.map((s) => s.time)).not.toContain('10:00'); // o Bruno está ocupado; o Rafael não conta
    const { body: who } = await request(app).get('/api/appointments/barbers-at').set(client.auth).query({ date: nextOpenDate(), time: '14:00', serviceIds: 'infantil' }).expect(200);
    expect(who.map((b) => b.id)).toEqual(['bruno']);
  });

  it('até 5 crianças; serviço comum repetido conta uma vez', async () => {
    expect((await book(kids(6)).expect(400)).body.message).toContain('No máximo 5 crianças');
    const { body: five } = await book(kids(5), 'bruno', '09:00').expect(201);
    expect(five).toMatchObject({ price: 150, duration: 150, serviceName: '5x Corte infantil' });
    const { body: one } = await book(['barba', 'barba'], 'rafael', '14:00').expect(201);
    expect(one).toMatchObject({ price: 40, serviceName: 'Barba' });
  });

  it('comissão fixa vale por criança; o dono marca o serviço como infantil no painel', async () => {
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: 'infantil', fixed: 10 }).expect(200);
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    const { body: a } = await book(['cabelo', ...kids(3)]).expect(201);
    const done = await completeAsOwner(admin, a.id, 'PIX');
    expect(done).toMatchObject({ toCharge: 140, payment: { status: 'settled', amount: 140 } });
    const comm = await prisma.commission.findMany({ where: { appointmentId: a.id }, select: { serviceId: true, commissionCents: true } });
    expect(comm).toEqual(expect.arrayContaining([{ serviceId: 'cabelo', commissionCents: 2000 }, { serviceId: 'infantil', commissionCents: 3000 }])); // 3 x R$ 10

    // o dono marca e desmarca o serviço infantil pelo painel
    const { body: s } = await request(app).patch('/api/admin/services/barba').set(admin.auth).send({ kids: true }).expect(200);
    expect(s.kids).toBe(true);
    expect((await request(app).get('/api/services').expect(200)).body.find((x) => x.id === 'infantil').kids).toBe(true);
  });
});
