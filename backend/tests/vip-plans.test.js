import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testPayments } from '../src/services/paymentProvider.js';
import { createUser, resetDb } from './helpers.js';
import { createPlan, subscribeAs } from './vip-helpers.js';

let admin, client;
beforeEach(async () => {
  await resetDb();
  testPayments().calls.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});

describe('VIP: planos (admin)', () => {
  it('só o admin cria; o site lista só os ativos, com serviços incluídos e quantidades', async () => {
    await createPlan(client).expect(403);
    const { body: plan } = await createPlan(admin).expect(201);
    expect(plan).toMatchObject({ name: 'VIP Imperial', price: 99.9, status: 'active', benefits: ['1 corte por mês', 'Barba ilimitada'] });
    expect(plan.services).toEqual(expect.arrayContaining([
      expect.objectContaining({ serviceId: 'cabelo', quantityPerCycle: 1, name: 'Corte de cabelo' }),
      expect.objectContaining({ serviceId: 'sobrancelha', quantityPerCycle: null }),
    ]));
    await createPlan(admin, { name: 'Rascunho', status: 'inactive' }).expect(201);
    const { body: pub } = await request(app).get('/api/vip/plans').expect(200);
    expect(pub.map((p) => p.name)).toEqual(['VIP Imperial']);
    expect(pub[0]).not.toHaveProperty('status');
  });

  it('valida: mínimo do meio de pagamento (R$ 5,00), serviço repetido ou inexistente', async () => {
    await createPlan(admin, { price: 4.99 }).expect(400);
    await createPlan(admin, { services: [{ serviceId: 'cabelo', quantityPerCycle: 1 }, { serviceId: 'cabelo', quantityPerCycle: 2 }] }).expect(400);
    await createPlan(admin, { services: [{ serviceId: 'nao-existe', quantityPerCycle: 1 }] }).expect(400);
    await createPlan(admin, { services: [{ serviceId: 'cabelo', quantityPerCycle: 0 }] }).expect(400);
  });

  it('editar o preço não muda o valor de quem já assinou; plano com assinante é arquivado, não excluído', async () => {
    const { body: plan } = await createPlan(admin).expect(201);
    await subscribeAs(client, plan.id).expect(201);
    await request(app).patch(`/api/admin/vip/plans/${plan.id}`).set(admin.auth).send({ price: 129.9 }).expect(200);
    expect((await prisma.subscription.findFirst()).priceCents).toBe(9990); // congelado na adesão
    await request(app).delete(`/api/admin/vip/plans/${plan.id}`).set(admin.auth).expect(409);
    const { body } = await request(app).patch(`/api/admin/vip/plans/${plan.id}`).set(admin.auth).send({ status: 'archived' }).expect(200);
    expect(body).toMatchObject({ status: 'archived', subscribers: { pending: 1 } });
    const { body: empty } = await createPlan(admin, { name: 'Sem assinantes' }).expect(201);
    await request(app).delete(`/api/admin/vip/plans/${empty.id}`).set(admin.auth).expect(204);
  });
});
