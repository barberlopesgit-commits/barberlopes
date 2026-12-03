import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';

// Comanda no fechamento (só o administrador): serviços a mais e itens vendidos no balcão.
let admin, barber, client, shirt;
beforeEach(async () => {
  await resetDb();
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
  // Comissão de serviço: 40% (regra geral)
  await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
  const p = await prisma.product.create({ data: { name: 'Camisa Lopes', category: 'Camisetas', priceCents: 8990, status: 'ACTIVE', variants: { create: [{ size: 'GG', color: 'Preta', stock: 2 }, { size: 'M', color: 'Branca', stock: 0 }] } }, include: { variants: true } });
  shirt = { gg: p.variants.find((v) => v.size === 'GG'), m: p.variants.find((v) => v.size === 'M') };
});

let hour = 9;
beforeEach(() => { hour = 9; });
async function appt(u = client) {
  hour += 1;
  const { body } = await request(app).post('/api/appointments').set(u.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: `${String(hour).padStart(2, '0')}:00` }).expect(201);
  await bringToToday(body.id);
  return body;
}
const close = (id, body, who = admin) => request(app).post(`/api/admin/appointments/${id}/complete`).set(who.auth).send(body);
const entriesOf = (where) => prisma.financialEntry.findMany({ where, orderBy: { amountCents: 'desc' } });

describe('comanda: serviço a mais', () => {
  it('entra no atendimento pelo preço da tabela, o caixa recebe o total e a comissão do barbeiro sobe junto', async () => {
    const a = await appt();
    const { body } = await close(a.id, { method: 'PIX', extraServiceIds: ['barba', 'sobrancelha'] }).expect(200);
    expect(body).toMatchObject({ status: 'completed', price: 110, toCharge: 110, payment: { status: 'settled', method: 'PIX', amount: 110 } });
    expect(body.services.map((s) => [s.name, s.price, s.extra])).toEqual([['Corte de cabelo', 50, false], ['Barba', 40, true], ['Sobrancelha', 20, true]]);
    expect(body.endTime).toBe(a.endTime); // não mexe na agenda

    const comms = await prisma.commission.findMany({ where: { appointmentId: a.id }, orderBy: { baseCents: 'desc' } });
    expect(comms.map((c) => [c.serviceId, c.commissionCents])).toEqual([['cabelo', 2000], ['barba', 1600], ['sobrancelha', 800]]);
    expect(comms.every((c) => c.barberId === 'rafael')).toBe(true);
  });

  it('não repete serviço da comanda, não aceita serviço desativado e não fecha duas vezes', async () => {
    const a = await appt();
    expect((await close(a.id, { method: 'PIX', extraServiceIds: ['cabelo'] }).expect(409)).body.message).toBe('Corte de cabelo já está na comanda.');
    await close(a.id, { method: 'PIX', extraServiceIds: ['antigo'] }).expect(404);
    expect((await prisma.appointment.findUnique({ where: { id: a.id } })).status).toBe('CONFIRMED'); // nada mudou

    await close(a.id, { method: 'PIX' }).expect(200);
    expect((await close(a.id, { method: 'PIX', extraServiceIds: ['barba'] }).expect(409)).body.message).toContain('já foi fechada');
    expect(await prisma.appointmentService.count({ where: { appointmentId: a.id } })).toBe(1);
  });

  it('só o administrador fecha a comanda', async () => {
    const a = await appt();
    await close(a.id, { method: 'PIX', extraServiceIds: ['barba'] }, barber).expect(403);
    await close(a.id, { method: 'PIX', extraServiceIds: ['barba'] }, client).expect(403);
  });
});

describe('comanda: itens vendidos', () => {
  it('produto e avulso: lançados na Loja, separados dos serviços, com estoque baixado e comissão de venda só para quem vendeu', async () => {
    const a = await appt();
    const { body } = await close(a.id, {
      method: 'CASH',
      items: [
        { kind: 'product', variantId: shirt.gg.id, qty: 1, sellerBarberId: 'bruno', commissionPct: 10 },
        { kind: 'custom', description: 'Doce de leite', unitPrice: 5, qty: 2 },
        { kind: 'custom', description: 'Tênis', unitPrice: 300, sellerBarberId: 'rafael', commissionPct: 12.5 },
      ],
    }).expect(200);
    expect(body.sale).toMatchObject({ total: 399.9, method: 'CASH' });
    expect(body.sale.items.map((i) => [i.description, i.total])).toEqual([['Camisa Lopes · GG · Preta', 89.9], ['Doce de leite', 10], ['Tênis', 300]]);
    expect(body.payment).toMatchObject({ amount: 50, method: 'CASH' }); // o atendimento continua só com os serviços

    expect((await prisma.productVariant.findUnique({ where: { id: shirt.gg.id } })).stock).toBe(1);

    const store = await entriesOf({ activity: 'STORE' });
    expect(store.map((e) => [e.amountCents, e.status, e.method, e.category])).toEqual([[30000, 'SETTLED', 'CASH', 'Vendas no balcão'], [8990, 'SETTLED', 'CASH', 'Vendas no balcão'], [1000, 'SETTLED', 'CASH', 'Vendas no balcão']]);
    expect(store[2].description).toContain('Doce de leite (2x)');
    expect(await entriesOf({ activity: 'BARBERSHOP' })).toHaveLength(1);

    const sales = await prisma.commission.findMany({ where: { saleItemId: { not: null } }, orderBy: { commissionCents: 'asc' } });
    expect(sales.map((c) => [c.barberId, c.baseCents, c.commissionCents])).toEqual([['bruno', 8990, 899], ['rafael', 30000, 3750]]);
    // Comissão do serviço continua a da regra (40% do corte), sem misturar com a venda
    expect((await prisma.commission.findFirst({ where: { appointmentId: a.id } })).commissionCents).toBe(2000);

    // Extrato do barbeiro: venda aparece separada, como "Venda: ..."
    const { body: mine } = await request(app).get('/api/barber/commissions').set(barber.auth).expect(200);
    expect(mine.commissions.map((c) => [c.kind, c.service, c.commission]).sort()).toEqual([['sale', 'Venda: Tênis', 37.5], ['service', 'Corte de cabelo', 20]]);

    // Fechamento do caixa: vendas do balcão numa seção própria
    const { body: closing } = await request(app).get('/api/admin/finance/cash-closing').set(admin.auth).query({ period: 'day' }).expect(200);
    expect(closing.sales).toMatchObject({ total: 399.9, count: 3 });
    expect(closing.counter).toMatchObject({ total: 50, count: 1 });
  });

  it('preço do produto pode mudar na hora; sem estoque ou sem forma de pagamento não fecha (e nada é gravado)', async () => {
    const a = await appt();
    expect((await close(a.id, { method: 'PIX', items: [{ kind: 'product', variantId: shirt.m.id }] }).expect(409)).body.message).toContain('Sem estoque');
    expect((await close(a.id, { items: [{ kind: 'custom', description: 'Água', unitPrice: 3 }] }).expect(400)).body.message).toContain('forma de pagamento');
    expect((await close(a.id, { method: 'PIX', items: [{ kind: 'custom', description: 'Água', unitPrice: 3, commissionPct: 10 }] }).expect(400)).body.message).toContain('quem vendeu');
    // Estoque já baixado de um item volta se outro falhar
    await close(a.id, { method: 'PIX', extraServiceIds: ['barba'], items: [{ kind: 'product', variantId: shirt.gg.id }, { kind: 'product', variantId: shirt.m.id }] }).expect(409);
    expect((await prisma.productVariant.findUnique({ where: { id: shirt.gg.id } })).stock).toBe(2);
    expect(await prisma.sale.count()).toBe(0);
    expect((await prisma.appointment.findUnique({ where: { id: a.id }, include: { services: true } })).services).toHaveLength(1);

    const { body } = await close(a.id, { method: 'PIX', items: [{ kind: 'product', variantId: shirt.gg.id, qty: 2, unitPrice: 70 }] }).expect(200);
    expect(body.sale.items[0]).toMatchObject({ qty: 2, unitPrice: 70, total: 140 });
    expect((await prisma.productVariant.findUnique({ where: { id: shirt.gg.id } })).stock).toBe(0);
    expect(await prisma.commission.count({ where: { saleItemId: { not: null } } })).toBe(0); // sem % = sem comissão
  });

  it('catálogo da comanda: serviços, produtos com estoque por tamanho e a equipe', async () => {
    const { body } = await request(app).get('/api/admin/comanda/catalog').set(admin.auth).expect(200);
    expect(body.services.map((s) => s.id)).toEqual(['cabelo', 'barba', 'sobrancelha']);
    expect(body.products[0]).toMatchObject({ name: 'Camisa Lopes', price: 89.9 });
    expect(body.products[0].variants).toHaveLength(2);
    expect(body.barbers.map((b) => b.id).sort()).toEqual(['bruno', 'rafael']);
    await request(app).get('/api/admin/comanda/catalog').set(barber.auth).expect(403);
  });
});
