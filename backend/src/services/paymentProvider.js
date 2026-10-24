import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

// Provedor de pagamento. Asaas pela API REST (https://docs.asaas.com): header access_token + User-Agent.
// "memory" imita o Asaas nos testes automatizados (nenhuma chamada externa).
// Trocar da conta de testes para a do dono = mudar ASAAS_ENV/ASAAS_API_KEY no .env (o código não muda).

export const paymentsConfigured = () => config.PAYMENT_PROVIDER === 'memory' || !!config.ASAAS_API_KEY;
const base = () => (config.ASAAS_ENV === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3');

async function asaas(method, path, body) {
  if (!config.ASAAS_API_KEY) throw new HttpError(503, 'Pagamentos ainda não configurados no servidor.');
  const r = await fetch(`${base()}${path}`, {
    method, signal: AbortSignal.timeout(15000),
    headers: { access_token: config.ASAAS_API_KEY, 'User-Agent': 'barbearia-api', 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data.errors?.map((e) => e.description).join(' ') || `HTTP ${r.status}`;
    const err = new Error(`Asaas ${method} ${path.split('?')[0]}: ${msg}`.slice(0, 300));
    err.status = r.status; err.providerErrors = data.errors ?? [];
    throw err;
  }
  return data;
}

// Formato comum que o resto do sistema usa (independe do provedor).
const normalize = (p) => ({
  id: p.id, status: p.status, billingType: p.billingType, deleted: !!p.deleted, subscription: p.subscription ?? null,
  amountCents: Math.round(Number(p.value) * 100), netAmountCents: p.netValue != null ? Math.round(Number(p.netValue) * 100) : null,
  externalReference: p.externalReference ?? null, invoiceUrl: p.invoiceUrl ?? null, dueDate: p.dueDate,
});

/* ---------- Provedor falso (testes) ---------- */
const mem = { customers: new Map(), payments: new Map(), subscriptions: new Map(), calls: [] };
export const testPayments = () => mem;
const memory = {
  async createCustomer(c) { const id = `cus_${randomBytes(6).toString('hex')}`; mem.customers.set(id, c); mem.calls.push(['createCustomer', c]); return id; },
  async createPayment(p) {
    const id = `pay_${randomBytes(6).toString('hex')}`;
    const row = { id, status: 'PENDING', billingType: 'UNDEFINED', value: p.value, netValue: null, externalReference: p.externalReference, invoiceUrl: `https://sandbox.test/i/${id}`, dueDate: p.dueDate, deleted: false };
    mem.payments.set(id, row); mem.calls.push(['createPayment', p]);
    return normalize(row);
  },
  async getPayment(id) {
    if (mem.getFails > 0) { mem.getFails--; throw Object.assign(new Error('Asaas fora do ar'), { status: 503 }); } // testes: falha passageira
    const p = mem.payments.get(id); if (!p) throw Object.assign(new Error('not found'), { status: 404 }); return normalize(p); },
  async cancelPayment(id) { const p = mem.payments.get(id); if (p && ['PENDING', 'OVERDUE'].includes(p.status)) p.deleted = true; mem.calls.push(['cancelPayment', id]); },
  // Como no Asaas: só estorna o que foi recebido/confirmado; os testes simulam falta de saldo com mem.refundFails.
  async refundPayment(id, { description } = {}) {
    const p = mem.payments.get(id); mem.calls.push(['refundPayment', id, description]);
    if (mem.refundFails) throw Object.assign(new Error(mem.refundFails), { status: 400, providerErrors: [{ description: mem.refundFails }] });
    if (!p || !['RECEIVED', 'CONFIRMED'].includes(p.status)) throw Object.assign(new Error('Cobrança não pode ser estornada.'), { status: 400, providerErrors: [{ description: 'Cobrança não pode ser estornada.' }] });
    p.status = mem.refundPending ? 'REFUND_IN_PROGRESS' : 'REFUNDED'; // refundPending: testes do estorno que demora
    return normalize(p);
  },
  // Assinatura: como no Asaas (testado no sandbox), a 1ª cobrança nasce na criação, vencendo em nextDueDate.
  async createSubscription(s) {
    const id = `sub_${randomBytes(6).toString('hex')}`;
    mem.subscriptions.set(id, { ...s, id, deleted: false });
    mem.calls.push(['createSubscription', s]);
    memory.addSubscriptionCharge(id, s.nextDueDate);
    return { id, nextDueDate: s.nextDueDate };
  },
  // Só nos testes: simula o Asaas gerando a cobrança de um novo mês.
  addSubscriptionCharge(subId, dueDate) {
    const s = mem.subscriptions.get(subId);
    const pid = `pay_${randomBytes(6).toString('hex')}`;
    mem.payments.set(pid, { id: pid, status: 'PENDING', billingType: 'UNDEFINED', value: s.value, netValue: null, externalReference: s.externalReference, invoiceUrl: `https://sandbox.test/i/${pid}`, dueDate, deleted: false, subscription: subId });
    return pid;
  },
  async listSubscriptionPayments(subId) { return [...mem.payments.values()].filter((p) => p.subscription === subId).map(normalize); },
  async cancelSubscription(subId) {
    const s = mem.subscriptions.get(subId); if (s) s.deleted = true;
    for (const p of mem.payments.values()) if (p.subscription === subId && ['PENDING', 'OVERDUE'].includes(p.status)) p.deleted = true; // Asaas remove as pendentes/vencidas
    mem.calls.push(['cancelSubscription', subId]);
  },
  async pixQrCode(id) {
    const p = mem.payments.get(id);
    // Igual ao Asaas: cobrança paga ou removida não gera QR.
    if (!p || p.deleted || !['PENDING', 'OVERDUE'].includes(p.status)) throw Object.assign(new Error('Esta cobrança não pode mais ser paga.'), { status: 400 });
    return { encodedImage: 'aW1n', payload: '00020126-teste', expirationDate: null };
  },
};

mem.addSubscriptionCharge = (...a) => memory.addSubscriptionCharge(...a); // testes: "o Asaas gerou a cobrança do mês"

/* ---------- Asaas ---------- */
const real = {
  async createCustomer({ name, cpfCnpj, email, mobilePhone, externalReference }) {
    // notificationDisabled: os avisos ao cliente saem do nosso sistema, não do Asaas.
    const c = await asaas('POST', '/customers', { name, cpfCnpj, email, mobilePhone, externalReference, notificationDisabled: true });
    return c.id;
  },
  async createPayment({ customer, value, dueDate, description, externalReference, successUrl }) {
    const body = { customer, billingType: 'UNDEFINED', value, dueDate, description, externalReference }; // UNDEFINED: o cliente escolhe Pix ou cartão na fatura
    try {
      return normalize(await asaas('POST', '/payments', { ...body, callback: { successUrl, autoRedirect: true } }));
    } catch (e) {
      // O redirecionamento de volta exige domínio cadastrado no Asaas (não funciona com localhost): cria sem ele.
      if (e.status === 400 && /callback|successUrl|dom[ií]nio/i.test(e.message)) return normalize(await asaas('POST', '/payments', body));
      throw e;
    }
  },
  async getPayment(id) { return normalize(await asaas('GET', `/payments/${encodeURIComponent(id)}`)); },
  async cancelPayment(id) {
    try { await asaas('DELETE', `/payments/${encodeURIComponent(id)}`); }
    catch (e) { if (e.status !== 404 && e.status !== 400) throw e; } // já paga/removida: quem decide é o sync
  },
  async pixQrCode(id) { return asaas('GET', `/payments/${encodeURIComponent(id)}/pixQrCode`); },
  // Estorno integral (sem 'value'). Falha com 400 se a cobrança não puder ser estornada ou faltar saldo na conta.
  async refundPayment(id, { description } = {}) { return normalize(await asaas('POST', `/payments/${encodeURIComponent(id)}/refund`, { description })); },
  // Assinatura mensal: UNDEFINED = a cada mês o cliente paga a cobrança por Pix ou cartão (sem débito automático).
  async createSubscription({ customer, value, nextDueDate, description, externalReference }) {
    const s = await asaas('POST', '/subscriptions', { customer, billingType: 'UNDEFINED', value, nextDueDate, cycle: 'MONTHLY', description, externalReference });
    return { id: s.id, nextDueDate: s.nextDueDate };
  },
  async listSubscriptionPayments(subId) {
    const r = await asaas('GET', `/subscriptions/${encodeURIComponent(subId)}/payments?limit=100`);
    return (r.data ?? []).map(normalize);
  },
  async cancelSubscription(subId) {
    try { await asaas('DELETE', `/subscriptions/${encodeURIComponent(subId)}`); }
    catch (e) { if (e.status !== 404) throw e; } // já removida
  },
};

export const provider = () => (config.PAYMENT_PROVIDER === 'memory' ? memory : real);

// Estorno pedido mas ainda não concluído: o dinheiro continua na conta e o estorno ainda pode falhar (ex.: saldo).
export const REFUND_IN_PROGRESS = ['REFUND_REQUESTED', 'REFUND_IN_PROGRESS'];

// Status do Asaas -> status interno. "Aprovado" só quando o provedor confirma (CONFIRMED/RECEIVED).
export function mapStatus(p) {
  if (p.deleted) return 'CANCELLED';
  if (REFUND_IN_PROGRESS.includes(p.status)) return 'APPROVED'; // vira REFUNDED só quando o Asaas concluir
  if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(p.status)) return 'APPROVED';
  if (p.status === 'OVERDUE') return 'OVERDUE';
  if (['REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'].includes(p.status)) return 'REFUNDED';
  if (['REPROVED_BY_RISK_ANALYSIS', 'CREDIT_CARD_CAPTURE_REFUSED'].includes(p.status)) return 'DECLINED';
  return 'PENDING';
}
