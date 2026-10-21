import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { checkoutAs, makeProduct, stockOf } from './orders-helpers.js';

// Arquivo próprio: o limite de compras por minuto vale por arquivo de teste.
beforeEach(async () => { await resetDb(); testPayments().calls.length = 0; });

describe('compra: valor mínimo', () => {
  it('abaixo do mínimo do meio de pagamento (R$ 5,00): recusa com mensagem clara e não reserva estoque', async () => {
    const { variantId } = await makeProduct({ stock: 3, price: 4.9 });
    const c = await createUser();
    const { body } = await checkoutAs(c, { items: [{ variantId, qty: 1 }] }).expect(400);
    expect(body.message).toMatch(/R\$\s5,00/); // o formato de moeda usa espaço não separável
    expect(await stockOf(variantId)).toBe(3);
    expect(testPayments().calls.some(([k]) => k === 'createPayment')).toBe(false);
    await checkoutAs(c, { items: [{ variantId, qty: 2 }] }).expect(201); // 2 x 4,90 = 9,80
    const { body: info } = await request(app).get('/api/store/checkout/info').set(c.auth);
    expect(info.minTotal).toBe(5);
  });

});
