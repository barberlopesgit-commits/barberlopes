import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { expireOrders } from '../src/services/orders.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { checkoutAs, event, makeProduct, providerPayment, stockOf, waitStatus, webhook } from './orders-helpers.js';

let ctx;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  const p = await makeProduct({ stock: 3, price: 40 });
  const c = await createUser();
  const { body: order } = await checkoutAs(c, { items: [{ variantId: p.variantId, qty: 2 }] }).expect(201);
  ctx = { ...p, c, order, pay: await providerPayment(order.id) };
});

describe('pagamento: confirmação só pelo provedor', () => {
  it('webhook exige o token; o conteúdo da notificação não basta, vale o que a API do provedor diz', async () => {
    await webhook(event(ctx.pay.id), 'token-errado').expect(401);
    await request(app).post('/api/webhooks/asaas').send(event(ctx.pay.id)).expect(401); // sem o header
    // Notificação diz RECEIVED, mas o provedor ainda diz PENDING: nada muda.
    await webhook(event(ctx.pay.id, 'PAYMENT_RECEIVED', { status: 'RECEIVED', value: 80 })).expect(200);
    await new Promise((r) => setTimeout(r, 150));
    expect((await prisma.order.findUnique({ where: { id: ctx.order.id } })).status).toBe('PENDING_PAYMENT');

    ctx.pay.status = 'RECEIVED'; ctx.pay.billingType = 'PIX'; ctx.pay.netValue = 79.01;
    const ev = event(ctx.pay.id);
    const { body } = await webhook(ev).expect(200);
    expect(body).toMatchObject({ received: true, duplicate: false });
    expect(await waitStatus(ctx.order.id, 'PAID')).toBe('PAID');
    const payment = await prisma.payment.findFirst({ where: { orderId: ctx.order.id } });
    expect(payment).toMatchObject({ status: 'APPROVED', billingType: 'PIX', netAmountCents: 7901 });
    expect((await webhook(ev).expect(200)).body.duplicate).toBe(true); // mesmo evento de novo: ignorado
    expect(await stockOf(ctx.variantId)).toBe(1); // pago: a reserva vira venda
  });

  it('"já paguei": o servidor consulta o provedor; o navegador não consegue marcar como pago', async () => {
    const other = await createUser();
    await request(app).post(`/api/store/orders/${ctx.order.id}/refresh`).set(other.auth).expect(404);
    let { body } = await request(app).post(`/api/store/orders/${ctx.order.id}/refresh`).set(ctx.c.auth).send({ status: 'paid' }).expect(200);
    expect(body.status).toBe('pending_payment');
    ctx.pay.status = 'CONFIRMED'; ctx.pay.billingType = 'CREDIT_CARD';
    ({ body } = await request(app).post(`/api/store/orders/${ctx.order.id}/refresh`).set(ctx.c.auth).expect(200));
    expect(body).toMatchObject({ status: 'paid', payment: { status: 'approved', method: 'CREDIT_CARD' } }); // pagamento antigo com cartão continua aparecendo certo
  });

  it('Pix: QR e copia e cola só do dono; cobrança já paga devolve o pedido atualizado em vez de erro', async () => {
    const other = await createUser();
    await request(app).get(`/api/store/orders/${ctx.order.id}/pix`).set(other.auth).expect(404);
    const { body: pix } = await request(app).get(`/api/store/orders/${ctx.order.id}/pix`).set(ctx.c.auth).expect(200);
    expect(pix).toMatchObject({ image: expect.any(String), payload: expect.stringMatching(/^000201/) });
    ctx.pay.status = 'RECEIVED'; // pagou, e o nosso banco ainda não sabe
    const { body } = await request(app).get(`/api/store/orders/${ctx.order.id}/pix`).set(ctx.c.auth).expect(409);
    expect(body.order).toMatchObject({ status: 'paid', payment: { status: 'approved' } });
  });

  it('valor pago diferente do pedido vai para revisão', async () => {
    ctx.pay.status = 'RECEIVED'; ctx.pay.value = 1;
    await webhook(event(ctx.pay.id)).expect(200);
    expect(await waitStatus(ctx.order.id, 'PAYMENT_REVIEW')).toBe('PAYMENT_REVIEW');
  });

  it('prazo vencido sem pagamento: cobrança cancelada no provedor e estoque devolvido', async () => {
    await prisma.order.update({ where: { id: ctx.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireOrders();
    const o = await prisma.order.findUnique({ where: { id: ctx.order.id } });
    expect(o).toMatchObject({ status: 'EXPIRED', stockReserved: false });
    expect(await stockOf(ctx.variantId)).toBe(3);
    expect(testPayments().calls.some(([k, id]) => k === 'cancelPayment' && id === ctx.pay.id)).toBe(true);
    await expireOrders(); // rodar de novo não devolve o estoque duas vezes
    expect(await stockOf(ctx.variantId)).toBe(3);
  });

  it('prazo vencido, mas o pagamento já tinha caído (webhook perdido): não expira, confirma', async () => {
    ctx.pay.status = 'RECEIVED';
    await prisma.order.update({ where: { id: ctx.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireOrders();
    expect((await prisma.order.findUnique({ where: { id: ctx.order.id } })).status).toBe('PAID');
    expect(await stockOf(ctx.variantId)).toBe(1);
  });

  it('pago depois do prazo: reserva de novo se houver estoque; se não houver, revisão para estorno', async () => {
    await prisma.order.update({ where: { id: ctx.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireOrders(); // estoque volta para 3
    ctx.pay.deleted = false; ctx.pay.status = 'RECEIVED';
    await webhook(event(ctx.pay.id)).expect(200);
    expect(await waitStatus(ctx.order.id, 'PAID')).toBe('PAID');
    expect(await stockOf(ctx.variantId)).toBe(1);

    // Outro pedido: expira, alguém compra tudo, e o pagamento chega atrasado.
    const { body: o2 } = await checkoutAs(ctx.c, { items: [{ variantId: ctx.variantId, qty: 1 }] }).expect(201);
    const p2 = await providerPayment(o2.id);
    await prisma.order.update({ where: { id: o2.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireOrders();
    await prisma.productVariant.update({ where: { id: ctx.variantId }, data: { stock: 0 } });
    p2.deleted = false; p2.status = 'RECEIVED';
    await webhook(event(p2.id)).expect(200);
    expect(await waitStatus(o2.id, 'PAYMENT_REVIEW')).toBe('PAYMENT_REVIEW');
    expect(await stockOf(ctx.variantId)).toBe(0); // nunca negativo
  });

  it('estorno marca o pedido e não mexe no estoque; cliente cancela pedido pendente', async () => {
    ctx.pay.status = 'RECEIVED';
    await webhook(event(ctx.pay.id)).expect(200);
    await waitStatus(ctx.order.id, 'PAID');
    ctx.pay.status = 'REFUNDED';
    await webhook(event(ctx.pay.id, 'PAYMENT_REFUNDED')).expect(200);
    expect(await waitStatus(ctx.order.id, 'REFUNDED')).toBe('REFUNDED');
    expect(await stockOf(ctx.variantId)).toBe(1);

    const { body: o2 } = await checkoutAs(ctx.c, { items: [{ variantId: ctx.variantId, qty: 1 }] }).expect(201);
    expect(await stockOf(ctx.variantId)).toBe(0);
    const { body } = await request(app).post(`/api/store/orders/${o2.id}/cancel`).set(ctx.c.auth).expect(200);
    expect(body.status).toBe('cancelled');
    expect(await stockOf(ctx.variantId)).toBe(1);
  });
});
