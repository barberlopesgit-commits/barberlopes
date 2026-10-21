import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, nextClosedDate, nextOpenDate, resetDb } from './helpers.js';

beforeEach(resetDb);
const book = (u, body) => request(app).post('/api/appointments').set(u.auth).send({ serviceId: 'cabelo', barberId: 'rafael', time: '10:00', ...body });

describe('agendamentos', () => {
  it('cria com preço e duração do banco (não do navegador) e ocupa o horário', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    const { body } = await book(c, { date, price: 1 }).expect(201);
    expect(body).toMatchObject({ barberId: 'rafael', price: 50, duration: 45, status: 'confirmed', date, time: '10:00' });
    const { body: slots } = await request(app).get('/api/appointments/availability').set(c.auth).query({ date, barberId: 'rafael' });
    expect(slots.find((s) => s.time === '10:00').available).toBe(false);
    expect(slots.find((s) => s.time === '11:00').available).toBe(true);
  });

  it('recusa horário fora do expediente, dia fechado e data passada', async () => {
    const c = await createUser();
    await book(c, { date: nextOpenDate(), time: '08:00' }).expect(400);
    await book(c, { date: nextOpenDate(), time: '10:30' }).expect(400); // por enquanto só horas cheias
    await book(c, { date: nextClosedDate() }).expect(400);
    await book(c, { date: '2020-01-06' }).expect(400);
  });

  it('duas pessoas no mesmo horário e barbeiro ao mesmo tempo: só uma consegue', async () => {
    const [a, b, c] = await Promise.all([createUser(), createUser(), createUser()]);
    const date = nextOpenDate();
    const results = await Promise.all([a, b, c].map((u) => book(u, { date })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.appointment.count({ where: { date, time: '10:00', barberId: 'rafael' } })).toBe(1);
  });

  it('"sem preferência" distribui entre os barbeiros livres e lota quando todos ocupados', async () => {
    const users = await Promise.all([createUser(), createUser(), createUser()]);
    const date = nextOpenDate();
    const results = await Promise.all(users.map((u) => book(u, { date, barberId: 'any' })));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(2);
    expect(new Set(ok.map((r) => r.body.barberId))).toEqual(new Set(['rafael', 'bruno']));
    const { body: slots } = await request(app).get('/api/appointments/availability').set(users[0].auth).query({ date, barberId: 'any' });
    expect(slots.find((s) => s.time === '10:00').available).toBe(false);
  });

  it('cancelar libera o horário para outra pessoa', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const date = nextOpenDate();
    const { body } = await book(a, { date }).expect(201);
    await book(b, { date }).expect(409);
    await request(app).patch(`/api/appointments/${body.id}/cancel`).set(a.auth).expect(200);
    await book(b, { date }).expect(201);
  });

  it('barbeiro não bloqueia horário já reservado; horário bloqueado some da agenda', async () => {
    const c = await createUser();
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    const date = nextOpenDate();
    await book(c, { date }).expect(201);
    await request(app).post('/api/barber/blocks').set(barber.auth).send({ date, time: '10:00' }).expect(409);
    await request(app).post('/api/barber/blocks').set(barber.auth).send({ date, time: '14:00' }).expect(201);
    await book(c, { date, time: '14:00' }).expect(409);
  });
});
