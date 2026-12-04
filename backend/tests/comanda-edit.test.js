import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';

// Editar a comanda de um atendimento já concluído: tudo é refeito (estoque, caixa, comissões, VIP).
let admin, barber, client, shirt;
beforeEach(async () => {
  await resetDb();
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
  await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
  const p = await prisma.product.create({ data: { name: 'Camisa Lopes', category: 'Camisetas', priceCents: 8990, status: 'ACTIVE', variants: { create: [{ size: 'GG', color: 'Preta', stock: 3 }] } }, include: { variants: true } });
  shirt = p.variants[0];
});

let hour = 9;
beforeEach(() => { hour = 9; });
async function appt(u = client) {
  hour += 1;
  const { body } = await request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: `${String(hour).padStart(2, '0')}:00` }).expect(201);
  await bringToToday(body.id);
  return body;
}
const close = (id, body) => request(app).post(`/api/admin/appointments/${id}/complete`).set(admin.auth).send(body);
const edit = (id, body, who = admin) => request(app).put(`/api/admin/appointments/${id}/comanda`).set(who.auth).send(body);
const current = (id) => request(app).get(`/api/admin/appointments/${id}/comanda`).set(admin.auth);
const stock = async () => (await prisma.productVariant.findUnique({ where: { id: shirt.id } })).stock;
const shirtItem = (qty = 1) => ({ kind: 'product', variantId: shirt.id, qty, sellerBarberId: 'rafael', commissionPct: 10 });

describe('editar comanda concluída', () => {
  it('abre com o que foi lançado e, ao salvar, refaz estoque, caixa e comissões na hora', async () => {
    const a = await appt();
    await close(a.id, { method: 'PIX', extraServiceIds: ['barba'], items: [shirtItem(2)] }).expect(200);
    expect(await stock()).toBe(1);

    const { body: before } = await current(a.id).expect(200);
    expect(before).toMatchObject({ blocked: null, extraServiceIds: ['barba'], method: 'PIX', items: [{ kind: 'product', variantId: shirt.id, qty: 2, unitPrice: 89.9, sellerBarberId: 'rafael', commissionPct: 10 }] });

    // Correção: não fez a barba, levou 1 camisa (não 2), pagou em dinheiro, e levou um doce.
    const { body } = await edit(a.id, { method: 'CASH', extraServiceIds: [], items: [shirtItem(1), { kind: 'custom', description: 'Doce', unitPrice: 5 }] }).expect(200);
    expect(body).toMatchObject({ status: 'completed', price: 50, payment: { status: 'settled', method: 'CASH', amount: 50 } });
    expect(body.services.map((s) => s.serviceId ?? s.id)).toEqual(['cabelo']);
    expect(await stock()).toBe(2); // voltaram 2, saiu 1

    const entries = await prisma.financialEntry.findMany({ where: { type: 'INCOME' }, orderBy: { amountCents: 'desc' } });
    expect(entries.map((e) => [e.category, e.amountCents, e.method])).toEqual([['Vendas no balcão', 8990, 'CASH'], ['Serviços', 5000, 'CASH'], ['Vendas no balcão', 500, 'CASH']]);
    const comms = await prisma.commission.findMany({ orderBy: { commissionCents: 'desc' } });
    expect(comms.map((c) => [c.serviceId, c.commissionCents])).toEqual([['cabelo', 2000], [null, 899]]);
    expect(await prisma.sale.count()).toBe(1);
  });

  it('sem forma escolhida mantém a do recebimento; "pagar depois" deixa a receber', async () => {
    const a = await appt();
    await close(a.id, { method: 'PIX' }).expect(200);
    expect((await edit(a.id, { extraServiceIds: ['barba'] }).expect(200)).body.payment).toMatchObject({ status: 'settled', method: 'PIX', amount: 90 });
    expect((await edit(a.id, { method: 'LATER', extraServiceIds: ['barba'] }).expect(200)).body.payment).toMatchObject({ status: 'pending', amount: 90 });
    expect(await prisma.financialEntry.count()).toBe(1);
  });

  it('VIP: o plano volta a cobrir o serviço refeito, sem gastar a cota duas vezes', async () => {
    const plan = await prisma.vipPlan.create({ data: { name: 'VIP Corte', priceCents: 9000, status: 'ACTIVE', services: { create: [{ serviceId: 'cabelo', quantityPerCycle: 1 }] } } });
    await request(app).post('/api/admin/sales').set(admin.auth).send({ userId: client.user.id, method: 'PIX', items: [{ kind: 'vip', planId: plan.id }] }).expect(201);
    const a = await appt();
    await close(a.id, { method: 'PIX', extraServiceIds: ['barba'] }).expect(200);
    const { body } = await edit(a.id, { method: 'CASH', extraServiceIds: ['sobrancelha'] }).expect(200);
    expect(body).toMatchObject({ vipCovered: 50, toCharge: 20, payment: { method: 'CASH', amount: 20 } });
    expect(await prisma.vipUsage.count({ where: { appointmentId: a.id } })).toBe(1);
  });

  it('bloqueia com comissão paga, com plano VIP na venda e para quem não é administrador', async () => {
    const a = await appt();
    await close(a.id, { method: 'PIX' }).expect(200);
    await edit(a.id, { method: 'PIX' }, barber).expect(403);
    await prisma.commission.updateMany({ data: { status: 'PAID' } });
    expect((await current(a.id).expect(200)).body.blocked).toContain('já foi paga');
    expect((await edit(a.id, { method: 'PIX', extraServiceIds: ['barba'] }).expect(409)).body.message).toContain('já foi paga');
    expect((await prisma.appointment.findUnique({ where: { id: a.id } })).priceCents).toBe(5000); // nada mudou

    const plan = await prisma.vipPlan.create({ data: { name: 'VIP Prata', priceCents: 8000, status: 'ACTIVE' } });
    const other = await createUser();
    const b = await appt(other);
    await close(b.id, { method: 'PIX', items: [{ kind: 'vip', planId: plan.id }] }).expect(200);
    expect((await edit(b.id, { method: 'PIX' }).expect(409)).body.message).toContain('plano VIP');
    expect((await edit(b.id, { method: 'PIX', items: [{ kind: 'vip', planId: plan.id }] }).expect(400)).body.message).toContain('não entram na edição');
  });

  it('item que falha (sem estoque) não deixa a comanda pela metade', async () => {
    const a = await appt();
    await close(a.id, { method: 'PIX', items: [shirtItem(1)] }).expect(200);
    await edit(a.id, { method: 'PIX', items: [shirtItem(9)] }).expect(409);
    expect(await stock()).toBe(2);
    const { body } = await current(a.id).expect(200);
    expect(body.items.map((i) => i.qty)).toEqual([1]);
    expect((await prisma.appointment.findUnique({ where: { id: a.id } })).status).toBe('COMPLETED');
  });
});
