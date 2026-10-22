import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { createUser, resetDb } from './helpers.js';
import { makeEvent, newAdmin, registerAs } from './registrations-helpers.js';

// Arquivo próprio: o limite de inscrições por minuto vale por arquivo de teste.
let admin;
beforeEach(async () => { await resetDb(); testPayments().calls.length = 0; admin = await newAdmin(); });

describe('inscrição em evento: fechadas, edição e permissões', () => {
  it('inscrições fechadas, evento passado ou rascunho: recusa; valor pago abaixo de R$ 5 não é aceito no cadastro', async () => {
    const u = await createUser();
    const closed = await makeEvent(admin, { registrationOpen: false });
    await registerAs(u, closed.id).expect(409);
    const past = await makeEvent(admin, { date: addDays(nowLocal().date, -1) });
    await registerAs(u, past.id).expect(409);
    const draft = await makeEvent(admin, { status: 'draft' });
    await registerAs(u, draft.id).expect(409);
    await request(app).post('/api/admin/events').set(admin.auth)
      .send({ title: 'Barato demais', date: addDays(nowLocal().date, 5), startTime: '19:00', location: 'X', fee: 3 }).expect(400);
    // limite de vagas não pode ficar abaixo das já ocupadas
    const e = await makeEvent(admin, { capacity: 5 });
    await registerAs(u, e.id).expect(201);
    await registerAs(await createUser(), e.id).expect(201);
    await request(app).patch(`/api/admin/events/${e.id}`).set(admin.auth).send({ capacity: 1 }).expect(409);
    // editar só o título não muda valor nem vagas
    const { body: ed } = await request(app).patch(`/api/admin/events/${e.id}`).set(admin.auth).send({ title: 'Novo título' }).expect(200);
    expect(ed).toMatchObject({ capacity: 5, fee: 0, registrationOpen: true, seatsTaken: 2 });
  });

  it('permissões: só logado se inscreve; cada um vê só as suas; lista de inscritos só para admin', async () => {
    const e = await makeEvent(admin);
    await request(app).post(`/api/events/${e.id}/registrations`).send({}).expect(401);
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const { body: r } = await registerAs(a, e.id).expect(201);
    await request(app).get(`/api/event-registrations/${r.id}`).set(b.auth).expect(404);
    await request(app).post(`/api/event-registrations/${r.id}/cancel`).set(b.auth).expect(404);
    expect((await request(app).get('/api/event-registrations').set(b.auth).expect(200)).body).toHaveLength(0);
    await request(app).get(`/api/admin/events/${e.id}/registrations`).set(a.auth).expect(403);
    await request(app).post(`/api/admin/event-registrations/${r.id}/cancel`).set(a.auth).expect(403);
    const { body: list } = await request(app).get(`/api/admin/events/${e.id}/registrations`).set(admin.auth).expect(200);
    expect(list.totals).toMatchObject({ confirmed: 1, pending: 0 });
    expect(list.registrations[0]).toMatchObject({ participantName: 'Fulano de Tal', customer: { email: a.user.email } });
    // evento com inscrições não é excluído
    await request(app).patch(`/api/admin/events/${e.id}`).set(admin.auth).send({ status: 'draft' }).expect(200);
    await request(app).delete(`/api/admin/events/${e.id}`).set(admin.auth).expect(409);
  });
});
