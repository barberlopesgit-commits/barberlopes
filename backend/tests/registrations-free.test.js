import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { makeEvent, newAdmin, registerAs, seatsOf } from './registrations-helpers.js';

let admin;
beforeEach(async () => { await resetDb(); testPayments().calls.length = 0; admin = await newAdmin(); });

describe('inscrição em evento: regras gerais', () => {
  it('gratuita confirma na hora, sem cobrança; não deixa a mesma pessoa se inscrever duas vezes', async () => {
    const e = await makeEvent(admin, { capacity: 2 });
    const u = await createUser();
    const { body: r } = await registerAs(u, e.id, { artistName: 'MC Teste' }).expect(201);
    expect(r).toMatchObject({ status: 'confirmed', amount: 0, artistName: 'MC Teste', payment: null });
    expect(testPayments().calls.some(([c]) => c === 'createPayment')).toBe(false);
    expect(await seatsOf(e.id)).toBe(1);
    const dup = await registerAs(u, e.id).expect(409);
    expect(dup.body.registration.id).toBe(r.id); // a tela leva para a inscrição que já existe
    expect(await seatsOf(e.id)).toBe(1);
    await expect.poll(() => prisma.notification.count({ where: { userId: u.user.id, message: { contains: 'confirmada' } } })).toBe(1);
  });

  it('respeita o limite de vagas, inclusive com pedidos ao mesmo tempo; cancelar devolve a vaga', async () => {
    const e = await makeEvent(admin, { capacity: 2 });
    const users = await Promise.all([createUser(), createUser(), createUser(), createUser()]);
    const res = await Promise.all(users.map((u) => registerAs(u, e.id)));
    expect(res.filter((r) => r.status === 201)).toHaveLength(2);
    expect(res.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await seatsOf(e.id)).toBe(2);
    const { body: pub } = await request(app).get('/api/events').expect(200);
    expect(pub.upcoming[0]).toMatchObject({ registration: 'full', spotsLeft: 0, capacity: 2 });

    const winner = users[res.findIndex((r) => r.status === 201)];
    const regId = res.find((r) => r.status === 201).body.id;
    await request(app).post(`/api/event-registrations/${regId}/cancel`).set(winner.auth).expect(200);
    expect(await seatsOf(e.id)).toBe(1);
    const { body: again } = await request(app).get('/api/events').expect(200);
    expect(again.upcoming[0]).toMatchObject({ registration: 'open', spotsLeft: 1 });
  });

});
