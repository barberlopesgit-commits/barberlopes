import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { createUser, resetDb } from './helpers.js';

// Parte 4: corte lançado no balcão (inclusive barbeiro fora do agendamento online) e inscrição em evento paga no balcão.
let admin, barber, client;
const today = () => nowLocal().date;
beforeEach(async () => {
  await resetDb();
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
  await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
  await prisma.barber.update({ where: { id: 'bruno' }, data: { onlineBooking: false } }); // fora do agendamento online
});
const walkIn = (body, who = admin) => request(app).post('/api/admin/walk-in').set(who.auth).send({ userId: client.user.id, barberId: 'bruno', serviceIds: ['cabelo'], time: '10:00', ...body });
const sell = (body) => request(app).post('/api/admin/sales').set(admin.auth).send({ userId: client.user.id, method: 'PIX', ...body });

describe('Corte no balcão', () => {
  it('barbeiro fora do agendamento: atendimento concluído, receita paga e a comissão dele pela regra', async () => {
    const { body } = await walkIn({ serviceIds: ['cabelo', 'barba'], method: 'CASH' }).expect(201);
    expect(body).toMatchObject({ status: 'completed', barberId: 'bruno', date: today(), time: '10:00', endTime: '11:15', toCharge: 90, payment: { status: 'settled', method: 'CASH', amount: 90 } });
    const comms = await prisma.commission.findMany({ where: { barberId: 'bruno' } });
    expect(comms.reduce((t, c) => t + c.commissionCents, 0)).toBe(3600); // 40% de 90
    expect((await prisma.appointment.findUnique({ where: { id: body.id } })).createdById).toBe(admin.user.id);
  });

  it('junto com itens vendidos; sem estoque, nada fica gravado (nem o corte)', async () => {
    const { body } = await walkIn({ method: 'PIX', items: [{ kind: 'custom', description: 'Doce', qty: 2, unitPrice: 5, sellerBarberId: 'bruno', commissionPct: 10 }] }).expect(201);
    expect(body.sale.items[0]).toMatchObject({ description: 'Doce', total: 10 });
    const p = await prisma.product.create({ data: { name: 'Pomada', category: 'Cuidados', priceCents: 3000, status: 'ACTIVE', variants: { create: [{ size: 'Único', color: 'Preto', stock: 0 }] } }, include: { variants: true } });
    await walkIn({ time: '12:00', method: 'PIX', items: [{ kind: 'product', variantId: p.variants[0].id, qty: 1 }] }).expect(409);
    expect(await prisma.appointment.count({ where: { time: '12:00' } })).toBe(0);
  });

  it('cliente VIP: a prévia mostra o que o plano cobre e o corte no balcão desconta', async () => {
    const plan = await prisma.vipPlan.create({ data: { name: 'VIP Barba', priceCents: 9000, status: 'ACTIVE', services: { create: [{ serviceId: 'barba', quantityPerCycle: 4 }] } } });
    await sell({ items: [{ kind: 'vip', planId: plan.id }] }).expect(201);
    const { body: prev } = await request(app).post('/api/admin/walk-in/preview').set(admin.auth).send({ userId: client.user.id, serviceIds: ['cabelo', 'barba'] }).expect(200);
    expect(prev).toMatchObject({ covered: 40, vip: { planName: 'VIP Barba', state: 'active', services: { barba: 'covered' } } });
    const { body } = await walkIn({ serviceIds: ['cabelo', 'barba'], method: 'PIX' }).expect(201);
    expect(body).toMatchObject({ vipCovered: 40, toCharge: 50, payment: { amount: 50 } });
  });

  it('mesmo barbeiro no mesmo horário: 409; data futura: 400; só o admin', async () => {
    await walkIn({ method: 'PIX' }).expect(201);
    expect((await walkIn({ time: '10:30', method: 'PIX' }).expect(409)).body.message).toMatch(/Bruno já tem um atendimento/);
    await walkIn({ date: addDays(today(), 1) }).expect(400);
    await walkIn({}, barber).expect(403);
  });
});

describe('Inscrição em evento paga no balcão', () => {
  let event;
  beforeEach(async () => {
    event = await prisma.event.create({ data: { title: 'Batalha de MCs', date: addDays(today(), 5), startTime: '19:00', location: 'Barbearia', status: 'PUBLISHED', registrationOpen: false, feeCents: 2000, capacity: 1 } });
  });

  it('confirma na hora, segura a vaga, lança em Eventos e dá comissão de venda', async () => {
    const { body } = await sell({ items: [{ kind: 'event', eventId: event.id, artistName: 'MC Teste', sellerBarberId: 'rafael', commissionPct: 10 }] }).expect(201);
    expect(body.items[0]).toMatchObject({ kind: 'event', total: 20 });
    expect(body.items[0].description).toMatch(/^Inscrição nº \d+ · Batalha de MCs$/);
    const reg = await prisma.eventRegistration.findFirst({ include: { payments: true } });
    expect(reg).toMatchObject({ status: 'CONFIRMED', amountCents: 2000, artistName: 'MC Teste', userId: client.user.id });
    expect(reg.payments[0]).toMatchObject({ provider: 'balcao', status: 'APPROVED', billingType: 'PIX' });
    expect((await prisma.event.findUnique({ where: { id: event.id } })).seatsTaken).toBe(1);
    expect(await prisma.financialEntry.findFirst({ where: { activity: 'EVENTS' } })).toMatchObject({ amountCents: 2000, status: 'SETTLED', method: 'PIX' });
    expect(await prisma.financialEntry.count({ where: { activity: 'STORE' } })).toBe(0);
    expect((await prisma.commission.findFirst({ where: { barberId: 'rafael' } })).commissionCents).toBe(200);

    // sem vaga e inscrição repetida
    const other = await createUser();
    await request(app).post('/api/admin/sales').set(admin.auth).send({ userId: other.user.id, method: 'PIX', items: [{ kind: 'event', eventId: event.id }] }).expect(409);
    await prisma.event.update({ where: { id: event.id }, data: { capacity: 5 } });
    await sell({ items: [{ kind: 'event', eventId: event.id }] }).expect(409);
    expect(await prisma.sale.count()).toBe(1); // as recusadas não gravaram nada
  });

  it('estorno no balcão: devolve a vaga e cancela o lançamento, sem chamar o Asaas', async () => {
    await sell({ items: [{ kind: 'event', eventId: event.id }] }).expect(201);
    const reg = await prisma.eventRegistration.findFirst();
    const { body } = await request(app).post(`/api/admin/event-registrations/${reg.id}/refund`).set(admin.auth).expect(200);
    expect(body).toMatchObject({ status: 'refunded', payment: { status: 'refunded', inPerson: true } });
    expect((await prisma.event.findUnique({ where: { id: event.id } })).seatsTaken).toBe(0);
    expect((await prisma.financialEntry.findFirst({ where: { activity: 'EVENTS' } })).status).toBe('CANCELLED');
  });

  it('sem cliente: 400; evento passado: 409', async () => {
    await request(app).post('/api/admin/sales').set(admin.auth).send({ userId: null, customerName: 'Fulano', method: 'PIX', items: [{ kind: 'event', eventId: event.id }] }).expect(400);
    await prisma.event.update({ where: { id: event.id }, data: { date: addDays(today(), -1) } });
    await sell({ items: [{ kind: 'event', eventId: event.id }] }).expect(409);
  });
});
