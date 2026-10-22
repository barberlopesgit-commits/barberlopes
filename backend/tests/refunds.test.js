import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment, stockOf } from './orders-helpers.js';
import { makeEvent, providerPaymentOf, registerAs, seatsOf } from './registrations-helpers.js';

beforeEach(async () => { await resetDb(); testPayments().calls.length = 0; delete testPayments().refundFails; });

async function paidOrder() {
  const p = await makeProduct({ stock: 3, price: 40 });
  const c = await createUser();
  const { body: order } = await checkoutAs(c, { items: [{ variantId: p.variantId, qty: 2 }] }).expect(201);
  const pay = await providerPayment(order.id);
  pay.status = 'RECEIVED'; pay.billingType = 'PIX';
  await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(p.admin.auth).expect(200);
  return { ...p, c, order, pay };
}
const refund = (ctx, body = {}) => request(app).post(`/api/admin/orders/${ctx.order.id}/refund`).set(ctx.admin.auth).send(body);

describe('estorno pelo painel', () => {
  it('pedido: estorna no Asaas, muda para Estornado, cancela no financeiro e avisa; com "devolver ao estoque" as peças voltam', async () => {
    const ctx = await paidOrder();
    expect(await stockOf(ctx.variantId)).toBe(1);
    await request(app).post(`/api/admin/orders/${ctx.order.id}/refund`).set(ctx.c.auth).send({}).expect(403); // cliente não estorna
    const { body } = await refund(ctx, { restock: true }).expect(200);
    expect(body.status).toBe('refunded');
    expect(testPayments().calls).toContainEqual(['refundPayment', ctx.pay.id, expect.stringContaining(`pedido #${ctx.order.number}`)]);
    expect(await stockOf(ctx.variantId)).toBe(3);
    expect((await prisma.financialEntry.findFirst({ where: { activity: 'STORE' } })).status).toBe('CANCELLED');
    await expect.poll(() => prisma.notification.count({ where: { userId: ctx.c.user.id, message: { contains: 'estornado' } } })).toBe(1);
    await refund(ctx, { restock: true }).expect(409); // de novo: não estorna nem devolve duas vezes
    expect(await stockOf(ctx.variantId)).toBe(3);
    expect(testPayments().calls.filter(([c]) => c === 'refundPayment')).toHaveLength(1);
  });

  it('pedido sem "devolver ao estoque": estoque fica como está; pedido não pago não estorna', async () => {
    const ctx = await paidOrder();
    await refund(ctx).expect(200);
    expect(await stockOf(ctx.variantId)).toBe(1);
    const c2 = await createUser();
    const { body: pending } = await checkoutAs(c2, { items: [{ variantId: ctx.variantId, qty: 1 }] }).expect(201);
    await request(app).post(`/api/admin/orders/${pending.id}/refund`).set(ctx.admin.auth).send({}).expect(409);
  });

  it('Asaas recusa (ex.: saldo insuficiente): mostra o motivo e nada muda', async () => {
    const ctx = await paidOrder();
    testPayments().refundFails = 'Saldo insuficiente para realizar o estorno.';
    const { body } = await refund(ctx, { restock: true }).expect(409);
    expect(body.message).toContain('Saldo insuficiente');
    expect((await prisma.order.findUnique({ where: { id: ctx.order.id } })).status).toBe('PAID');
    expect(await stockOf(ctx.variantId)).toBe(1);
  });

  it('pago com boleto ou débito: o Asaas não estorna pela API, então o sistema explica e não chama', async () => {
    const ctx = await paidOrder();
    ctx.pay.billingType = 'BOLETO';
    const { body } = await refund(ctx).expect(409);
    expect(body.message).toContain('boleto');
    expect(testPayments().calls.some(([c]) => c === 'refundPayment')).toBe(false);
    expect((await prisma.order.findUnique({ where: { id: ctx.order.id } })).status).toBe('PAID');
  });

  it('já estornado pelo painel do Asaas: não pede de novo, só atualiza', async () => {
    const ctx = await paidOrder();
    ctx.pay.status = 'REFUNDED';
    const { body } = await refund(ctx).expect(200);
    expect(body.status).toBe('refunded');
    expect(testPayments().calls.some(([c]) => c === 'refundPayment')).toBe(false);
  });

  it('inscrição paga: estorna, fica Estornada e a vaga volta; gratuita não tem estorno', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const e = await makeEvent(admin, { fee: 20, capacity: 5 });
    const u = await createUser();
    const { body: r } = await registerAs(u, e.id).expect(201);
    const pay = await providerPaymentOf(r.id);
    pay.status = 'RECEIVED'; pay.billingType = 'CREDIT_CARD';
    await request(app).post(`/api/admin/event-registrations/${r.id}/refresh`).set(admin.auth).expect(200);
    expect(await seatsOf(e.id)).toBe(1);
    await request(app).post(`/api/admin/event-registrations/${r.id}/refund`).set(u.auth).expect(403);
    const { body } = await request(app).post(`/api/admin/event-registrations/${r.id}/refund`).set(admin.auth).expect(200);
    expect(body.status).toBe('refunded');
    expect(await seatsOf(e.id)).toBe(0);
    expect((await prisma.financialEntry.findFirst({ where: { activity: 'EVENTS' } })).status).toBe('CANCELLED');

    const free = await makeEvent(admin);
    const { body: fr } = await registerAs(u, free.id).expect(201);
    await request(app).post(`/api/admin/event-registrations/${fr.id}/refund`).set(admin.auth).expect(409);
  });
});
