import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';
import { nowLocal } from '../src/lib/time.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';

let admin, client;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const as = (u) => ({
  get: (p, q) => request(app).get(`/api${p}`).query(q ?? {}).set(u.auth),
  post: (p, b) => request(app).post(`/api${p}`).set(u.auth).send(b),
  patch: (p, b) => request(app).patch(`/api${p}`).set(u.auth).send(b),
  put: (p, b) => request(app).put(`/api${p}`).set(u.auth).send(b),
  del: (p) => request(app).delete(`/api${p}`).set(u.auth),
});
const book = (u, body) => request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: '10:00', ...body });

describe('admin: serviços', () => {
  it('cria com id legível, muda preço só para novos agendamentos, desativa em vez de excluir', async () => {
    await as(client).post('/admin/services', { name: 'Pigmentação', price: 60, duration: 30 }).expect(403);
    const { body: s } = await as(admin).post('/admin/services', { name: 'Pigmentação de Barba', price: 60, duration: 30 }).expect(201);
    expect(s).toMatchObject({ id: 'pigmentacao-de-barba', price: 60, duration: 30, active: true });
    await as(admin).post('/admin/services', { name: 'X', price: 10, duration: 7 }).expect(400); // múltiplos de 5
    const { body: before } = await book(client, { serviceIds: ['cabelo'] }).expect(201);
    await as(admin).patch('/admin/services/cabelo', { price: 65 }).expect(200);
    const { body: after } = await book(client, { serviceIds: ['cabelo'], time: '14:00' }).expect(201);
    expect([before.price, after.price]).toEqual([50, 65]); // o já marcado guarda o valor da reserva
    await as(admin).patch(`/admin/services/${s.id}`, { active: false }).expect(200);
    const { body: pub } = await request(app).get('/api/services');
    expect(pub.map((x) => x.id)).not.toContain(s.id);
  });
});

describe('admin: equipe', () => {
  it('cadastra barbeiro, liga e desliga a conta (acesso ao painel segue o vínculo), não desativa com agenda futura', async () => {
    const { body: b } = await as(admin).post('/admin/barbers', { name: 'Diego Souza', specialty: 'Cortes modernos', whatsapp: '(11) 98888-1111' }).expect(201);
    expect(b).toMatchObject({ id: 'diego-souza', whatsapp: '11988881111', account: null, active: true });
    const worker = await createUser();
    await as(admin).put(`/admin/barbers/${b.id}/account`, { email: admin.user.email }).expect(409); // admin não vira barbeiro
    await as(admin).put(`/admin/barbers/${b.id}/account`, { email: 'nao@existe.com' }).expect(404);
    const { body: linked } = await as(admin).put(`/admin/barbers/${b.id}/account`, { email: worker.user.email }).expect(200);
    expect(linked.account.email).toBe(worker.user.email);
    expect((await prisma.user.findUnique({ where: { id: worker.user.id } })).role).toBe('BARBER');
    await as(worker).get('/barber/agenda', { date: nextOpenDate() }).expect(200);

    await book(client, { barberId: b.id }).expect(201);
    await as(admin).patch(`/admin/barbers/${b.id}`, { active: false }).expect(409);
    await as(admin).del(`/admin/barbers/${b.id}/account`).expect(200);
    await as(worker).get('/barber/agenda', { date: nextOpenDate() }).expect(401); // sessão antiga derrubada
    expect((await prisma.user.findUnique({ where: { id: worker.user.id } })).role).toBe('CLIENT');
    const { body: list } = await as(admin).get('/admin/barbers').expect(200);
    expect(list.find((x) => x.id === b.id).futureAppointments).toBe(1);
    // outros arquivos de teste contam com só rafael e bruno ativos
    await prisma.appointment.updateMany({ where: { barberId: b.id }, data: { status: 'CANCELLED' } });
    await as(admin).patch(`/admin/barbers/${b.id}`, { active: false }).expect(200);
  });
});

describe('admin: clientes, agenda geral e visão geral', () => {
  it('busca clientes por nome, e-mail ou celular, com visitas e compras', async () => {
    const { body: a } = await book(client).expect(201);
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    await bringToToday(a.id); // concluir só a partir do dia do atendimento
    await request(app).patch(`/api/barber/appointments/${a.id}/status`).set(barber.auth).send({ status: 'completed' }).expect(200);
    const { body } = await as(admin).get('/admin/clients', { q: client.user.name }).expect(200);
    expect(body.clients).toEqual([expect.objectContaining({ id: client.user.id, visits: 1, lastVisit: nowLocal().date })]);
    expect((await as(admin).get('/admin/clients', { q: '98888' })).body.total).toBeGreaterThanOrEqual(1); // celular
    const { body: detail } = await as(admin).get(`/admin/clients/${client.user.id}`).expect(200);
    expect(detail.appointments).toHaveLength(1);
    await as(client).get('/admin/clients').expect(403);
  });

  it('agenda geral do dia com filtro e cancelamento pela barbearia', async () => {
    const date = nextOpenDate();
    const { body: a } = await book(client, { date }).expect(201);
    await book(client, { date, time: '15:00', barberId: 'bruno' }).expect(201);
    const { body } = await as(admin).get('/admin/appointments', { from: date, to: date }).expect(200);
    expect(body.appointments).toHaveLength(2);
    expect((await as(admin).get('/admin/appointments', { from: date, barberId: 'rafael' })).body.appointments).toHaveLength(1);
    const { body: c } = await as(admin).patch(`/admin/appointments/${a.id}/cancel`).expect(200);
    expect(c.status).toBe('cancelled');
    await as(admin).patch(`/admin/appointments/${a.id}/cancel`).expect(409);
  });

  it('visão geral consolida os módulos e lista o que precisa de atenção', async () => {
    const { variantId } = await makeProduct({ stock: 2, price: 30 });
    const { body: order } = await checkoutAs(client, { items: [{ variantId, qty: 2 }] }).expect(201); // esgota a variação
    (await providerPayment(order.id)).status = 'RECEIVED';
    await request(app).post(`/api/store/orders/${order.id}/refresh`).set(client.auth).expect(200);
    const { body } = await as(admin).get('/admin/overview').expect(200);
    expect(body).toMatchObject({ clients: 1, orders: { toSeparate: 1 }, stock: { out: 1 }, finance: { grossRevenue: 60, received: 60 } });
    expect(body.attention.map((a) => a.area)).toEqual(expect.arrayContaining(['orders', 'store']));
  });
});

describe('admin: permissões', () => {
  it('promove outra conta a admin, não tira o próprio acesso, rebaixar derruba a sessão', async () => {
    const other = await createUser();
    await as(client).post('/admin/team/admins', { email: other.user.email }).expect(403);
    await as(admin).post('/admin/team/admins', { email: other.user.email }).expect(201);
    await as(other).get('/admin/overview').expect(200);
    const { body: admins } = await as(admin).get('/admin/team/admins').expect(200);
    expect(admins.find((a) => a.you).id).toBe(admin.user.id);
    await as(admin).del(`/admin/team/admins/${admin.user.id}`).expect(409);
    await as(admin).del(`/admin/team/admins/${other.user.id}`).expect(204);
    await as(other).get('/admin/overview').expect(401);
    const barber = await createUser({ role: 'BARBER', barberId: 'bruno' });
    await as(admin).post('/admin/team/admins', { email: barber.user.email }).expect(409);
  });
});
