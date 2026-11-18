import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';

let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const remove = (id, who = admin) => request(app).delete(`/api/admin/barbers/${id}`).set(who.auth);
const team = () => request(app).get('/api/admin/barbers').set(admin.auth).expect(200).then((r) => r.body);
const publicBarbers = () => request(app).get('/api/barbers').expect(200).then((r) => r.body.map((b) => b.id));
const book = (barberId = 'rafael') => request(app).post('/api/appointments').set(client.auth)
  .send({ serviceIds: ['cabelo'], barberId, date: nextOpenDate(), time: '10:00' }).expect(201).then((r) => r.body);

describe('remover barbeiro da equipe', () => {
  it('sem histórico: apaga de vez e a conta volta a ser de cliente', async () => {
    const worker = await createUser({ role: 'BARBER', barberId: 'bruno' });
    const { body } = await remove('bruno').expect(200);
    expect(body.removed).toBe('deleted');
    expect(await prisma.barber.findUnique({ where: { id: 'bruno' } })).toBeNull();
    expect((await prisma.user.findUnique({ where: { id: worker.user.id } })).role).toBe('CLIENT');
    await request(app).get('/api/barber/agenda').set(worker.auth).expect(401); // sessão de barbeiro encerrada
  });

  it('não remove com horário marcado nem com comissão a pagar', async () => {
    const a = await book();
    expect((await remove('rafael').expect(409)).body.message).toContain('agendamento(s) futuro(s)');
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    await completeAsOwner(admin, a.id, 'PIX');
    expect((await remove('rafael').expect(409)).body.message).toContain('comissão a pagar');
    await remove('rafael', client).expect(403);
  });

  it('com histórico: arquiva, some do agendamento e da equipe, mantém o histórico e pode ser restaurado', async () => {
    const worker = await createUser({ role: 'BARBER', barberId: 'rafael' });
    const a = await book();
    await completeAsOwner(admin, a.id, 'CASH'); // sem regra de comissão: nada a pagar

    const { body } = await remove('rafael').expect(200);
    expect(body.removed).toBe('archived');
    const b = await prisma.barber.findUnique({ where: { id: 'rafael' } });
    expect(b).toMatchObject({ active: false, userId: null });
    expect(b.removedAt).not.toBeNull();
    expect((await prisma.user.findUnique({ where: { id: worker.user.id } })).role).toBe('CLIENT');
    expect(await prisma.appointment.count({ where: { barberId: 'rafael', status: 'COMPLETED' } })).toBe(1); // histórico fica
    expect(await publicBarbers()).not.toContain('rafael');
    expect((await team()).find((x) => x.id === 'rafael').removedAt).not.toBeNull();
    await remove('rafael').expect(404); // já removido
    await request(app).put('/api/admin/barbers/rafael/account').set(admin.auth).send({ email: worker.user.email }).expect(409);

    const { body: restored } = await request(app).post('/api/admin/barbers/rafael/restore').set(admin.auth).expect(200);
    expect(restored).toMatchObject({ removedAt: null, active: false }); // volta inativo: o dono revisa e ativa
    await request(app).post('/api/admin/barbers/rafael/restore').set(admin.auth).expect(404);
  });
});
