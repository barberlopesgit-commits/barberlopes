import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, providerPayment } from './orders-helpers.js';

let ctx;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  const p = await makeProduct({ stock: 3, price: 40 });
  const c = await createUser();
  const { body: order } = await checkoutAs(c, { items: [{ variantId: p.variantId, qty: 2 }] }).expect(201);
  ctx = { ...p, c, order, pay: await providerPayment(order.id) };
});

// Arquivo próprio: o limite de compras por minuto vale por arquivo de teste.
describe('pedidos no admin', () => {
  it('só admin; andamento da retirada segue a ordem; pagamento não é marcado à mão', async () => {
    const path = `/api/admin/orders/${ctx.order.id}/status`;
    await request(app).get('/api/admin/orders').set(ctx.c.auth).expect(403);
    await request(app).patch(path).set(ctx.admin.auth).send({ status: 'delivered' }).expect(409); // ainda não pago
    await request(app).patch(path).set(ctx.admin.auth).send({ status: 'paid' }).expect(400);
    ctx.pay.status = 'RECEIVED';
    await request(app).post(`/api/admin/orders/${ctx.order.id}/refresh`).set(ctx.admin.auth).expect(200);
    await request(app).patch(path).set(ctx.admin.auth).send({ status: 'ready_for_pickup' }).expect(200);
    await expect.poll(() => prisma.notification.count({ where: { userId: ctx.c.user.id, message: { contains: 'está pronto para retirar' } } })).toBe(1);
    const { body } = await request(app).patch(path).set(ctx.admin.auth).send({ status: 'delivered' }).expect(200);
    expect(body).toMatchObject({ status: 'delivered', customer: { name: expect.any(String) }, payment: { status: 'approved' } });
    await request(app).patch(path).set(ctx.admin.auth).send({ status: 'cancelled' }).expect(409);
    const { body: list } = await request(app).get('/api/admin/orders').query({ status: 'delivered' }).set(ctx.admin.auth).expect(200);
    expect(list).toHaveLength(1);
  });
});
