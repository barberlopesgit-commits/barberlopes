import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { provider } from '../src/services/paymentProvider.js';

// Só Pix no site inteiro: as cobranças e as assinaturas são criadas no Asaas com billingType PIX
// (sem cartão e sem a página de pagamento do Asaas). Confere o corpo enviado ao Asaas, sem chamada real.
const saved = { ...config };
afterEach(() => { Object.assign(config, saved); vi.unstubAllGlobals(); });

describe('Asaas só Pix', () => {
  it('cobrança e assinatura vão com billingType PIX', async () => {
    Object.assign(config, { PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: '$aact_hmlg_teste', ASAAS_ENV: 'sandbox' });
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 'x', status: 'PENDING', value: 50, billingType: 'PIX', dueDate: '2026-11-10', nextDueDate: '2026-11-10' }) }));
    vi.stubGlobal('fetch', f);
    await provider().createPayment({ customer: 'cus_1', value: 50, dueDate: '2026-11-10', description: 'Pedido', externalReference: 'o1' });
    await provider().createSubscription({ customer: 'cus_1', value: 99.9, nextDueDate: '2026-11-10', description: 'VIP', externalReference: 's1' });
    const [pay, sub] = f.mock.calls.map(([url, opts]) => ({ url, body: JSON.parse(opts.body) }));
    expect(pay.url).toBe('https://api-sandbox.asaas.com/v3/payments');
    expect(pay.body).toEqual({ customer: 'cus_1', billingType: 'PIX', value: 50, dueDate: '2026-11-10', description: 'Pedido', externalReference: 'o1' });
    expect(sub.url).toBe('https://api-sandbox.asaas.com/v3/subscriptions');
    expect(sub.body).toMatchObject({ billingType: 'PIX', cycle: 'MONTHLY', value: 99.9 });
  });
});
