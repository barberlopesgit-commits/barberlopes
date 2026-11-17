import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, fromMin, nowLocal } from '../src/lib/time.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

beforeEach(resetDb);

const book = (u) => request(app).post('/api/appointments').set(u.auth).send({ barberId: 'rafael', serviceIds: ['cabelo'], date: nextOpenDate(), time: '10:00' });
// Move o agendamento para "daqui a N minutos" (o cancelamento não depende do expediente, só do prazo).
async function startsIn(id, minutes) {
  const now = nowLocal();
  const total = now.min + minutes;
  const date = addDays(now.date, Math.floor(total / 1440));
  const startMin = ((total % 1440) + 1440) % 1440;
  await prisma.appointment.update({ where: { id }, data: { date, startMin, endMin: Math.min(startMin + 45, 1440), time: fromMin(startMin) } }); // o atendimento não passa da meia-noite
}
const cancel = (u, id) => request(app).patch(`/api/appointments/${id}/cancel`).set(u.auth);

describe('cancelamento pelo cliente: até 2 horas antes', () => {
  it('com mais de 2 h pode; com menos de 2 h não pode (e a tela já sabe pelo canCancel)', async () => {
    const u = await createUser();
    const { body: a } = await book(u).expect(201);
    await startsIn(a.id, 3 * 60);
    expect((await request(app).get('/api/appointments').set(u.auth)).body[0].canCancel).toBe(true);
    const { body: ok } = await cancel(u, a.id).expect(200);
    expect(ok.status).toBe('cancelled');

    const { body: b } = await book(u).expect(201);
    await startsIn(b.id, 60);
    expect((await request(app).get('/api/appointments').set(u.auth)).body.find((x) => x.id === b.id).canCancel).toBe(false);
    const { body: err } = await cancel(u, b.id).expect(409);
    expect(err.message).toContain('2 horas antes');
    expect((await prisma.appointment.findUnique({ where: { id: b.id } })).status).toBe('CONFIRMED');
  });

  it('conta certo virando o dia (ex.: 23h para um horário de 00h30 = 90 min) e informa o prazo no /api/shop', async () => {
    const u = await createUser();
    const { body: a } = await book(u).expect(201);
    await startsIn(a.id, 90);
    await cancel(u, a.id).expect(409);
    await startsIn(a.id, 121);
    await cancel(u, a.id).expect(200);
    expect((await request(app).get('/api/shop')).body.cancelLimitMinutes).toBe(120);
  });

  it('a barbearia (admin) ainda pode cancelar em cima da hora (ex.: barbeiro doente)', async () => {
    const u = await createUser();
    const { body: a } = await book(u).expect(201);
    await startsIn(a.id, 30);
    await cancel(u, a.id).expect(409);
    const admin = await createUser({ role: 'ADMIN' });
    await request(app).patch(`/api/admin/appointments/${a.id}/cancel`).set(admin.auth).expect(200);
    expect((await prisma.appointment.findUnique({ where: { id: a.id } })).status).toBe('CANCELLED');
  });
});
