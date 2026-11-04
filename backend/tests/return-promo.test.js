import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { sendFollowUps } from '../src/services/reminders.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';

// Promoção da mensagem de retorno: o dono define o percentual; a mensagem dos 15 dias dá o desconto por 7 dias,
// aplicado sozinho no próximo agendamento (comissão e financeiro sobre o valor com desconto).
let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const today = nowLocal().date;
const setPercent = (percent, u = admin) => request(app).put('/api/admin/settings/return-promo').set(u.auth).send({ percent });
const pastCut = (userId) => prisma.appointment.create({ data: { userId, barberId: 'rafael', date: addDays(today, -15), time: '09:00', startMin: 540, endMin: 585, status: 'COMPLETED', priceCents: 5000, duration: 45 } });
const me = () => request(app).get('/api/users/me').set(client.auth).expect(200).then((r) => r.body);
const book = (time = '10:00') => request(app).post('/api/appointments').set(client.auth).send({ serviceIds: ['cabelo', 'barba'], barberId: 'rafael', date: nextOpenDate(), time });

describe('promoção de retorno', () => {
  it('o dono define o percentual (0 a 50) e só ele altera', async () => {
    expect((await request(app).get('/api/admin/settings/return-promo').set(admin.auth).expect(200)).body).toEqual({ percent: 0, days: 7 });
    await setPercent(10, client).expect(403);
    await setPercent(60).expect(400);
    await setPercent(7.5).expect(400);
    expect((await setPercent(10).expect(200)).body).toEqual({ percent: 10, days: 7 });
  });

  it('a mensagem leva o desconto; o próximo agendamento sai com 10% a menos, uma vez só, e a comissão é sobre o valor com desconto', async () => {
    await setPercent(10).expect(200);
    await pastCut(client.user.id);
    await sendFollowUps({ date: today, min: 10 * 60 });
    const [msg] = await prisma.notification.findMany({ where: { userId: client.user.id } });
    expect(msg.message).toContain('ganhe 10% de desconto');
    expect(msg.message).toContain(addDays(today, 7).split('-').reverse().slice(0, 2).join('/'));
    expect((await me()).returnDiscount).toMatchObject({ percent: 10 });

    await setPercent(20).expect(200); // mudar depois não afeta quem já recebeu
    const { body: a } = await book().expect(201);
    expect(a).toMatchObject({ price: 81, discountPct: 10 }); // (50 + 40) - 10%
    expect(a.services.map((s) => s.price)).toEqual([45, 36]);
    expect((await me()).returnDiscount).toBeNull(); // usado

    const { body: b } = await book('15:00').expect(201);
    expect(b).toMatchObject({ price: 90, discountPct: null }); // só uma vez

    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    const done = await completeAsOwner(admin, a.id, 'PIX');
    expect(done).toMatchObject({ toCharge: 81, payment: { amount: 81 } });
    const comm = await prisma.commission.findMany({ where: { appointmentId: a.id } });
    expect(comm.reduce((t, c) => t + c.commissionCents, 0)).toBe(3240); // 40% de 81
  });

  it('cancelou dentro da validade: o desconto volta; vencido não vale; 0% manda só o convite', async () => {
    await setPercent(15).expect(200);
    await pastCut(client.user.id);
    await sendFollowUps({ date: today, min: 10 * 60 });
    const { body: a } = await book().expect(201);
    expect(a.discountPct).toBe(15);
    await request(app).patch(`/api/appointments/${a.id}/cancel`).set(client.auth).expect(200);
    await expect.poll(async () => (await me()).returnDiscount?.percent ?? null).toBe(15);

    await prisma.user.update({ where: { id: client.user.id }, data: { returnDiscountUntil: new Date(Date.now() - 1000) } }); // venceu
    expect((await me()).returnDiscount).toBeNull();
    expect((await book('16:00').expect(201)).body).toMatchObject({ price: 90, discountPct: null });

    const other = await createUser();
    await setPercent(0).expect(200);
    await prisma.appointment.create({ data: { userId: other.user.id, barberId: 'bruno', date: addDays(today, -15), time: '10:00', startMin: 600, endMin: 645, status: 'COMPLETED', priceCents: 5000, duration: 45 } });
    await sendFollowUps({ date: today, min: 10 * 60 });
    const [plain] = await prisma.notification.findMany({ where: { userId: other.user.id } });
    expect(plain.message).toContain('Que tal agendar o próximo?');
    expect(plain.message).not.toContain('desconto');
    expect((await prisma.user.findUnique({ where: { id: other.user.id } })).returnDiscountPct).toBeNull();
  });
});
