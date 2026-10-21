import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

let client, other, barber, admin;
beforeAll(async () => {
  await resetDb();
  client = await createUser();
  other = await createUser();
  barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
  admin = await createUser({ role: 'ADMIN' });
});

describe('permissões', () => {
  it('admin: sem token 401, cliente e barbeiro 403, admin 200', async () => {
    await request(app).get('/api/admin/overview').expect(401);
    await request(app).get('/api/admin/overview').set(client.auth).expect(403);
    await request(app).get('/api/admin/overview').set(barber.auth).expect(403);
    const { body } = await request(app).get('/api/admin/overview').set(admin.auth).expect(200);
    expect(body).toMatchObject({ clients: 2, barbers: 2 });
  });

  it('retorno do Google Agenda continua público (o Google redireciona sem o nosso token)', async () => {
    const r = await request(app).get('/api/barber/google/callback').query({ error: 'access_denied' });
    expect(r.status).toBe(302);
    expect(r.headers.location).toContain('/painel?google=error');
  });

  it('painel do barbeiro: cliente e admin não entram', async () => {
    const q = { date: nextOpenDate() };
    await request(app).get('/api/barber/agenda').query(q).set(client.auth).expect(403);
    await request(app).get('/api/barber/agenda').query(q).set(admin.auth).expect(403);
    await request(app).get('/api/barber/agenda').query(q).set(barber.auth).expect(200);
  });

  it('cliente não cancela nem vê agendamento de outro cliente (IDOR)', async () => {
    const { body: appt } = await request(app).post('/api/appointments').set(client.auth)
      .send({ serviceId: 'cabelo', barberId: 'rafael', date: nextOpenDate(), time: '10:00' }).expect(201);
    const { body: list } = await request(app).get('/api/appointments').set(other.auth).expect(200);
    expect(list).toEqual([]);
    await request(app).patch(`/api/appointments/${appt.id}/cancel`).set(other.auth).expect(404);
    await request(app).patch(`/api/appointments/${appt.id}/cancel`).set(client.auth).expect(200);
  });

  it('barbeiro só altera agendamentos dele', async () => {
    const { body: appt } = await request(app).post('/api/appointments').set(client.auth)
      .send({ serviceId: 'cabelo', barberId: 'bruno', date: nextOpenDate(), time: '11:00' }).expect(201);
    await request(app).patch(`/api/barber/appointments/${appt.id}/status`).set(barber.auth).send({ status: 'completed' }).expect(404);
  });
});
