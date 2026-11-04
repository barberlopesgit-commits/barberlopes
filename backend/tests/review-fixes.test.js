import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { spawnSync } from 'node:child_process';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { reconcilePending, retryFailedWebhooks } from '../src/services/orders.js';
import { bringToToday, completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';
import { checkoutAs, event, makeProduct, providerPayment, waitStatus, webhook } from './orders-helpers.js';
import { testDatabaseUrl } from './env.js';

// Correções da revisão das partes críticas (pagamentos, estornos, comissões e permissões).
beforeEach(async () => {
  await resetDb();
  const m = testPayments();
  m.calls.length = 0; delete m.refundFails; delete m.refundPending; delete m.getFails;
});

async function paidOrder() {
  const p = await makeProduct({ stock: 3, price: 40 });
  const c = await createUser();
  const { body: order } = await checkoutAs(c, { items: [{ variantId: p.variantId, qty: 1 }] }).expect(201);
  const pay = await providerPayment(order.id);
  pay.status = 'RECEIVED'; pay.billingType = 'PIX';
  await request(app).post(`/api/admin/orders/${order.id}/refresh`).set(p.admin.auth).expect(200);
  return { ...p, c, order, pay };
}
const refund = (ctx) => request(app).post(`/api/admin/orders/${ctx.order.id}/refund`).set(ctx.admin.auth).send({});
const refundNotices = (u) => prisma.notification.count({ where: { userId: u.user.id, message: { contains: 'estornado' } } });
const orderStatus = async (id) => (await prisma.order.findUnique({ where: { id } })).status;
const storeEntry = () => prisma.financialEntry.findFirst({ where: { activity: 'STORE' } });

describe('ADMIN_EMAIL', () => {
  // O script roda num processo separado, sempre no banco de testes.
  const createAdmin = (email) => {
    const env = { ...process.env, DATABASE_URL: testDatabaseUrl() };
    return spawnSync(process.execPath, ['scripts/create-admin.js', email, '--bootstrap'], { env, encoding: 'utf8' });
  };
  const roleOf = async (u) => (await prisma.user.findUnique({ where: { id: u.user.id } })).role;

  it('só cria o primeiro administrador: com um já existente, não promove ninguém (nem quem pegar o e-mail depois)', async () => {
    const first = await createUser(), other = await createUser();
    expect(createAdmin(first.user.email).status).toBe(0);
    expect(await roleOf(first)).toBe('ADMIN');
    const r = createAdmin(other.user.email);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('já existe administrador');
    expect(await roleOf(other)).toBe('CLIENT');
  });
});

describe('comissões', () => {
  it('a primeira regra gera na hora as comissões dos atendimentos já concluídos', async () => {
    const [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
    const { body: a } = await request(app).post('/api/appointments').set(client.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: '10:00' }).expect(201);
    await completeAsOwner(admin, a.id);
    expect(await prisma.commission.count()).toBe(0); // ainda sem regra
    await request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    expect(await prisma.commission.findMany({ select: { commissionCents: true, status: true } })).toEqual([{ commissionCents: 2000, status: 'PENDING' }]); // 40% de 50
  });

  it('só o dono conclui, a partir do dia do atendimento; o barbeiro não conclui e só marca falta no próprio dia', async () => {
    const [admin, client, barber] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' })]);
    const { body: a } = await request(app).post('/api/appointments').set(client.auth).send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: '10:00' }).expect(201);
    const status = (s) => request(app).patch(`/api/barber/appointments/${a.id}/status`).set(barber.auth).send({ status: s });
    await status('completed').expect(400); // concluir é do dono
    expect((await status('no_show').expect(409)).body.message).toContain('a partir do dia do atendimento');
    const complete = () => request(app).post(`/api/admin/appointments/${a.id}/complete`).set(admin.auth).send({ method: 'CASH' });
    expect((await complete().expect(409)).body.message).toContain('a partir do dia do atendimento');
    expect(await prisma.financialEntry.count()).toBe(0);
    await bringToToday(a.id);
    await complete().expect(200); // no próprio dia pode, mesmo antes do horário
  });
});

describe('estornos', () => {
  it('estorno em andamento: continua pago, nada sai do financeiro e o cliente só é avisado quando o Asaas concluir', async () => {
    const ctx = await paidOrder();
    testPayments().refundPending = true;
    expect((await refund(ctx).expect(409)).body.message).toContain('em andamento');
    expect(await orderStatus(ctx.order.id)).toBe('PAID');
    expect((await storeEntry()).status).toBe('SETTLED');
    await refund(ctx).expect(409); // clicar de novo não pede outro estorno
    expect(testPayments().calls.filter(([c]) => c === 'refundPayment')).toHaveLength(1);
    expect(await refundNotices(ctx.c)).toBe(0);

    ctx.pay.status = 'REFUNDED'; // o Asaas concluiu; sem webhook, a rotina de conferência pega
    await prisma.$executeRaw`UPDATE "Payment" SET "updatedAt" = now() - interval '5 minutes'`;
    await reconcilePending();
    expect(await orderStatus(ctx.order.id)).toBe('REFUNDED');
    expect((await storeEntry()).status).toBe('CANCELLED');
    await expect.poll(() => refundNotices(ctx.c)).toBe(1);
  });

  it('estorno que falha no Asaas depois de pedido: o pedido continua pago', async () => {
    const ctx = await paidOrder();
    testPayments().refundPending = true;
    await refund(ctx).expect(409);
    ctx.pay.status = 'RECEIVED'; // o Asaas desfez o estorno (ex.: saldo insuficiente)
    await request(app).post(`/api/admin/orders/${ctx.order.id}/refresh`).set(ctx.admin.auth).expect(200);
    expect(await orderStatus(ctx.order.id)).toBe('PAID');
    expect((await storeEntry()).status).toBe('SETTLED');
    expect(await refundNotices(ctx.c)).toBe(0);
  });

  it('estorno feito pelo painel do Asaas também avisa o cliente, uma vez', async () => {
    const ctx = await paidOrder();
    ctx.pay.status = 'REFUNDED';
    await webhook(event(ctx.pay.id, 'PAYMENT_REFUNDED')).expect(200);
    expect(await waitStatus(ctx.order.id, 'REFUNDED')).toBe('REFUNDED');
    await request(app).post(`/api/admin/orders/${ctx.order.id}/refresh`).set(ctx.admin.auth).expect(200);
    await expect.poll(() => refundNotices(ctx.c)).toBe(1);
  });
});

describe('webhook que falhou ao processar', () => {
  it('é processado de novo no reenvio do Asaas e pela rotina (não fica perdido como "repetido")', async () => {
    const ctx = await paidOrder();
    ctx.pay.status = 'REFUNDED';
    const evt = event(ctx.pay.id, 'PAYMENT_REFUNDED');
    testPayments().getFails = 1; // o Asaas não respondeu naquele segundo
    await webhook(evt).expect(200);
    await expect.poll(async () => (await prisma.webhookEvent.findUnique({ where: { id: evt.id } })).error).toContain('fora do ar');
    expect(await orderStatus(ctx.order.id)).toBe('PAID');

    const { body } = await webhook(evt).expect(200); // reenvio do mesmo evento
    expect(body.duplicate).toBe(false);
    expect(await waitStatus(ctx.order.id, 'REFUNDED')).toBe('REFUNDED');
    expect((await webhook(evt).expect(200)).body.duplicate).toBe(true); // já processado: agora sim é repetido

    // Sem reenvio: a rotina reprocessa os que falharam.
    const ctx2 = await paidOrder();
    ctx2.pay.status = 'REFUNDED';
    const evt2 = event(ctx2.pay.id, 'PAYMENT_REFUNDED');
    testPayments().getFails = 1;
    await webhook(evt2).expect(200);
    await expect.poll(async () => (await prisma.webhookEvent.findUnique({ where: { id: evt2.id } })).error).toBeTruthy();
    await prisma.webhookEvent.update({ where: { id: evt2.id }, data: { receivedAt: new Date(Date.now() - 5 * 60 * 1000) } });
    await retryFailedWebhooks();
    expect(await orderStatus(ctx2.order.id)).toBe('REFUNDED');
    expect((await prisma.webhookEvent.findUnique({ where: { id: evt2.id } })).processedAt).not.toBeNull();
  });
});
