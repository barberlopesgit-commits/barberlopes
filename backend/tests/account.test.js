import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { sendFollowUps, FOLLOW_UP_DAYS } from '../src/services/reminders.js';
import { hashPassword } from '../src/lib/crypto.js';
import { bringToToday, completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';
import { createPlan, subscribeAs } from './vip-helpers.js';
import { makeEvent, registerAs } from './registrations-helpers.js';
import { RETURN_DISCOUNT, setSetting } from '../src/services/settings.js';

let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
  await prisma.user.update({ where: { id: client.user.id }, data: { passwordHash: await hashPassword('senha-certa-123'), phone: '5511988887777', name: 'Fulano de Tal' } });
});
const book = (time, date = nextOpenDate()) => request(app).post('/api/appointments').set(client.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date, time }).expect(201).then((r) => r.body);
const remove = (body, who = client) => request(app).post('/api/users/me/delete').set(who.auth).send(body);
const valid = { confirm: 'EXCLUIR', password: 'senha-certa-123' };

describe('mensagem de retorno', () => {
  it('o cliente desliga no perfil e deixa de receber, sem ganhar desconto; religa e volta a receber', async () => {
    const { body } = await request(app).put('/api/users/me').set(client.auth).send({ returnMessages: false }).expect(200);
    expect(body.returnMessages).toBe(false);

    const a = await book('10:00');
    await bringToToday(a.id);
    await completeAsOwner(admin, a.id, 'PIX');
    const now = { ...nowLocal(), min: 10 * 60 };
    await prisma.appointment.update({ where: { id: a.id }, data: { date: addDays(now.date, -FOLLOW_UP_DAYS) } });
    await setSetting(RETURN_DISCOUNT, 10);
    const sent = () => prisma.notification.count({ where: { userId: client.user.id, message: { contains: 'agendar' } } });
    const before = await sent();

    await sendFollowUps(now);
    expect(await sent()).toBe(before);
    expect((await prisma.user.findUnique({ where: { id: client.user.id } })).returnDiscountPct).toBeNull();

    await request(app).put('/api/users/me').set(client.auth).send({ returnMessages: true }).expect(200);
    await sendFollowUps(now);
    expect(await sent()).toBeGreaterThan(before);
  });
});

describe('excluir conta', () => {
  it('pede confirmação e a senha certa; barbeiro e administrador não excluem por aqui', async () => {
    await remove({ password: 'senha-certa-123' }).expect(400);
    await remove({ confirm: 'EXCLUIR' }).expect(400);
    await remove({ confirm: 'EXCLUIR', password: 'errada-12345' }).expect(400);
    await remove(valid, admin).expect(403);
    await request(app).post('/api/users/me/delete').send(valid).expect(401);
    expect((await prisma.user.findUnique({ where: { id: client.user.id } })).deletedAt).toBeNull();
  });

  it('não exclui com horário marcado ou atendimento a pagar', async () => {
    const a = await book('10:00');
    expect((await remove(valid).expect(409)).body.message).toContain('agendamentos marcados');
    await bringToToday(a.id);
    await request(app).post(`/api/admin/appointments/${a.id}/complete`).set(admin.auth).send({}).expect(200);
    expect((await remove(valid).expect(409)).body.message).toContain('aguardando pagamento');
    await completeAsOwner(admin, a.id, 'PIX');
    await remove(valid).expect(200);
  });

  it('remove os dados pessoais, encerra a sessão e mantém o histórico financeiro sem identificar a pessoa', async () => {
    const a = await book('10:00');
    await bringToToday(a.id);
    await completeAsOwner(admin, a.id, 'PIX');
    const entry = () => prisma.financialEntry.findUnique({ where: { sourceType_sourceId: { sourceType: 'appointment', sourceId: a.id } } });
    expect((await entry()).description).toContain('Fulano de Tal');
    const { email } = client.user;

    await remove(valid).expect(200);

    const u = await prisma.user.findUnique({ where: { id: client.user.id } });
    expect(u).toMatchObject({ name: 'Cliente removido', phone: null, passwordHash: null, avatarUrl: null, asaasCustomerId: null, returnMessages: false });
    expect(u.email).not.toBe(email);
    expect(u.deletedAt).not.toBeNull();
    expect(await prisma.notification.count({ where: { userId: u.id } })).toBe(0);

    const kept = await entry();
    expect(kept).toMatchObject({ amountCents: 5000, status: 'SETTLED', method: 'PIX' });
    expect(kept.description).toContain('Cliente removido');
    expect(kept.description).not.toContain('Fulano');
    expect(await prisma.appointment.count({ where: { id: a.id } })).toBe(1);

    await request(app).get('/api/users/me').set(client.auth).expect(401); // sessão encerrada
    await request(app).post('/api/auth/login').send({ email, password: 'senha-certa-123' }).expect(401);
    const { body: clients } = await request(app).get('/api/admin/clients').set(admin.auth).expect(200);
    expect(JSON.stringify(clients)).not.toContain(u.id); // some da lista de clientes
    await request(app).get(`/api/admin/clients/${u.id}`).set(admin.auth).expect(404);
    await request(app).post('/api/auth/register').send({ name: 'Fulano Novo', email, phone: '11988887777', password: 'outra-senha-123' }).expect(201); // o e-mail fica livre
  });

  it('não exclui com plano, pedido ou inscrição em andamento; depois apaga os dados deles e mantém os valores', async () => {
    const { body: plan } = await createPlan(admin).expect(201);
    await subscribeAs(client, plan.id).expect(201);
    expect((await remove(valid).expect(409)).body.message).toContain('plano VIP');
    await prisma.subscription.updateMany({ where: { userId: client.user.id }, data: { status: 'CANCELLED' } });

    const p = await makeProduct({ stock: 2, price: 30 });
    const { body: order } = await checkoutAs(client, { items: [{ variantId: p.variantId, qty: 1 }] }).expect(201);
    expect((await remove(valid).expect(409)).body.message).toContain('pedidos');
    Object.assign(await providerPayment(order.id), { status: 'RECEIVED', billingType: 'PIX', netValue: 28.01 });
    await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(p.admin.auth).expect(200);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'DELIVERED' } });

    const e = await makeEvent(admin);
    await registerAs(client, e.id, { participantName: 'Apelido Secreto', artistName: 'MC Secreto', phone: '11988887777', notes: 'nota pessoal' }).expect(201);
    expect((await remove(valid).expect(409)).body.message).toContain('inscrições');
    const past = addDays(nowLocal().date, -1);
    await prisma.event.update({ where: { id: e.id }, data: { date: past } });

    await remove(valid).expect(200);

    const entry = await prisma.financialEntry.findFirst({ where: { activity: 'STORE' } });
    expect(entry.amountCents).toBe(3000);
    expect(entry.description).toContain('Cliente removido');
    expect(entry.description).not.toContain('Fulano');
    expect(await prisma.eventRegistration.findFirst({ where: { userId: client.user.id } })).toMatchObject({ participantName: 'Cliente removido', artistName: null, phone: '', notes: null });
    expect((await prisma.user.findUnique({ where: { id: client.user.id } })).asaasCustomerId).toBeNull();
  });

  it('conta só com login do Google exclui sem senha', async () => {
    await prisma.user.update({ where: { id: client.user.id }, data: { passwordHash: null } });
    await prisma.socialAccount.create({ data: { provider: 'google', providerId: 'g-1', userId: client.user.id } });
    await remove({ confirm: 'EXCLUIR' }).expect(200);
    expect(await prisma.socialAccount.count({ where: { userId: client.user.id } })).toBe(0);
  });
});
