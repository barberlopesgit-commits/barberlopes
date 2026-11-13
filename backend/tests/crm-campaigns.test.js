import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { processCampaigns } from '../src/services/campaigns.js';
import { grantDiscount, endOfDay } from '../src/services/discount.js';
import { completeAsOwner, createUser, nextOpenDate, resetDb } from './helpers.js';

let admin;
beforeEach(async () => { await resetDb(); admin = await createUser({ role: 'ADMIN' }); });

const today = () => nowLocal().date;
const at = (h, date = today()) => ({ date, min: h * 60 });
let minute = 540;
const oldVisit = (userId) => prisma.appointment.create({ data: { userId, barberId: 'rafael', date: addDays(today(), -120), time: '09:00', startMin: minute, endMin: (minute += 30), status: 'COMPLETED', priceCents: 5000, duration: 30 } });
// Cliente inativo há 120 dias que aceitou promoções.
async function inactive(data = {}) {
  const c = await createUser();
  await prisma.user.update({ where: { id: c.user.id }, data: { returnMessages: true, ...data } });
  await oldVisit(c.user.id);
  return c;
}
const create = (body = {}) => request(app).post('/api/admin/crm/campaigns').set(admin.auth)
  .send({ name: 'Volta', segment: 'inactive', days: 90, message: 'Sentimos sua falta!', ...body });
const recipients = (campaignId) => prisma.campaignRecipient.findMany({ where: { campaignId }, orderBy: { id: 'asc' } });
const list = () => request(app).get('/api/admin/crm/campaigns').set(admin.auth).expect(200).then((r) => r.body);
const sentTo = (userId) => prisma.notification.findMany({ where: { userId, message: { contains: 'Sentimos sua falta' } } });

describe('CRM: campanhas', () => {
  it('cria só para quem pode receber e valida a mensagem e o desconto', async () => {
    const a = await inactive(), b = await inactive();
    await inactive({ phone: null }); await inactive({ returnMessages: false });
    await create({ message: 'oi' }).expect(400);
    await create({ discountPct: 60 }).expect(400);
    await create({ message: 'x'.repeat(301) }).expect(400);
    const { body: c } = await create().expect(201);
    expect((await recipients(c.id)).map((r) => r.userId).sort()).toEqual([a.user.id, b.user.id].sort());
    await request(app).post('/api/admin/crm/campaigns').set(admin.auth).send({ name: 'Vazia', segment: 'vip_active', message: 'Olá VIPs!' }).expect(400);
    const client = await createUser();
    await request(app).post('/api/admin/crm/campaigns').set(client.auth).send({ name: 'x', segment: 'inactive', message: 'teste 123' }).expect(403);
  });

  it('envia só das 9h às 20h, respeita o limite do dia, coloca nome, desconto e link e termina a campanha', async () => {
    const people = [await inactive(), await inactive(), await inactive()];
    await request(app).put('/api/admin/crm/settings').set(admin.auth).send({ dailyLimit: 2 }).expect(200);
    const { body: c } = await create({ discountPct: 15, discountDays: 7 }).expect(201);

    expect((await processCampaigns(at(8), { gapMs: 0 })).sent).toBe(0); // antes das 9h
    expect((await processCampaigns(at(20), { gapMs: 0 })).sent).toBe(0); // depois das 20h
    expect((await processCampaigns(at(10), { gapMs: 0 })).sent).toBe(2);
    expect((await processCampaigns(at(11), { gapMs: 0 })).sent).toBe(0); // limite do dia atingido

    const received = [];
    for (const p of people) if ((await sentTo(p.user.id)).length) received.push(p);
    expect(received).toHaveLength(2);
    const [first] = received;
    const [msg] = await sentTo(first.user.id);
    expect(msg.message).toContain(`Olá, ${first.user.name.split(' ')[0]}!`);
    expect(msg.message).toContain('15% de desconto');
    expect(msg.message).toContain('/agendar');
    expect(msg.message).toContain('Para não receber promoções');
    const u = await prisma.user.findUnique({ where: { id: first.user.id } });
    expect(u).toMatchObject({ returnDiscountPct: 15, discountCampaignId: c.id });

    expect((await list())[0]).toMatchObject({ status: 'sending', total: 3, sent: 2, pending: 1 });
    expect((await processCampaigns(at(10, addDays(today(), 1)), { gapMs: 0 })).sent).toBe(1); // continua no dia seguinte
    expect((await list())[0]).toMatchObject({ status: 'done', sent: 3, pending: 0 });
  });

  it('confere na hora de enviar: quem desligou as promoções ou excluiu a conta é pulado', async () => {
    const a = await inactive(), b = await inactive();
    const { body: c } = await create().expect(201);
    await request(app).put('/api/users/me').set(a.auth).send({ returnMessages: false }).expect(200);
    await processCampaigns(at(10), { gapMs: 0 });
    const r = await recipients(c.id);
    expect(r.find((x) => x.userId === a.user.id)).toMatchObject({ status: 'SKIPPED' });
    expect(r.find((x) => x.userId === b.user.id)).toMatchObject({ status: 'SENT' });
    expect(await sentTo(a.user.id)).toHaveLength(0);
  });

  it('pausar, retomar e cancelar', async () => {
    await inactive(); await inactive();
    const { body: c } = await create().expect(201);
    const act = (action, code = 204) => request(app).post(`/api/admin/crm/campaigns/${c.id}/${action}`).set(admin.auth).expect(code);
    await act('pause');
    expect((await processCampaigns(at(10), { gapMs: 0 })).sent).toBe(0);
    await act('pause', 409);
    await act('resume');
    await prisma.setting.upsert({ where: { key: 'crm_daily_limit' }, update: { value: '1' }, create: { key: 'crm_daily_limit', value: '1' } });
    expect((await processCampaigns(at(10), { gapMs: 0 })).sent).toBe(1);
    await act('cancel');
    expect((await list())[0]).toMatchObject({ status: 'cancelled', sent: 1, skipped: 1, pending: 0 });
    await act('resume', 409);
  });

  it('resultado: quem voltou a agendar depois da mensagem, faturamento e uso do desconto da campanha', async () => {
    const a = await inactive(), b = await inactive();
    const { body: c } = await create({ discountPct: 10, discountDays: 7 }).expect(201);
    await processCampaigns(at(10), { gapMs: 0 });
    const { body: appt } = await request(app).post('/api/appointments').set(a.auth)
      .send({ serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: '10:00' }).expect(201);
    expect(appt.price).toBe(45); // 50 com 10%
    expect((await prisma.appointment.findUnique({ where: { id: appt.id } })).discountCampaignId).toBe(c.id);
    expect((await list())[0]).toMatchObject({ returned: 1, revenue: 0, discountUsed: 1 });
    await completeAsOwner(admin, appt.id, 'PIX');
    expect((await list())[0]).toMatchObject({ returned: 1, revenue: 45, discountUsed: 1 });
    expect(b).toBeTruthy();
  });

  it('um desconto só por cliente: fica sempre o melhor válido', async () => {
    const c = await createUser();
    const until = (d) => endOfDay(addDays(today(), d));
    await grantDiscount(prisma, c.user.id, { pct: 20, until: until(5), campaignId: 'camp-a' });
    await grantDiscount(prisma, c.user.id, { pct: 10, until: until(9) }); // convite de 15 dias menor não substitui
    expect(await prisma.user.findUnique({ where: { id: c.user.id } })).toMatchObject({ returnDiscountPct: 20, discountCampaignId: 'camp-a' });
    await grantDiscount(prisma, c.user.id, { pct: 25, until: until(3), campaignId: 'camp-b' }); // maior substitui
    expect(await prisma.user.findUnique({ where: { id: c.user.id } })).toMatchObject({ returnDiscountPct: 25, discountCampaignId: 'camp-b' });
  });
});
