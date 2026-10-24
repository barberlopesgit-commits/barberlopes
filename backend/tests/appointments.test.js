import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, nextClosedDate, nextOpenDate, resetDb } from './helpers.js';

beforeEach(resetDb);
const book = (u, body) => request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', time: '10:00', ...body });
const slotsOf = (u, query) => request(app).get('/api/appointments/availability').set(u.auth).query(query).then((r) => r.body);

describe('agendamentos (regras que já existiam)', () => {
  it('cria com preço e duração do banco (não do navegador) e ocupa o período do serviço', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    const { body } = await book(c, { date, price: 1, duration: 5 }).expect(201);
    expect(body).toMatchObject({ barberId: 'rafael', price: 50, duration: 45, status: 'confirmed', date, time: '10:00', endTime: '10:45' });
    const slots = await slotsOf(c, { date, barberId: 'rafael', serviceIds: 'cabelo' });
    const times = slots.map((s) => s.time);
    expect(times).not.toContain('09:20'); // 09:20–10:05 cruzaria com 10:00–10:45
    expect(times).not.toContain('10:00');
    expect(times).not.toContain('10:30');
    expect(times.slice(0, 4)).toEqual(['09:00', '09:10', '09:15', '10:45']); // 09:15–10:00 encosta; 10:45 logo depois
    expect(slots.find((s) => s.time === '10:45').endTime).toBe('11:30');
  });

  it('recusa horário fora do expediente, fora dos inícios da agenda, dia fechado e data passada', async () => {
    const c = await createUser();
    await book(c, { date: nextOpenDate(), time: '08:45' }).expect(400);
    await book(c, { date: nextOpenDate(), time: '19:30' }).expect(400); // 45 min passariam das 20:00
    await book(c, { date: nextOpenDate(), time: '10:05' }).expect(400); // livre, mas não é um início oferecido
    await book(c, { date: nextClosedDate() }).expect(400);
    await book(c, { date: '2020-01-06' }).expect(400);
  });

  it('formato antigo (serviceId único) continua aceito', async () => {
    const c = await createUser();
    const { body } = await request(app).post('/api/appointments').set(c.auth)
      .send({ serviceId: 'barba', barberId: 'rafael', date: nextOpenDate(), time: '11:00' }).expect(201);
    expect(body.services.map((s) => s.id)).toEqual(['barba']);
  });

  it('três pessoas no mesmo horário e barbeiro ao mesmo tempo: só uma consegue', async () => {
    const [a, b, c] = await Promise.all([createUser(), createUser(), createUser()]);
    const date = nextOpenDate();
    const results = await Promise.all([a, b, c].map((u) => book(u, { date })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.appointment.count({ where: { date, barberId: 'rafael' } })).toBe(1);
  });

  it('"sem preferência" distribui entre os barbeiros livres e lota quando todos ocupados', async () => {
    const users = await Promise.all([createUser(), createUser(), createUser()]);
    const date = nextOpenDate();
    const results = await Promise.all(users.map((u) => book(u, { date, barberId: 'any' })));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(2);
    expect(new Set(ok.map((r) => r.body.barberId))).toEqual(new Set(['rafael', 'bruno']));
    const slots = await slotsOf(users[0], { date, barberId: 'any', serviceIds: 'cabelo' });
    expect(slots.map((s) => s.time)).not.toContain('10:00');
  });

  it('cancelar libera o horário para outra pessoa', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const date = nextOpenDate();
    const { body } = await book(a, { date }).expect(201);
    await book(b, { date, time: '10:30' }).expect(409); // cruza com 10:00–10:45
    await request(app).patch(`/api/appointments/${body.id}/cancel`).set(a.auth).expect(200);
    await book(b, { date, time: '10:30' }).expect(201);
  });
});
