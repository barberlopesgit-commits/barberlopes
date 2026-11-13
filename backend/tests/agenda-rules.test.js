import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { config } from '../src/config.js';
import { toMin, weekday } from '../src/lib/time.js';
import { createUser, nextOpenDate } from './helpers.js';
import { book, ctx, exampleDay, resetAgenda, seed, slots, times } from './agenda-helpers.js';

// Agenda inteligente: mudanças na agenda (duração, cancelamento, bloqueios, folga) e concorrência.
beforeEach(resetAgenda);
afterEach(() => { config.BOOKING_BUFFER_MINUTES = 0; });

describe('agenda: mudanças, regras e concorrência', () => {
  it('7. mudar a duração de um serviço vale para os próximos horários, sem mexer nos já marcados', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const { body: before } = await book('10:00', ['barba']).expect(201);
    expect((await times('barba')).at(-1)).toBe('19:30');
    await request(app).patch('/api/admin/services/barba').set(admin.auth).send({ duration: 50 }).expect(200);
    const list = await slots('barba');
    expect(list.at(-1)).toEqual({ time: '19:10', endTime: '20:00' });
    expect(list.map((s) => s.time)).toContain('10:30'); // o já marcado continua 10:00–10:30
    expect(await prisma.appointment.findUnique({ where: { id: before.id } })).toMatchObject({ endMin: toMin('10:30'), duration: 30 });
    const { body } = await book('10:30', ['barba'], {}, await createUser()).expect(201);
    expect(body).toMatchObject({ duration: 50, endTime: '11:20' });
  });

  it('8. cancelar libera o intervalo para outro cliente', async () => {
    const { body } = await book('10:00', ['cabelo', 'barba']).expect(201);
    const other = await createUser();
    expect(await times('barba')).not.toContain('10:30');
    await book('10:30', ['barba'], {}, other).expect(409);
    await request(app).patch(`/api/appointments/${body.id}/cancel`).set(ctx.client.auth).expect(200);
    expect(await times('barba')).toContain('10:30');
    await book('10:30', ['barba'], {}, other).expect(201);
    await seed('15:00', 30, { status: 'CANCELLED' }); // cancelado (ou de outro dia) nunca bloqueia
    expect(await times('barba')).toContain('15:00');
  });

  it('9. dois clientes reservando períodos que se cruzam ao mesmo tempo: só um entra', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const rs = await Promise.all([book('10:00', ['cabelo', 'barba'], {}, a), book('10:30', ['cabelo', 'barba'], {}, b)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.appointment.count({ where: { date: ctx.date, barberId: 'rafael', status: 'CONFIRMED' } })).toBe(1);
  });

  it('10. trocar barbeiro, data ou serviços muda a disponibilidade', async () => {
    await exampleDay();
    const rafael = await times('cabelo,barba');
    const bruno = await times('cabelo,barba', { barberId: 'bruno' });
    const any = await times('cabelo,barba', { barberId: 'any' });
    expect(rafael).not.toContain('10:00');
    expect(bruno).toContain('10:00');
    expect(any).toContain('10:00'); // sem preferência: vale qualquer barbeiro livre
    const { body } = await book('10:00', ['cabelo', 'barba'], { barberId: 'any' }).expect(201);
    expect(body.barberId).toBe('bruno');
    let offset = 3;
    while (nextOpenDate(offset) === ctx.date) offset++; // na sexta, os dois cairiam na mesma segunda-feira
    const otherDay = await request(app).get('/api/appointments/availability').set(ctx.client.auth)
      .query({ date: nextOpenDate(offset), barberId: 'rafael', serviceIds: 'cabelo,barba' }).then((r) => r.body.map((s) => s.time));
    expect(otherDay).toContain('10:00');
    expect(await times('barba')).not.toEqual(rafael);
  });

  it('11. sem horários para a duração pedida: lista vazia e reserva recusada', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    await request(app).put(`/api/admin/schedule/exceptions/${ctx.date}`).set(admin.auth)
      .send({ closed: false, openTime: '14:00', closeTime: '15:00', reason: 'Meio período' }).expect(200);
    expect(await times('cabelo,barba')).toEqual([]); // 70 min não cabem em 1 h
    expect(await times('pigmentacao')).toEqual(['14:00']);
    await book('14:00', ['cabelo', 'barba']).expect(400);
    const { body: next } = await request(app).get('/api/appointments/next-available').set(ctx.client.auth)
      .query({ barberId: 'rafael', serviceIds: 'cabelo,barba' }).expect(200);
    expect(next.date).not.toBe(ctx.date);
  });

  it('12. bloqueio do barbeiro, intervalo de almoço e folga', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    await request(app).post('/api/barber/blocks').set(barber.auth).send({ date: ctx.date, start: '16:00', end: '17:00' }).expect(201);
    const d = weekday(ctx.date);
    const days = Array.from({ length: 7 }, (_, i) => (i === 0 ? { weekday: 0, open: false }
      : { weekday: i, open: true, openTime: '09:00', closeTime: '20:00', breakStart: i === d ? '12:00' : null, breakEnd: i === d ? '13:00' : null }));
    await request(app).put('/api/admin/schedule/week').set(admin.auth).send({ days }).expect(200);
    const t = await times('cabelo,barba');
    expect(t).toContain('10:50'); // 10:50–12:00 termina no almoço
    expect(t.filter((x) => x > '10:50' && x < '13:00')).toEqual([]);
    expect(t).toContain('13:00');
    expect(t).toContain('14:50'); // termina no bloqueio das 16:00
    expect(t.filter((x) => x > '14:50' && x < '17:00')).toEqual([]);
    expect(t).toContain('17:00');
    await book('11:00', ['cabelo', 'barba']).expect(400); // invade o almoço
    await book('15:00', ['cabelo', 'barba']).expect(409); // invade o bloqueio
    await request(app).put(`/api/admin/schedule/exceptions/${ctx.date}`).set(admin.auth).send({ closed: true, reason: 'Folga' }).expect(200);
    expect(await times('barba')).toEqual([]);
    await book('10:00', ['barba']).expect(400);
  });

  it('margem de preparação configurada separa os atendimentos', async () => {
    config.BOOKING_BUFFER_MINUTES = 10;
    await seed('10:00', 30); // 10:00–10:30
    const t = await times('barba');
    expect(t).not.toContain('10:30');
    expect(t).toContain('10:40');
    expect(t).toContain('09:20'); // 09:20–09:50 + 10 min de margem
    expect(t).not.toContain('09:30');
    await book('10:30', ['barba']).expect(409);
    await book('10:40', ['barba']).expect(201);
  });

  it('recusa um início que não é oferecido pela agenda, mesmo com o período livre', async () => {
    const { body } = await book('10:03', ['barba']).expect(400);
    expect(body.message).toMatch(/horários oferecidos/);
  });
});
