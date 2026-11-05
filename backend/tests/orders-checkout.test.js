import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { isValidCpf } from '../src/services/orders.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { CPF, checkoutAs, key, makeProduct, stockOf } from './orders-helpers.js';

beforeEach(async () => { await resetDb(); testPayments().calls.length = 0; });

describe('compra: criação do pedido', () => {
  it('valida CPF', () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf('529.982.247-24')).toBe(false);
  });

  it('exige login e CPF; cria pedido com preço do banco, reserva estoque e gera a cobrança', async () => {
    const { variantId } = await makeProduct({ stock: 3, price: 50 });
    const c = await createUser();
    await request(app).post('/api/store/checkout').send({ items: [{ variantId, qty: 1 }], idempotencyKey: key() }).expect(401);
    await checkoutAs(c, { items: [{ variantId, qty: 1 }], cpf: undefined }).expect(400);
    await checkoutAs(c, { items: [{ variantId, qty: 1 }], cpf: '123.456.789-00' }).expect(400);
    const { body: info } = await request(app).get('/api/store/checkout/info').set(c.auth).expect(200);
    expect(info).toMatchObject({ enabled: true, needsCpf: true });

    const { body: order } = await checkoutAs(c, { items: [{ variantId, qty: 2, price: 0.01 }] }).expect(201);
    expect(order).toMatchObject({ status: 'pending_payment', total: 100, payment: { status: 'pending', method: 'PIX' } });
    expect(order.payment.invoiceUrl).toBeUndefined(); // só Pix no site: sem página de pagamento do Asaas
    expect(order.items[0]).toMatchObject({ productName: 'Boné Imperial', qty: 2, unitPrice: 50 });
    expect(await stockOf(variantId)).toBe(1); // reservado
    const created = testPayments().calls.find(([k]) => k === 'createPayment')[1];
    expect(created).toMatchObject({ value: 100, externalReference: order.id });
    expect(JSON.stringify(testPayments().calls)).toContain('52998224725'); // CPF vai só para o provedor
    const u = await prisma.user.findUnique({ where: { id: c.user.id } });
    expect(u.asaasCustomerId).toMatch(/^cus_/);
    expect(JSON.stringify(u)).not.toContain('52998224725'); // e não fica no nosso banco

    // Segunda compra: cliente já existe no provedor, CPF não é mais pedido.
    const { body: info2 } = await request(app).get('/api/store/checkout/info').set(c.auth);
    expect(info2.needsCpf).toBe(false);
    await checkoutAs(c, { items: [{ variantId, qty: 1 }], cpf: undefined }).expect(201);
    expect(await stockOf(variantId)).toBe(0);
  });

  it('clique duplo / nova tentativa com a mesma chave: um pedido só, uma cobrança só', async () => {
    const { variantId } = await makeProduct({ stock: 5 });
    const c = await createUser();
    const idempotencyKey = key();
    const [a, b] = await Promise.all([checkoutAs(c, { items: [{ variantId, qty: 1 }], idempotencyKey }), checkoutAs(c, { items: [{ variantId, qty: 1 }], idempotencyKey })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await prisma.order.count()).toBe(1);
    expect(await stockOf(variantId)).toBe(4);
  });

  it('última unidade disputada ao mesmo tempo: só uma pessoa leva, estoque nunca negativo', async () => {
    const { variantId } = await makeProduct({ stock: 1 });
    const [a, b, c] = await Promise.all([createUser(), createUser(), createUser()]);
    const rs = await Promise.all([a, b, c].map((u) => checkoutAs(u, { items: [{ variantId, qty: 1 }] })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await stockOf(variantId)).toBe(0);
  });

  it('pedido mostra só para o dono; produto vendido não pode ser excluído (só arquivado)', async () => {
    const { admin, product, variantId } = await makeProduct();
    const [c, other] = await Promise.all([createUser(), createUser()]);
    const { body: order } = await checkoutAs(c, { items: [{ variantId, qty: 1 }] }).expect(201);
    await request(app).get(`/api/store/orders/${order.id}`).set(other.auth).expect(404);
    const { body: list } = await request(app).get('/api/store/orders').set(other.auth).expect(200);
    expect(list).toEqual([]);
    await request(app).delete(`/api/admin/products/${product.id}`).set(admin.auth).expect(409);
    const { body } = await request(app).patch(`/api/admin/products/${product.id}`).set(admin.auth)
      .send({ variants: [{ size: 'P', color: 'Branco', stock: 1 }] }).expect(200);
    expect(body.variants.find((v) => v.id === variantId)).toMatchObject({ active: false }); // vendida: desativada, não apagada
  });
});
