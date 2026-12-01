import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { applyCoupon } from '../src/services/coupons.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';

let admin, barber, client;
beforeEach(async () => {
  await resetDb();
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
});
const coupon = (body) => request(app).post('/api/admin/coupons').set(admin.auth).send(body);
let slot = 9 * 60;
const nextTime = () => { slot += 60; return `${String(Math.floor(slot / 60)).padStart(2, '0')}:00`; };
const book = (who, extra = {}) => request(app).post('/api/appointments').set(who.auth)
  .send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: nextTime(), ...extra });
beforeEach(() => { slot = 9 * 60; });

describe('cupons: cadastro pelo administrador', () => {
  it('cria em % ou em R$, com código em maiúsculas; valida os dados; só o administrador', async () => {
    const { body: pct } = await coupon({ code: ' primeiroCorte ', kind: 'percent', value: 50 }).expect(201);
    expect(pct).toMatchObject({ code: 'PRIMEIROCORTE', kind: 'percent', value: 50, active: true, uses: 0, maxUses: null, validUntil: null });
    const { body: amt } = await coupon({ code: 'VARANDAS', kind: 'amount', value: 15, maxUses: 10, validUntil: addDays(nowLocal().date, 30) }).expect(201);
    expect(amt).toMatchObject({ code: 'VARANDAS', kind: 'amount', value: 15, maxUses: 10 });
    expect((await prisma.coupon.findUnique({ where: { code: 'VARANDAS' } })).value).toBe(1500); // guardado em centavos

    await coupon({ code: 'primeirocorte', kind: 'percent', value: 10 }).expect(409);
    await coupon({ code: 'COM ESPACO', kind: 'percent', value: 10 }).expect(400);
    await coupon({ code: 'DEMAIS', kind: 'percent', value: 101 }).expect(400);
    await coupon({ code: 'VELHO', kind: 'percent', value: 10, validUntil: addDays(nowLocal().date, -1) }).expect(400);
    await request(app).post('/api/admin/coupons').set(barber.auth).send({ code: 'X1X', kind: 'percent', value: 10 }).expect(403);
    await request(app).get('/api/admin/coupons').set(client.auth).expect(403);
  });

  it('desativa e apaga só o que nunca foi usado', async () => {
    const { body: c } = await coupon({ code: 'TESTE10', kind: 'percent', value: 10 }).expect(201);
    await book(client, { couponCode: 'teste10' }).expect(201);
    await request(app).delete(`/api/admin/coupons/${c.id}`).set(admin.auth).expect(409);
    const { body } = await request(app).patch(`/api/admin/coupons/${c.id}`).set(admin.auth).send({ active: false }).expect(200);
    expect(body).toMatchObject({ active: false, uses: 1 });
    const { body: unused } = await coupon({ code: 'NUNCA', kind: 'percent', value: 10 }).expect(201);
    await request(app).delete(`/api/admin/coupons/${unused.id}`).set(admin.auth).expect(204);
  });
});

describe('cupons: no agendamento', () => {
  it('% e R$: preço com desconto gravado no agendamento (caixa e comissões usam este valor)', async () => {
    await coupon({ code: 'METADE', kind: 'percent', value: 50 }).expect(201);
    const { body: a } = await book(client, { couponCode: 'metade' }).expect(201);
    expect(a).toMatchObject({ price: 25, coupon: { code: 'METADE', discount: 25 } });

    await coupon({ code: 'QUINZE', kind: 'amount', value: 15 }).expect(201);
    const other = await createUser();
    const { body: b } = await book(other, { couponCode: 'QUINZE', serviceIds: ['cabelo', 'barba'] }).expect(201);
    expect(b.price).toBe(75); // 50 + 40 - 15
    expect(b.services.reduce((t, s) => t + s.price, 0)).toBe(75);
  });

  it('valor maior que o total zera o preço, sem ficar negativo', () => {
    const lines = [{ priceCents: 5000 }, { priceCents: 2000 }];
    expect(applyCoupon({ kind: 'AMOUNT', value: 100000 }, lines)).toMatchObject({ discountCents: 7000, lines: [{ priceCents: 0 }, { priceCents: 0 }] });
    expect(applyCoupon({ kind: 'AMOUNT', value: 1000 }, lines).lines.map((l) => l.priceCents)).toEqual([4286, 1714]);
  });

  it('um uso por cliente; cancelar devolve o uso; limite total de usos', async () => {
    await coupon({ code: 'UMAVEZ', kind: 'percent', value: 10, maxUses: 2 }).expect(201);
    const { body: a } = await book(client, { couponCode: 'UMAVEZ' }).expect(201);
    expect((await book(client, { couponCode: 'UMAVEZ' }).expect(400)).body.message).toBe('Você já usou este cupom.');
    await request(app).patch(`/api/appointments/${a.id}/cancel`).set(client.auth).expect(200);
    await book(client, { couponCode: 'UMAVEZ' }).expect(201); // o cancelado não conta
    const [x, y] = await Promise.all([createUser(), createUser()]);
    await book(x, { couponCode: 'UMAVEZ' }).expect(201);
    expect((await book(y, { couponCode: 'UMAVEZ' }).expect(400)).body.message).toBe('Este cupom já atingiu o limite de usos.');
  });

  it('cupom inexistente, desativado ou vencido não agenda', async () => {
    expect((await book(client, { couponCode: 'NAOEXISTE' }).expect(400)).body.message).toContain('não encontrado');
    const { body: c } = await coupon({ code: 'PARADO', kind: 'percent', value: 10 }).expect(201);
    await request(app).patch(`/api/admin/coupons/${c.id}`).set(admin.auth).send({ active: false }).expect(200);
    expect((await book(client, { couponCode: 'PARADO' }).expect(400)).body.message).toContain('não está mais ativo');
    await prisma.coupon.create({ data: { code: 'VENCEU', kind: 'PERCENT', value: 10, validUntil: addDays(nowLocal().date, -1) } });
    expect((await book(client, { couponCode: 'VENCEU' }).expect(400)).body.message).toBe('Este cupom expirou.');
    expect(await prisma.appointment.count()).toBe(0);
  });

  it('não acumula com o desconto de retorno: vale o maior e o outro continua guardado', async () => {
    const until = new Date(Date.now() + 7 * 86400000);
    await prisma.user.update({ where: { id: client.user.id }, data: { returnDiscountPct: 30, returnDiscountUntil: until } });
    await coupon({ code: 'DEZ', kind: 'percent', value: 10 }).expect(201);
    await coupon({ code: 'SETENTA', kind: 'percent', value: 70 }).expect(201);

    const { body: preview } = await request(app).post('/api/appointments/coupon').set(client.auth).send({ code: 'dez', serviceIds: ['cabelo'] }).expect(200);
    expect(preview).toMatchObject({ code: 'DEZ', subtotal: 50, discount: 5, total: 45, applies: false });
    expect(preview.message).toContain('30%');

    const { body: a } = await book(client, { couponCode: 'DEZ' }).expect(201);
    expect(a).toMatchObject({ price: 35, discountPct: 30, coupon: null }); // usou o retorno de 30%; o cupom não foi gasto

    await prisma.user.update({ where: { id: client.user.id }, data: { returnDiscountPct: 30, returnDiscountUntil: until } });
    const { body: b } = await book(client, { couponCode: 'SETENTA' }).expect(201);
    expect(b).toMatchObject({ price: 15, discountPct: null, coupon: { code: 'SETENTA', discount: 35 } });
    expect((await prisma.user.findUnique({ where: { id: client.user.id } })).returnDiscountPct).toBe(30); // retorno guardado
  });

  it('recepção: prévia e agendamento com cupom, com mensagem sobre o cliente', async () => {
    await coupon({ code: 'BALCAO', kind: 'amount', value: 20 }).expect(201);
    const { body: p } = await request(app).post('/api/reception/coupon').set(barber.auth).send({ userId: client.user.id, code: 'balcao', serviceIds: ['cabelo'] }).expect(200);
    expect(p).toMatchObject({ total: 30, applies: true });
    const send = () => request(app).post('/api/reception/appointments').set(barber.auth)
      .send({ userId: client.user.id, serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: nextTime(), couponCode: 'BALCAO' });
    const { body: a } = await send().expect(201);
    expect(a).toMatchObject({ price: 30, bookedBy: barber.user.name, coupon: { code: 'BALCAO', discount: 20 } });
    expect((await send().expect(400)).body.message).toBe('O cliente já usou este cupom.');
  });
});

describe('cupons: caixa, financeiro e comissão', () => {
  it('o atendimento concluído entra com o valor do cupom, o motivo no lançamento e a comissão sobre o valor pago', async () => {
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    await coupon({ code: 'METADE', kind: 'percent', value: 50 }).expect(201);
    const { body: a } = await book(client, { couponCode: 'METADE' }).expect(201);
    await completeAsOwner(admin, a.id, 'PIX');
    const entry = await prisma.financialEntry.findFirst({ where: { sourceType: 'appointment', sourceId: a.id } });
    expect(entry).toMatchObject({ amountCents: 2500, description: `Corte de cabelo - ${client.user.name} (cupom METADE: -25,00)` });
    const c = await prisma.commission.findFirst({ where: { appointmentId: a.id } });
    expect(c).toMatchObject({ baseCents: 2500, commissionCents: 1000 }); // 40% de R$ 25,00
  });
});
