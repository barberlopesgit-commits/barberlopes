import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

// Equipe: barbeiro fora do agendamento online e ordem do "Sem preferência" (definida pelo dono).
let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const patch = (id, body) => request(app).patch(`/api/admin/barbers/${id}`).set(admin.auth).send(body);
const book = (u, time, barberId = 'any', date = nextOpenDate()) => request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId, date, time });
const ids = (list) => list.map((b) => b.id);

describe('barbeiro fora do agendamento online', () => {
  it('some do site e do "Sem preferência"; a recepção marca com ele só escolhendo pelo nome', async () => {
    const { body: b } = await patch('bruno', { onlineBooking: false }).expect(200);
    expect(b).toMatchObject({ onlineBooking: false, active: true });
    const date = nextOpenDate();

    const { body: who } = await request(app).get('/api/appointments/barbers-at').set(client.auth).query({ date, time: '10:00', serviceIds: 'cabelo' }).expect(200);
    expect(ids(who)).toEqual(['rafael']);
    await request(app).get('/api/appointments/availability').set(client.auth).query({ date, barberId: 'bruno', serviceIds: 'cabelo' }).expect(404);
    expect((await book(client, '10:00', 'bruno').expect(404)).body.message).toBe('Barbeiro não encontrado.');
    // Recepção (equipe): vê a agenda dele e marca escolhendo pelo nome; o cliente e o barbeiro são avisados como sempre
    const { body: slots } = await request(app).get('/api/appointments/availability').set(admin.auth).query({ date, barberId: 'bruno', serviceIds: 'cabelo' }).expect(200);
    expect(slots.map((x) => x.time)).toContain('11:00');
    const { body: rec } = await request(app).post('/api/reception/appointments').set(admin.auth)
      .send({ userId: client.user.id, serviceIds: ['cabelo'], barberId: 'bruno', date, time: '11:00' }).expect(201);
    expect(rec.barberId).toBe('bruno');
    // pela recepção, "qualquer barbeiro" também não cai nele
    const { body: anyNext } = await request(app).get('/api/appointments/next-available').set(admin.auth).query({ serviceIds: 'cabelo' }).expect(200);
    expect(anyNext.barberId).toBe('rafael');

    // "Sem preferência" nunca cai nele: com o Rafael ocupado, não há vaga
    await book(client, '10:00').expect(201);
    const other = await createUser();
    await book(other, '10:00').expect(409);
    const { body: next } = await request(app).get('/api/appointments/next-available').set(client.auth).query({ serviceIds: 'cabelo' }).expect(200);
    expect(next.barberId).toBe('rafael');

    // Painéis: continua na lista (comissões, filtros), marcado como fora do online
    const { body: pub } = await request(app).get('/api/barbers').expect(200);
    expect(pub.find((x) => x.id === 'bruno')).toMatchObject({ online: false });
    expect(ids((await request(app).get('/api/admin/barbers').set(admin.auth).expect(200)).body)).toContain('bruno');

    // Religando, volta para a agenda
    await patch('bruno', { onlineBooking: true }).expect(200);
    await book(other, '10:00').expect(201);
  });
});

describe('ordem do "Sem preferência"', () => {
  it('vai primeiro para quem tem a menor ordem, mesmo mais agendado; sem ordem, equilibra como antes', async () => {
    const date = nextOpenDate();
    // Sem ordem: o menos agendado no dia (Bruno, depois que o Rafael recebeu um)
    await book(client, '10:00', 'rafael', date).expect(201);
    const u1 = await createUser();
    expect((await book(u1, '14:00', 'any', date).expect(201)).body.barberId).toBe('bruno');

    // Rafael é o 1º da fila: recebe mesmo já tendo mais atendimentos no dia
    await patch('rafael', { priority: 1 }).expect(200);
    await patch('bruno', { priority: 2 }).expect(200);
    const u2 = await createUser();
    expect((await book(u2, '16:00', 'any', date).expect(201)).body.barberId).toBe('rafael');

    // Ocupado o 1º, vai para o próximo da fila
    const u3 = await createUser();
    expect((await book(u3, '16:00', 'any', date).expect(201)).body.barberId).toBe('bruno');

    // A lista de barbeiros livres mostra a mesma ordem
    await patch('rafael', { priority: 3 }).expect(200);
    const { body: who } = await request(app).get('/api/appointments/barbers-at').set(client.auth).query({ date, time: '18:00', serviceIds: 'cabelo' }).expect(200);
    expect(ids(who)).toEqual(['bruno', 'rafael']);
    expect((await prisma.barber.findUnique({ where: { id: 'rafael' } })).priority).toBe(3);
  });

  it('valida a ordem e só o dono altera', async () => {
    await patch('rafael', { priority: -1 }).expect(400);
    await patch('rafael', { priority: 1.5 }).expect(400);
    await request(app).patch('/api/admin/barbers/rafael').set(client.auth).send({ priority: 1 }).expect(403);
  });
});
