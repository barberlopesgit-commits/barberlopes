import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { periodEnd } from '../src/services/vip.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';

// Plano VIP vendido no balcão (enquanto o pagamento online está desligado): na comanda ou numa venda avulsa.
let admin, barber, client, plan;
const today = () => nowLocal().date;
beforeEach(async () => {
  await resetDb();
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
  await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
  plan = await prisma.vipPlan.create({ data: { name: 'VIP Ouro', priceCents: 12000, status: 'ACTIVE', services: { create: [{ serviceId: 'cabelo', quantityPerCycle: 2 }] } } });
});
let hour = 9;
beforeEach(() => { hour = 9; });
async function appt(u = client, serviceIds = ['cabelo']) {
  hour += 1;
  const { body } = await request(app).post('/api/appointments').set(u.auth).send({ serviceIds, barberId: 'rafael', date: nextOpenDate(), time: `${String(hour).padStart(2, '0')}:00` }).expect(201);
  await bringToToday(body.id);
  return body;
}
const close = (id, body) => request(app).post(`/api/admin/appointments/${id}/complete`).set(admin.auth).send(body);
const sell = (body) => request(app).post('/api/admin/sales').set(admin.auth).send(body);
const vipItem = (extra = {}) => ({ kind: 'vip', planId: plan.id, ...extra });

describe('VIP no balcão: na comanda', () => {
  it('ativa na hora, o corte de hoje já entra no plano, o lançamento vai para VIP e a comissão de venda para quem vendeu', async () => {
    const a = await appt();
    const { body } = await close(a.id, { method: 'PIX', items: [vipItem({ sellerBarberId: 'rafael', commissionPct: 10 })] }).expect(200);
    expect(body).toMatchObject({ status: 'completed', vipCovered: 50, toCharge: 0, payment: null }); // o corte foi coberto pelo plano
    expect(body.sale.items[0].description).toBe(`VIP Ouro · ${today().split('-').reverse().join('/')} a ${periodEnd(today()).split('-').reverse().join('/')}`);

    const sub = await prisma.subscription.findFirst({ where: { userId: client.user.id } });
    expect(sub).toMatchObject({ status: 'ACTIVE', paidUntil: periodEnd(today()), providerSubscriptionId: null, planName: 'VIP Ouro', priceCents: 12000 });

    const vipEntry = await prisma.financialEntry.findFirst({ where: { activity: 'VIP' } });
    expect(vipEntry).toMatchObject({ amountCents: 12000, status: 'SETTLED', method: 'PIX', category: 'Mensalidade VIP' });
    expect(await prisma.financialEntry.count({ where: { activity: 'STORE' } })).toBe(0); // o plano não entra na Loja

    // Comissões: venda do plano (10% de 120) e o corte (40% de 50, mesmo coberto pelo plano)
    const comms = await prisma.commission.findMany({ orderBy: { commissionCents: 'asc' } });
    expect(comms.map((c) => [c.saleItemId ? 'venda' : 'serviço', c.commissionCents])).toEqual([['venda', 1200], ['serviço', 2000]]);

    // O cliente vê em "Meu VIP": ativo, pago no balcão, com o uso do mês
    const { body: me } = await request(app).get('/api/vip/me').set(client.auth).expect(200);
    expect(me.subscription).toMatchObject({ status: 'active', inPerson: true, paidUntil: periodEnd(today()) });
    expect(me.subscription.usage.services[0]).toMatchObject({ name: 'Corte de cabelo', included: 2, used: 1 });
    expect(me.subscription.payments[0]).toMatchObject({ status: 'approved', inPerson: true, amount: 120 });

    // Próximo corte do mês também desconta sozinho
    const b = await appt();
    const { body: second } = await close(b.id, {}).expect(200);
    expect(second).toMatchObject({ vipCovered: 50, toCharge: 0 });
  });

  it('sem comissão quando o admin não digita o %', async () => {
    const a = await appt();
    await close(a.id, { method: 'CASH', items: [vipItem()] }).expect(200);
    expect(await prisma.commission.count({ where: { saleItemId: { not: null } } })).toBe(0);
    expect((await prisma.financialEntry.findFirst({ where: { activity: 'VIP' } })).method).toBe('CASH');
  });
});

describe('VIP no balcão: renovação e regras', () => {
  it('renovar soma mais um mês depois do período pago; no máximo o mês atual e o próximo', async () => {
    await sell({ userId: client.user.id, method: 'PIX', items: [vipItem()] }).expect(201);
    const { body: renew } = await sell({ userId: client.user.id, method: 'CASH', items: [vipItem({ unitPrice: 100 })] }).expect(201);
    const start = addDays(periodEnd(today()), 1);
    expect(renew).toMatchObject({ total: 100 });
    const sub = await prisma.subscription.findFirst({ where: { userId: client.user.id } });
    expect(sub.paidUntil).toBe(periodEnd(start));
    expect(await prisma.subscription.count()).toBe(1);
    expect(await prisma.financialEntry.count({ where: { activity: 'VIP' } })).toBe(2);
    expect((await sell({ userId: client.user.id, method: 'PIX', items: [vipItem()] }).expect(409)).body.message).toContain('já está pago até');
  });

  it('venceu: renovar começa hoje e reativa', async () => {
    await sell({ userId: client.user.id, method: 'PIX', items: [vipItem()] }).expect(201);
    const sub = await prisma.subscription.findFirst({ where: { userId: client.user.id } });
    await prisma.payment.updateMany({ where: { subscriptionId: sub.id }, data: { dueDate: addDays(today(), -40) } });
    await request(app).post(`/api/admin/vip/subscriptions/${sub.id}/refresh`).set(admin.auth).expect(200);
    expect((await prisma.subscription.findUnique({ where: { id: sub.id } })).status).toBe('PENDING');

    await sell({ userId: client.user.id, method: 'PIX', items: [vipItem()] }).expect(201);
    expect(await prisma.subscription.findUnique({ where: { id: sub.id } })).toMatchObject({ status: 'ACTIVE', paidUntil: periodEnd(today()) });
  });

  it('outro plano, sem cliente, plano arquivado ou dois planos na mesma venda: não vende (e nada é gravado)', async () => {
    const other = await prisma.vipPlan.create({ data: { name: 'VIP Prata', priceCents: 8000, status: 'ACTIVE' } });
    await sell({ userId: client.user.id, method: 'PIX', items: [vipItem()] }).expect(201);
    expect((await sell({ userId: client.user.id, method: 'PIX', items: [{ kind: 'vip', planId: other.id }] }).expect(409)).body.message).toContain('já tem o VIP Ouro');
    expect((await sell({ customerName: 'Fulano', method: 'PIX', items: [vipItem()] }).expect(400)).body.message).toContain('cliente cadastrado');
    const x = await createUser();
    await sell({ userId: x.user.id, method: 'PIX', items: [vipItem(), vipItem()] }).expect(400);
    await prisma.vipPlan.update({ where: { id: other.id }, data: { status: 'ARCHIVED' } });
    await sell({ userId: x.user.id, method: 'PIX', items: [{ kind: 'vip', planId: other.id }] }).expect(404);
    expect(await prisma.subscription.count({ where: { userId: x.user.id } })).toBe(0);
    expect(await prisma.sale.count()).toBe(1);
  });

  it('venda avulsa: camisa sem atendimento, com cliente ou só com o nome; só o administrador', async () => {
    const { body } = await sell({ customerName: 'Cliente de passagem', method: 'DEBIT_CARD', items: [{ kind: 'custom', description: 'Boné', unitPrice: 45, sellerBarberId: 'rafael', commissionPct: 5 }] }).expect(201);
    expect(body).toMatchObject({ total: 45, method: 'DEBIT_CARD' });
    const e = await prisma.financialEntry.findFirst({ where: { activity: 'STORE' } });
    expect(e.description).toContain('Cliente de passagem');
    expect((await prisma.commission.findFirst()).commissionCents).toBe(225);
    const { body: mine } = await request(app).get('/api/barber/commissions').set(barber.auth).expect(200);
    expect(mine.commissions[0]).toMatchObject({ kind: 'sale', client: 'Cliente de passagem', service: 'Venda: Boné' });
    await request(app).post('/api/admin/sales').set(barber.auth).send({ method: 'PIX', items: [{ kind: 'custom', description: 'Boné', unitPrice: 45 }] }).expect(403);
    await sell({ method: 'PIX', items: [] }).expect(400);
  });

  it('catálogo traz os planos com os serviços incluídos', async () => {
    const { body } = await request(app).get('/api/admin/comanda/catalog').set(admin.auth).expect(200);
    expect(body.plans).toEqual([{ id: plan.id, name: 'VIP Ouro', price: 120, serviceIds: ['cabelo'] }]);
  });
});
