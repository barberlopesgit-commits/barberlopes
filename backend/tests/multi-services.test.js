import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, nextOpenDate, resetDb } from './helpers.js';

beforeEach(resetDb);
const book = (u, body) => request(app).post('/api/appointments').set(u.auth).send({ barberId: 'rafael', time: '10:00', ...body });

describe('vários serviços no mesmo agendamento', () => {
  it('soma preço e duração, guarda cada serviço e devolve todos na resposta', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    const { body } = await book(c, { date, serviceIds: ['cabelo', 'barba', 'sobrancelha'] }).expect(201);
    expect(body).toMatchObject({ price: 110, duration: 90, time: '10:00', endTime: '11:30', serviceName: 'Corte de cabelo + Barba + Sobrancelha' });
    expect(body.services).toEqual([
      { id: 'cabelo', name: 'Corte de cabelo', price: 50, duration: 45, qty: 1, extra: false },
      { id: 'barba', name: 'Barba', price: 40, duration: 30, qty: 1, extra: false },
      { id: 'sobrancelha', name: 'Sobrancelha', price: 20, duration: 15, qty: 1, extra: false },
    ]);
    const saved = await prisma.appointmentService.findMany({ where: { appointmentId: body.id }, orderBy: { sortOrder: 'asc' } });
    expect(saved.map((s) => s.serviceId)).toEqual(['cabelo', 'barba', 'sobrancelha']);
    // Aparece igual na lista do cliente e na agenda do barbeiro.
    const { body: mine } = await request(app).get('/api/appointments').set(c.auth);
    expect(mine[0].services).toHaveLength(3);
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    const { body: agenda } = await request(app).get('/api/barber/agenda').set(barber.auth).query({ date });
    expect(agenda.appointments[0]).toMatchObject({ serviceName: 'Corte de cabelo + Barba + Sobrancelha', endTime: '11:30' });
  });

  it('a disponibilidade considera a duração total: o período inteiro precisa estar livre', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const date = nextOpenDate();
    await book(a, { date, time: '11:00', serviceIds: ['barba'] }).expect(201); // 11:00–11:30
    const { body: slots } = await request(app).get('/api/appointments/availability').set(b.auth)
      .query({ date, barberId: 'rafael', serviceIds: 'cabelo,barba' }); // 75 min
    const at = (t) => slots.some((s) => s.time === t);
    expect(at('09:45')).toBe(true); // 09:45–11:00 encosta, não cruza
    expect(at('10:00')).toBe(false); // 10:00–11:15 cruzaria
    expect(at('11:30')).toBe(true);
    expect(slots.at(-1).time).toBe('18:45'); // último início que termina até 20:00
    await book(b, { date, time: '10:00', serviceIds: ['cabelo', 'barba'] }).expect(409);
    await book(b, { date, time: '09:45', serviceIds: ['cabelo', 'barba'] }).expect(201);
  });

  it('reservas simultâneas com inícios diferentes que se cruzam: só uma entra', async () => {
    const users = await Promise.all([createUser(), createUser(), createUser(), createUser()]);
    const date = nextOpenDate();
    const times = ['10:00', '10:20', '10:30', '11:00'];
    const rs = await Promise.all(users.map((u, i) => book(u, { date, time: times[i], serviceIds: ['cabelo', 'barba'] }))); // 75 min cada
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
  });

  it('o banco recusa sobreposição mesmo se a aplicação falhar (constraint EXCLUDE)', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    await book(c, { date, serviceIds: ['cabelo'] }).expect(201); // 10:00–10:45
    const insert = (start, end, status = 'CONFIRMED') => prisma.$executeRaw`
      INSERT INTO "Appointment" ("id","userId","barberId","date","time","startMin","endMin","status","priceCents","duration")
      VALUES (${`raw${start}${status}`}, ${c.user.id}, 'rafael', ${date}, '10:30', ${start}, ${end}, ${status}::"AppointmentStatus", 0, ${end - start})`;
    await expect(insert(630, 660)).rejects.toThrow(/Appointment_no_overlap|23P01|exclusion/i);
    await expect(insert(630, 660, 'CANCELLED')).resolves.toBe(1); // cancelado não ocupa
    await expect(insert(645, 690)).resolves.toBe(1); // 10:45 encosta, não cruza
  });

  it('valida a lista de serviços', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    await book(c, { date, serviceIds: [] }).expect(400);
    await book(c, { date, serviceIds: ['cabelo', 'x1', 'x2', 'x3', 'x4', 'x5'] }).expect(400);
    await book(c, { date, serviceIds: ['cabelo', 'antigo'] }).expect(404); // desativado
    await book(c, { date, serviceIds: ['nao-existe'] }).expect(404);
    const { body } = await book(c, { date, serviceIds: ['barba', 'barba'] }).expect(201); // repetido conta uma vez
    expect(body.services).toHaveLength(1);
  });

  it('o mesmo cliente não marca dois atendimentos que se cruzam, nem com barbeiros diferentes', async () => {
    const c = await createUser();
    const date = nextOpenDate();
    await book(c, { date, serviceIds: ['cabelo', 'barba'] }).expect(201); // 10:00–11:15 com Rafael
    await book(c, { date, time: '11:00', barberId: 'bruno', serviceIds: ['barba'] }).expect(409);
    await book(c, { date, time: '11:20', barberId: 'bruno', serviceIds: ['barba'] }).expect(201);
  });
});
