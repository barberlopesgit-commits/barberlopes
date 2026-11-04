import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

// Pai e filhos: o adulto marca o corte dele e, junto, as crianças. Cada um com o seu barbeiro, no mesmo horário;
// as crianças sempre com quem corta infantil. Também dá para marcar só as crianças.
let client;
beforeEach(async () => {
  await resetDb();
  client = await createUser();
  await prisma.service.create({ data: { id: 'infantil', name: 'Corte infantil', priceCents: 3000, duration: 30, kids: true } });
  await prisma.barber.update({ where: { id: 'bruno' }, data: { kids: true } });
});
const date = () => nextOpenDate();
const q = (extra = {}) => ({ date: date(), serviceIds: 'cabelo', kidsServiceId: 'infantil', kids: 2, ...extra });
const family = (body, u = client) => request(app).post('/api/appointments/family').set(u.auth)
  .send({ serviceIds: ['cabelo'], kidsServiceId: 'infantil', kids: 2, barberId: 'any', kidsBarberId: 'any', date: date(), time: '14:00', ...body });

describe('pai e filhos no mesmo horário', () => {
  it('horários em que o barbeiro infantil e outro barbeiro estão livres juntos; quem está livre para cada um', async () => {
    const other = await createUser();
    await request(app).post('/api/appointments').set(other.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: date(), time: '10:00' }).expect(201);
    const { body: slots } = await request(app).get('/api/appointments/family/availability').set(client.auth).query(q()).expect(200);
    const times = slots.map((s) => s.time);
    expect(times).not.toContain('10:00'); // o Rafael (único outro barbeiro) está ocupado
    expect(slots.find((s) => s.time === '14:00')).toEqual({ time: '14:00', endTime: '14:45', kidsEndTime: '15:00' }); // 45 min o pai; 2 x 30 as crianças
    const { body: who } = await request(app).get('/api/appointments/family/barbers-at').set(client.auth).query(q({ time: '14:00' })).expect(200);
    expect(who.parent.map((b) => b.id).sort()).toEqual(['bruno', 'rafael']);
    expect(who.kids.map((b) => b.id)).toEqual(['bruno']);
  });

  it('cria os dois atendimentos juntos: o pai com o barbeiro dele, as crianças com o infantil', async () => {
    const { body } = await family({ barberId: 'rafael' }).expect(201);
    expect(body.appointments).toEqual([
      expect.objectContaining({ barberId: 'rafael', time: '14:00', serviceName: 'Corte de cabelo', price: 50 }),
      expect.objectContaining({ barberId: 'bruno', time: '14:00', endTime: '15:00', serviceName: '2x Corte infantil', price: 60 }),
    ]);
    // "Sem preferência" para os dois: as crianças ficam com o Bruno e o pai com o Rafael
    const other = await createUser();
    const { body: any } = await family({ time: '16:00' }, other).expect(201);
    expect(any.appointments.map((a) => a.barberId)).toEqual(['rafael', 'bruno']);
  });

  it('o mesmo barbeiro não pode atender os dois no mesmo horário; se uma parte falhar, nada é criado', async () => {
    await family({ barberId: 'bruno', kidsBarberId: 'bruno' }).expect(400);
    await family({ barberId: 'bruno' }).expect(409); // o Bruno é o único infantil: sobra ninguém para as crianças
    const other = await createUser();
    await request(app).post('/api/appointments').set(other.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: date(), time: '14:00' }).expect(201);
    await family({ barberId: 'rafael' }).expect(409);
    expect(await prisma.appointment.count({ where: { userId: client.user.id } })).toBe(0); // as crianças também não ficaram marcadas
  });

  it('só as crianças, sem o pai; o desconto de retorno vai para o atendimento do pai', async () => {
    const { body: kidsOnly } = await family({ serviceIds: [], kids: 3, time: '09:00' }).expect(201);
    expect(kidsOnly.appointments).toEqual([expect.objectContaining({ barberId: 'bruno', serviceName: '3x Corte infantil', price: 90 })]);

    await prisma.user.update({ where: { id: client.user.id }, data: { returnDiscountPct: 10, returnDiscountUntil: new Date(Date.now() + 86400000) } });
    const { body } = await family({ barberId: 'rafael', time: '15:00' }).expect(201);
    expect(body.appointments[0]).toMatchObject({ barberId: 'rafael', price: 45, discountPct: 10 });
    expect(body.appointments[1]).toMatchObject({ barberId: 'bruno', price: 60, discountPct: null });
  });

  it('valida: serviço infantil e quantidade; o adulto não leva o infantil na lista dele', async () => {
    await family({ kids: 6 }).expect(400);
    await family({ kidsServiceId: 'barba' }).expect(400);
    await family({ serviceIds: ['cabelo', 'infantil'] }).expect(400);
    await request(app).post('/api/appointments/family').send({}).expect(401);
  });
});
