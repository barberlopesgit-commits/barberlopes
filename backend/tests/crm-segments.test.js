import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { createUser, resetDb } from './helpers.js';

let admin;
beforeEach(async () => { await resetDb(); admin = await createUser({ role: 'ADMIN' }); });

const ago = (n) => addDays(nowLocal().date, -n);
// Atendimento direto no banco: o teste controla a data e a situação.
let minute = 540;
const visit = (userId, date, status = 'COMPLETED') => prisma.appointment.create({ data: { userId, barberId: 'rafael', date, time: '09:00', startMin: minute, endMin: (minute += 30), status, priceCents: 5000, duration: 30 } });
const client = async (data = {}) => { const c = await createUser(); await prisma.user.update({ where: { id: c.user.id }, data: { returnMessages: true, ...data } }); return c.user; };
const summary = (days) => request(app).get('/api/admin/crm/segments').set(admin.auth).query(days ? { days } : {}).expect(200).then((r) => Object.fromEntries(r.body.map((s) => [s.id, s])));
const members = (id, days) => request(app).get(`/api/admin/crm/segments/${id}`).set(admin.auth).query(days ? { days } : {}).expect(200).then((r) => r.body.members.map((m) => m.id));

describe('CRM: públicos', () => {
  it('separa inativos, frequentes, faltosos, novos e quem nunca agendou', async () => {
    const sumido = await client(); await visit(sumido.id, ago(120));
    const marcado = await client(); await visit(marcado.id, ago(120)); await visit(marcado.id, addDays(nowLocal().date, 3), 'CONFIRMED');
    const fiel = await client(); for (const d of [10, 40, 70]) await visit(fiel.id, ago(d));
    const faltou = await client(); await visit(faltou.id, ago(5), 'NO_SHOW');
    const novo = await client(); await visit(novo.id, ago(3));
    const nunca = await client();

    expect(await members('inactive')).toEqual([sumido.id]); // quem já tem horário marcado não entra
    expect(await members('frequent')).toEqual([fiel.id]);
    expect(await members('no_show')).toEqual([faltou.id]);
    expect(await members('new')).toEqual([novo.id]);
    expect(await members('never')).toEqual([nunca.id]);
    expect((await members('inactive', 7)).sort()).toEqual([sumido.id, fiel.id].sort()); // o fiel voltou há 10 dias
  });

  it('conta quem pode receber: sem celular, sem aceitar promoções ou conta excluída não recebem', async () => {
    const ok = await client(); await visit(ok.id, ago(100));
    const semCel = await client({ phone: null }); await visit(semCel.id, ago(100));
    const recusou = await client({ returnMessages: false }); await visit(recusou.id, ago(100));
    const excluido = await client({ deletedAt: new Date() }); await visit(excluido.id, ago(100));
    const s = await summary();
    expect(s.inactive).toMatchObject({ total: 3, reachable: 1 });
    const { body } = await request(app).get('/api/admin/crm/segments/inactive').set(admin.auth).expect(200);
    expect(body.members.find((m) => m.id === semCel.id)).toMatchObject({ reachable: false, reason: 'sem celular' });
    expect(body.members.find((m) => m.id === recusou.id)).toMatchObject({ reachable: false, reason: 'não aceita promoções' });
  });

  it('VIP ativos, ex-VIP e quem comprou na loja', async () => {
    const plan = await prisma.vipPlan.create({ data: { name: 'Ouro', priceCents: 9900 } });
    const vip = await client(), ex = await client(), comprou = await client();
    await prisma.subscription.create({ data: { userId: vip.id, planId: plan.id, planName: 'Ouro', priceCents: 9900, status: 'ACTIVE' } });
    await prisma.subscription.create({ data: { userId: ex.id, planId: plan.id, planName: 'Ouro', priceCents: 9900, status: 'CANCELLED' } });
    expect(await members('vip_active')).toEqual([vip.id]);
    expect(await members('vip_former')).toEqual([ex.id]);
    await prisma.order.create({ data: { userId: comprou.id, status: 'DELIVERED', totalCents: 3000, idempotencyKey: 'k1', expiresAt: new Date() } });
    expect(await members('store')).toEqual([comprou.id]);
  });

  it('planilha para o Excel, sem virar fórmula, e só para administrador', async () => {
    const c = await client({ name: '=HYPERLINK("x")' }); await visit(c.id, ago(100));
    const res = await request(app).get('/api/admin/crm/segments/inactive/export').set(admin.auth).buffer(true)
      .parse((r, cb) => { let s = ''; r.setEncoding('utf8'); r.on('data', (d) => { s += d; }); r.on('end', () => cb(null, s)); }).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body.charCodeAt(0)).toBe(0xFEFF);
    expect(res.body).toContain(`"'=HYPERLINK(""x"")"`);
    const other = await createUser();
    await request(app).get('/api/admin/crm/segments').set(other.auth).expect(403);
    await request(app).get('/api/admin/crm/segments/nada').set(admin.auth).expect(400);
  });

  it('cadastro: promoções só com a caixa marcada', async () => {
    const reg = (email, extra = {}) => request(app).post('/api/auth/register').send({ name: 'Novo Cliente', email, password: 'senha-forte-123', ...extra }).expect(201).then((r) => r.body.user);
    expect((await reg('sem@teste.com')).returnMessages).toBe(false);
    expect((await reg('com@teste.com', { acceptsPromos: true })).returnMessages).toBe(true);
  });
});
