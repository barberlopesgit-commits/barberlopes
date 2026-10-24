import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { syncAll } from '../src/services/finance.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';

let admin, client, rafael, bruno;
beforeEach(async () => {
  await resetDb();
  [admin, client, rafael, bruno] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser({ role: 'BARBER', barberId: 'bruno' })]);
});
const rule = (b) => request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send(b);
const book = (serviceIds, barberId, time) => request(app).post('/api/appointments').set(client.auth).send({ serviceIds, barberId, date: nextOpenDate(), time }).expect(201).then((r) => r.body);
const complete = async (b, id) => (await bringToToday(id), request(app).patch(`/api/barber/appointments/${id}/status`).set(b.auth).send({ status: 'completed' }).expect(200));
const range = () => ({ from: addDays(nowLocal().date, -10), to: addDays(nowLocal().date, 40) });
const comms = async (q = {}, u = admin) => (await request(app).get('/api/admin/finance/commissions').query({ ...range(), ...q }).set(u.auth).expect(200)).body;

describe('comissões', () => {
  it('regra mais específica vale: barbeiro+serviço > barbeiro > serviço > geral; sem regra = 0', async () => {
    const r0 = await prisma.commission.count();
    expect(r0).toBe(0);
    const a0 = await book(['sobrancelha'], 'bruno', '09:00');
    await complete(bruno, a0.id); // ainda sem regra nenhuma: comissão fica aguardando
    expect(await prisma.commission.count()).toBe(0);
    await rule({ barberId: null, serviceId: null, percent: 40 }).expect(200); // geral
    await rule({ barberId: 'rafael', serviceId: null, percent: 50 }).expect(200);
    await rule({ barberId: null, serviceId: 'cabelo', fixed: 15 }).expect(200);
    await rule({ barberId: 'rafael', serviceId: 'barba', percent: 30 }).expect(200);
    await rule({ barberId: null, serviceId: null, percent: 40, fixed: 5 }).expect(400); // percentual OU fixo
    await rule({ barberId: null, serviceId: null, percent: 120 }).expect(400);

    const a1 = await book(['cabelo', 'barba', 'sobrancelha'], 'rafael', '10:00'); // 50 + 40 + 20
    const a2 = await book(['cabelo', 'barba'], 'bruno', '13:00');
    await complete(rafael, a1.id);
    await complete(bruno, a2.id);
    await syncAll(); await syncAll(); // não duplica
    const { commissions, totals } = await comms();
    const by = (barber, service) => commissions.find((c) => c.barberId === barber && c.service === service);
    expect(by('rafael', 'Corte de cabelo')).toMatchObject({ base: 50, commission: 25, remaining: 25, rule: expect.stringContaining('50%') }); // barbeiro > serviço
    expect(by('rafael', 'Barba')).toMatchObject({ commission: 12 }); // barbeiro+serviço: 30% de 40
    expect(by('rafael', 'Sobrancelha')).toMatchObject({ commission: 10 }); // barbeiro: 50% de 20
    expect(by('bruno', 'Corte de cabelo')).toMatchObject({ commission: 15 }); // serviço: fixo 15
    expect(by('bruno', 'Barba')).toMatchObject({ commission: 16 }); // geral: 40% de 40
    expect(by('bruno', 'Sobrancelha')).toMatchObject({ commission: 8, rule: expect.stringContaining('regra geral') }); // concluído antes das regras: gerado depois, com a regra
    expect(commissions).toHaveLength(6);
    expect(totals).toMatchObject({ pending: 86, paid: 0 });

    // Regra nova não reescreve comissão já gerada.
    await rule({ barberId: 'rafael', serviceId: null, percent: 10 }).expect(200);
    await syncAll();
    expect((await comms({ barberId: 'rafael' })).totals.pending).toBe(47);
  });

  it('pagamento ao barbeiro: marca como pagas de uma vez, não paga duas vezes, cancelamento só de pendente', async () => {
    await rule({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    const a1 = await book(['cabelo'], 'rafael', '10:00');
    const a2 = await book(['barba'], 'rafael', '11:00');
    const a3 = await book(['cabelo'], 'bruno', '13:00'); // mesmo cliente não pode ter dois horários que se cruzam
    for (const [b, a] of [[rafael, a1], [rafael, a2], [bruno, a3]]) await complete(b, a.id);
    const { commissions } = await comms({ barberId: 'rafael' });
    const ids = commissions.map((c) => c.id);
    const brunoId = (await comms({ barberId: 'bruno' })).commissions[0].id;
    const pay = (body) => request(app).post('/api/admin/finance/commissions/pay').set(admin.auth).send({ barberId: 'rafael', method: 'PIX', ...body });
    await pay({ ids: [...ids, brunoId] }).expect(409); // comissão de outro barbeiro no meio: nada é pago
    const [p1, p2] = await Promise.all([pay({ ids }), pay({ ids })]); // dois cliques
    expect([p1.status, p2.status].sort()).toEqual([201, 409]);
    const ok = p1.status === 201 ? p1.body : p2.body;
    expect(ok).toMatchObject({ total: 36, count: 2 }); // 40% de 50 + 40% de 40
    const after = await comms({ barberId: 'rafael' });
    expect(after.totals).toMatchObject({ paid: 36, pending: 0 });
    // Filtrar a lista por "pendentes" não zera o total de pagas do período.
    const onlyPending = await comms({ barberId: 'rafael', status: 'pending' });
    expect(onlyPending.commissions).toHaveLength(0);
    expect(onlyPending.totals).toMatchObject({ paid: 36, pending: 0 });
    expect(after.commissions.every((c) => c.status === 'paid' && c.paidOn)).toBe(true);
    await request(app).post(`/api/admin/finance/commissions/${ids[0]}/cancel`).set(admin.auth).send({ reason: 'teste' }).expect(409); // paga não volta
    await request(app).post(`/api/admin/finance/commissions/${brunoId}/cancel`).set(admin.auth).send({ reason: 'cliente estornou' }).expect(200);
    const { body: payouts } = await request(app).get('/api/admin/finance/payouts').set(admin.auth).expect(200);
    expect(payouts).toEqual([expect.objectContaining({ barberName: 'Rafael', total: 36, count: 2, method: 'PIX' })]);
  });

  it('relatório por barbeiro e lucro estimado; barbeiro vê só as próprias comissões; cliente não acessa', async () => {
    await rule({ barberId: null, serviceId: null, percent: 40 }).expect(200);
    const a1 = await book(['cabelo', 'barba'], 'rafael', '10:00');
    const a2 = await book(['cabelo'], 'bruno', '13:00');
    await complete(rafael, a1.id); await complete(bruno, a2.id);
    const { body: s } = await request(app).get('/api/admin/finance/summary').query(range()).set(admin.auth).expect(200);
    expect(s.totals).toMatchObject({ grossRevenue: 140, commissions: 56, commissionsPending: 56, estimatedProfit: 84 });
    expect(s.byBarber).toEqual([
      expect.objectContaining({ barberId: 'rafael', services: 2, gross: 90, commission: 36, remaining: 54 }),
      expect.objectContaining({ barberId: 'bruno', services: 1, gross: 50, commission: 20, remaining: 30 }),
    ]);
    const { body: onlyRafael } = await request(app).get('/api/admin/finance/summary').query({ ...range(), barberId: 'rafael' }).set(admin.auth).expect(200);
    expect(onlyRafael.totals).toMatchObject({ grossRevenue: 90, commissions: 36, estimatedProfit: 54 });

    const { body: mine } = await request(app).get('/api/barber/commissions').query(range()).set(rafael.auth).expect(200);
    expect(mine.commissions.every((c) => c.barberId === 'rafael')).toBe(true);
    expect(mine.totals.pending).toBe(36);
    await request(app).get('/api/barber/commissions').set(client.auth).expect(403);
    await request(app).get('/api/admin/finance/summary').set(rafael.auth).expect(403);
  });
});
