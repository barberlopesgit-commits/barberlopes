import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';
import { weekday } from '../src/lib/time.js';

let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});

const week = (overrides = {}) => Array.from({ length: 7 }, (_, d) => overrides[d]
  ?? (d === 0 ? { weekday: 0, open: false } : { weekday: d, open: true, openTime: '09:00', closeTime: '20:00', breakStart: null, breakEnd: null }));
const putWeek = (u, days) => request(app).put('/api/admin/schedule/week').set(u.auth).send({ days });
const slots = (date, serviceIds = 'cabelo') => request(app).get('/api/appointments/availability').set(client.auth)
  .query({ date, barberId: 'rafael', serviceIds }).then((r) => r.body.map((s) => s.time));
const book = (date, time, serviceIds = ['cabelo']) => request(app).post('/api/appointments').set(client.auth).send({ serviceIds, barberId: 'rafael', date, time });

describe('horário de funcionamento configurável', () => {
  it('só o admin lê e altera o horário', async () => {
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    await request(app).get('/api/admin/schedule').set(client.auth).expect(403);
    await putWeek(barber, week()).expect(403);
    const { body } = await request(app).get('/api/admin/schedule').set(admin.auth).expect(200);
    expect(body.stepMinutes).toBe(10);
    expect(body.week[6]).toMatchObject({ weekday: 6, open: true, openTime: '09:00' });
  });

  it('intervalo de almoço e horário diferente num dia da semana valem para a disponibilidade e para a reserva', async () => {
    const date = nextOpenDate();
    const d = weekday(date);
    await putWeek(admin, week({ [d]: { weekday: d, open: true, openTime: '10:00', closeTime: '18:00', breakStart: '12:00', breakEnd: '13:00' } })).expect(200);
    const times = await slots(date); // 45 min
    expect(times[0]).toBe('10:00');
    expect(times).toContain('11:15'); // 11:15–12:00 termina no início do almoço
    expect(times).not.toContain('11:30'); // invadiria o almoço
    expect(times).not.toContain('12:30');
    expect(times).toContain('13:00');
    expect(times.at(-1)).toBe('17:15');
    await book(date, '09:00').expect(400);
    await book(date, '11:30').expect(400);
    await book(date, '13:00').expect(201);
  });

  it('valida o horário enviado pelo admin', async () => {
    const bad = (day) => putWeek(admin, week({ 1: { weekday: 1, open: true, ...day } }));
    await bad({ openTime: '18:00', closeTime: '09:00' }).expect(400);
    await bad({ openTime: '09:07', closeTime: '18:00' }).expect(400); // fora dos múltiplos de 5 min
    await bad({ openTime: '09:00', closeTime: '18:00', breakStart: '12:00' }).expect(400); // intervalo incompleto
    await bad({ openTime: '09:00', closeTime: '18:00', breakStart: '08:00', breakEnd: '09:30' }).expect(400);
    await putWeek(admin, week().slice(0, 6)).expect(400);
  });

  it('fechar um dia da semana mostra os agendamentos afetados, sem cancelá-los', async () => {
    const date = nextOpenDate();
    const d = weekday(date);
    const { body: appt } = await book(date, '10:00').expect(201);
    const { body } = await putWeek(admin, week({ [d]: { weekday: d, open: false } })).expect(200);
    expect(body.conflicts.map((c) => c.id)).toContain(appt.id);
    expect(await slots(date)).toEqual([]);
    const { body: mine } = await request(app).get('/api/appointments').set(client.auth);
    expect(mine[0].status).toBe('confirmed');
  });

  it('exceção: feriado fecha o dia e horário especial muda só aquela data', async () => {
    const date = nextOpenDate();
    await request(app).put(`/api/admin/schedule/exceptions/${date}`).set(client.auth).send({ closed: true }).expect(403);
    await request(app).put(`/api/admin/schedule/exceptions/${date}`).set(admin.auth).send({ closed: true, reason: 'Feriado' }).expect(200);
    expect(await slots(date)).toEqual([]);
    const { body: err } = await book(date, '10:00').expect(400);
    expect(err.message).toContain('Feriado');
    const { body: shop } = await request(app).get('/api/shop');
    expect(shop.exceptions).toEqual([expect.objectContaining({ date, closed: true, reason: 'Feriado' })]);

    await request(app).put(`/api/admin/schedule/exceptions/${date}`).set(admin.auth)
      .send({ closed: false, openTime: '14:00', closeTime: '16:00', reason: 'Meio período' }).expect(200);
    expect(await slots(date)).toEqual(['14:00', '14:10', '14:20', '14:30', '14:40', '14:50', '15:00', '15:10', '15:15']); // 15:15 termina às 16:00

    await request(app).delete(`/api/admin/schedule/exceptions/${date}`).set(admin.auth).expect(204);
    expect((await slots(date))[0]).toBe('09:00');
  });

  it('exceção num dia com agendamento devolve o conflito', async () => {
    const date = nextOpenDate();
    const { body: appt } = await book(date, '10:00').expect(201);
    const { body } = await request(app).put(`/api/admin/schedule/exceptions/${date}`).set(admin.auth).send({ closed: false, openTime: '13:00', closeTime: '18:00' }).expect(200);
    expect(body.conflicts).toEqual([expect.objectContaining({ id: appt.id, time: '10:00', services: 'Corte de cabelo' })]);
  });
});

describe('bloqueios por intervalo', () => {
  it('barbeiro bloqueia um intervalo e ele some da disponibilidade', async () => {
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    const date = nextOpenDate();
    const block = (body) => request(app).post('/api/barber/blocks').set(barber.auth).send({ date, ...body });
    await book(date, '10:00').expect(201); // 10:00–10:45
    await block({ start: '10:30', end: '11:00' }).expect(409); // cruza com o agendamento
    const { body: b } = await block({ start: '14:00', end: '15:30', reason: 'Médico' }).expect(201);
    expect(b).toMatchObject({ start: '14:00', end: '15:30', reason: 'Médico' });
    await block({ start: '15:00', end: '16:00' }).expect(409); // cruza com o outro bloqueio
    await block({ start: '16:00', end: '15:00' }).expect(400);
    await block({ start: '19:30', end: '20:30' }).expect(400); // passa do expediente
    const times = await slots(date, 'barba'); // 30 min
    expect(times).toContain('13:30');
    expect(times).not.toContain('13:45');
    expect(times).not.toContain('15:00');
    expect(times).toContain('15:30');
    await book(date, '15:00', ['barba']).expect(409);
    const { body: agenda } = await request(app).get('/api/barber/agenda').set(barber.auth).query({ date });
    expect(agenda.blocks).toEqual([expect.objectContaining({ start: '14:00', end: '15:30' })]);
    expect(agenda.hours).toMatchObject({ open: true, openTime: '09:00', closeTime: '20:00' });
  });
});
