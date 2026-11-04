import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { addDays, nowLocal, weekday } from '../src/lib/time.js';
import { createUser, resetDb } from './helpers.js';

// Horário de cada barbeiro: ele mesmo (ou o dono) define a semana, dentro do funcionamento da barbearia,
// e tira folga num dia. A agenda do site só oferece os horários em que ele trabalha.
let admin, client, rafael, bruno;
beforeEach(async () => {
  await resetDb();
  [admin, client, rafael, bruno] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser({ role: 'BARBER', barberId: 'bruno' })]);
});

// Próxima data (a partir de depois de amanhã) que cai no dia da semana pedido (0 = domingo).
const next = (w) => { let d = addDays(nowLocal().date, 2); while (weekday(d) !== w) d = addDays(d, 1); return d; };
const shopDay = (w) => ({ weekday: w, open: w !== 0, ...(w !== 0 && { openTime: '09:00', closeTime: '20:00' }) });
const week = (overrides = {}) => Array.from({ length: 7 }, (_, w) => overrides[w] ?? shopDay(w));
const putHours = (u, days, path = '/api/barber/hours') => request(app).put(path).set(u.auth).send({ days });
const times = (date, barberId = 'rafael') => request(app).get('/api/appointments/availability').set(client.auth)
  .query({ date, barberId, serviceIds: 'cabelo' }).expect(200).then((r) => r.body.map((s) => s.time));
const book = (date, time, barberId = 'rafael', u = client) => request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId, date, time });

describe('horário semanal do barbeiro', () => {
  it('folga na terça e segunda só à tarde com almoço: a agenda respeita e a reserva também', async () => {
    const { body } = await putHours(rafael, week({ 1: { weekday: 1, open: true, openTime: '13:00', closeTime: '20:00', breakStart: '16:00', breakEnd: '17:00' }, 2: { weekday: 2, open: false } })).expect(200);
    expect(body.custom).toBe(true);
    expect(body.week[2]).toMatchObject({ weekday: 2, open: false });

    expect(await times(next(2))).toEqual([]); // terça: folga
    expect(await times(next(2), 'bruno')).toContain('10:00'); // o Bruno segue o horário da barbearia
    const monday = await times(next(1));
    expect(monday[0]).toBe('13:00');
    expect(monday).not.toContain('16:00'); // almoço dele
    expect(monday).toContain('17:00');
    await book(next(2), '10:00').expect(409);
    await book(next(1), '10:00').expect(409);
    await book(next(1), '13:00').expect(201);

    // "Sem preferência" na terça só oferece e reserva com quem trabalha
    const { body: any } = await book(next(2), '10:00', 'any').expect(201);
    expect(any.barberId).toBe('bruno');
    const { body: who } = await request(app).get('/api/appointments/barbers-at').set(client.auth).query({ date: next(2), time: '11:00', serviceIds: 'cabelo' }).expect(200);
    expect(who.map((b) => b.id)).toEqual(['bruno']);
  });

  it('fica dentro do funcionamento da barbearia; quem edita é o próprio barbeiro ou o dono; dá para voltar ao padrão', async () => {
    expect((await putHours(rafael, week({ 3: { weekday: 3, open: true, openTime: '08:00', closeTime: '18:00' } })).expect(400)).body.message).toContain('dentro do funcionamento');
    expect((await putHours(rafael, week({ 0: { weekday: 0, open: true, openTime: '10:00', closeTime: '14:00' } })).expect(400)).body.message).toContain('não abre');
    await putHours(rafael, week({ 3: { weekday: 3, open: true, openTime: '10:07', closeTime: '18:00' } })).expect(400); // múltiplos de 5
    await putHours(client, week()).expect(403);
    await putHours(client, week(), '/api/admin/barbers/bruno/hours').expect(403);
    await putHours(rafael, week(), '/api/admin/barbers/bruno/hours').expect(403); // barbeiro não edita o de outro

    await putHours(admin, week({ 4: { weekday: 4, open: false } }), '/api/admin/barbers/bruno/hours').expect(200);
    expect(await times(next(4), 'bruno')).toEqual([]);
    expect((await request(app).get('/api/barber/hours').set(bruno.auth).expect(200)).body).toMatchObject({ custom: true });
    expect((await request(app).put('/api/barber/hours').set(bruno.auth).send({ followShop: true }).expect(200)).body.custom).toBe(false);
    expect(await times(next(4), 'bruno')).toContain('10:00');
    await putHours(admin, week(), '/api/admin/barbers/nao-existe/hours').expect(404);
  });

  it('não deixa tirar um dia que já tem cliente marcado: cancela antes e depois consegue', async () => {
    const { body: a } = await book(next(3), '10:00').expect(201);
    const { body } = await putHours(rafael, week({ 3: { weekday: 3, open: false } })).expect(409);
    expect(body.conflicts).toEqual([expect.objectContaining({ id: a.id, date: next(3), time: '10:00', clientName: client.user.name })]);
    expect((await request(app).get('/api/barber/hours').set(rafael.auth).expect(200)).body.custom).toBe(false); // nada salvo
    await request(app).patch(`/api/barber/appointments/${a.id}/status`).set(rafael.auth).send({ status: 'cancelled' }).expect(200);
    await putHours(rafael, week({ 3: { weekday: 3, open: false } })).expect(200);
  });
});

describe('folga num dia', () => {
  it('o barbeiro tira o dia: some do site; com cliente marcado não deixa; a agenda mostra o expediente dele', async () => {
    const day = next(5);
    await request(app).post('/api/barber/day-off').set(client.auth).send({ date: day }).expect(403);
    const { body: a } = await book(day, '15:00').expect(201);
    expect((await request(app).post('/api/barber/day-off').set(rafael.auth).send({ date: day }).expect(409)).body.message).toContain('Já existe agendamento');
    await request(app).patch(`/api/barber/appointments/${a.id}/status`).set(rafael.auth).send({ status: 'cancelled' }).expect(200);

    const { body: off } = await request(app).post('/api/barber/day-off').set(rafael.auth).send({ date: day, reason: 'Compromisso' }).expect(201);
    expect(off).toMatchObject({ start: '09:00', end: '20:00', reason: 'Compromisso' });
    expect(await times(day)).toEqual([]);
    expect(await times(day, 'bruno')).toContain('15:00');
    await request(app).post('/api/barber/day-off').set(rafael.auth).send({ date: day }).expect(409); // já bloqueado
    await request(app).delete(`/api/barber/blocks/${off.id}`).set(rafael.auth).expect(204); // desfaz
    expect(await times(day)).toContain('15:00');

    // Agenda do painel: expediente dele (horário próprio), não o da barbearia
    await putHours(rafael, week({ 5: { weekday: 5, open: true, openTime: '12:00', closeTime: '18:00' } })).expect(200);
    const { body: agenda } = await request(app).get('/api/barber/agenda').set(rafael.auth).query({ date: day }).expect(200);
    expect(agenda.hours).toMatchObject({ open: true, openTime: '12:00', closeTime: '18:00' });
    await putHours(rafael, week({ 6: { weekday: 6, open: false } })).expect(200);
    expect((await request(app).post('/api/barber/day-off').set(rafael.auth).send({ date: next(6) }).expect(409)).body.message).toContain('já não trabalha');
  });
});
