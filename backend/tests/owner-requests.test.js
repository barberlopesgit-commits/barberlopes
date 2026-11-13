import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal, weekday } from '../src/lib/time.js';
import { sendFollowUps } from '../src/services/reminders.js';
import { bringToToday, createUser, nextOpenDate, resetDb } from './helpers.js';

// Pedidos do dono da barbearia: previsão do barbeiro, infantil, horário antes do barbeiro,
// pagamento registrado pelo dono e mensagem de retorno 15 dias depois.
let admin, client, rafael;
beforeEach(async () => {
  await resetDb();
  [admin, client, rafael] = await Promise.all([createUser({ role: 'ADMIN' }), createUser(), createUser({ role: 'BARBER', barberId: 'rafael' })]);
});
const book = (time, serviceIds = ['cabelo'], barberId = 'rafael', u = client) =>
  request(app).post('/api/appointments').set(u.auth).send({ serviceIds, barberId, date: nextOpenDate(), time }).expect(201).then((r) => r.body);
const rule = (b) => request(app).put('/api/admin/finance/commission-rules').set(admin.auth).send(b).expect(200);
const forecast = (u = rafael) => request(app).get('/api/barber/commissions/forecast').set(u.auth);

describe('previsão da semana e do mês para o barbeiro', () => {
  it('soma os agendamentos confirmados de hoje até o fim da semana e do mês com as regras de comissão', async () => {
    const a1 = await book('10:00', ['cabelo', 'barba']); // 50 + 40
    const a2 = await book('14:00', ['cabelo']); // 50
    const other = await book('16:00', ['cabelo'], 'bruno'); // de outro barbeiro: não conta
    await Promise.all([bringToToday(a1.id), bringToToday(a2.id), bringToToday(other.id)]);
    expect((await forecast().expect(200)).body).toMatchObject({ week: { appointments: 2, gross: 140, commission: null }, month: { appointments: 2, commission: null } }); // sem regra ainda

    await rule({ barberId: null, serviceId: null, percent: 40 });
    await rule({ barberId: 'rafael', serviceId: 'barba', fixed: 10 });
    const { body } = await forecast().expect(200);
    expect(body.month).toMatchObject({ appointments: 2, gross: 140, commission: 50, from: nowLocal().date }); // 20 + 10 + 20
    expect(body.week).toMatchObject({ appointments: 2, commission: 50 }); // hoje entra na semana
    expect(body.month.to.slice(0, 7)).toBe(nowLocal().date.slice(0, 7));
    expect(weekday(body.week.to)).toBe(0); // a semana termina no domingo

    // dia 15 do mês que vem: fora da semana e do mês
    const [y, m] = nowLocal().date.split('-').map(Number);
    await prisma.appointment.update({ where: { id: a2.id }, data: { date: new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10) } });
    expect((await forecast().expect(200)).body).toMatchObject({ week: { appointments: 1, commission: 30 }, month: { appointments: 1, commission: 30 } });
    await forecast(client).expect(403);
  });
});

describe('barbeiro que corta infantil', () => {
  it('o dono marca no painel e aparece no site e na escolha do barbeiro', async () => {
    await request(app).patch('/api/admin/barbers/bruno').set(client.auth).send({ kids: true }).expect(403);
    const { body } = await request(app).patch('/api/admin/barbers/bruno').set(admin.auth).send({ kids: true }).expect(200);
    expect(body.kids).toBe(true);
    const { body: list } = await request(app).get('/api/barbers').expect(200);
    expect(list.find((b) => b.id === 'bruno').kids).toBe(true);
    expect(list.find((b) => b.id === 'rafael').kids).toBe(false);
  });
});

describe('horário antes do barbeiro', () => {
  it('lista só os barbeiros livres para começar naquele horário', async () => {
    await book('10:00', ['cabelo', 'barba']); // Rafael ocupado 10:00–11:15 (45 + 30 min)
    await prisma.barber.update({ where: { id: 'bruno' }, data: { kids: true } });
    const at = (time, serviceIds = 'cabelo') => request(app).get('/api/appointments/barbers-at').set(client.auth).query({ date: nextOpenDate(), time, serviceIds }).expect(200).then((r) => r.body);
    const ids = (list) => list.map((b) => b.id).sort();
    expect(ids(await at('10:00'))).toEqual(['bruno']);
    expect(await at('10:00')).toEqual([{ id: 'bruno', name: 'Bruno', role: '', kids: true, photo: null }]);
    expect(ids(await at('09:00', 'cabelo,barba'))).toEqual(['bruno']); // 09:00–10:15 cruza com o Rafael
    expect(ids(await at('11:30'))).toEqual(['bruno', 'rafael']);
    expect(await at('10:03')).toEqual([]); // fora dos horários oferecidos
    await request(app).get('/api/appointments/barbers-at').query({ date: nextOpenDate(), time: '10:00' }).expect(401);

    // "Sem preferência" no horário escolhido reserva com um dos livres
    const other = await createUser(); // o próprio cliente já tem horário às 10:00
    const { body: a } = await request(app).post('/api/appointments').set(other.auth).send({ serviceIds: ['cabelo'], barberId: 'any', date: nextOpenDate(), time: '10:00' }).expect(201);
    expect(a.barberId).toBe('bruno'); // o Rafael está ocupado
  });
});

describe('pagamento registrado pelo dono', () => {
  const pay = (id, method, u = admin) => request(app).post(`/api/admin/appointments/${id}/complete`).set(u.auth).send(method ? { method } : {});
  const entryOf = (id) => prisma.financialEntry.findUnique({ where: { sourceType_sourceId: { sourceType: 'appointment', sourceId: id } } });

  it('conclui o atendimento do dia, marca recebido com a forma e gera a comissão; dá para corrigir a forma', async () => {
    await rule({ barberId: null, serviceId: null, percent: 40 });
    const a = await book('10:00', ['cabelo']);
    await pay(a.id, 'PIX').expect(409); // dia futuro
    await bringToToday(a.id);
    await pay(a.id, 'PIX', client).expect(403);
    await pay(a.id, 'FIADO').expect(400);
    const { body } = await pay(a.id, 'PIX').expect(200);
    expect(body).toMatchObject({ status: 'completed', payment: { status: 'settled', method: 'PIX', amount: 50 } });
    expect(await entryOf(a.id)).toMatchObject({ status: 'SETTLED', method: 'PIX', amountCents: 5000, settledOn: nowLocal().date });
    expect(await prisma.commission.findMany({ where: { appointmentId: a.id }, select: { commissionCents: true } })).toEqual([{ commissionCents: 2000 }]);

    await pay(a.id, 'CASH').expect(200); // corrige a forma
    expect((await entryOf(a.id)).method).toBe('CASH');
    expect(await prisma.commission.count({ where: { appointmentId: a.id } })).toBe(1); // não duplica

    const { body: day } = await request(app).get('/api/admin/appointments').set(admin.auth).query({ from: nowLocal().date }).expect(200);
    expect(day.appointments.find((x) => x.id === a.id).payment).toEqual({ status: 'settled', method: 'CASH', amount: 50 });
  });

  it('concluir sem forma deixa a receber até o dono registrar; cancelado não conclui', async () => {
    const a = await book('10:00', ['cabelo']);
    await bringToToday(a.id);
    const { body: list } = await request(app).get('/api/admin/appointments').set(admin.auth).query({ from: nowLocal().date }).expect(200);
    expect(list.appointments.find((x) => x.id === a.id)).toMatchObject({ status: 'confirmed', toCharge: 50, payment: null }); // o dono vê quanto cobrar
    expect((await pay(a.id).expect(200)).body).toMatchObject({ status: 'completed', toCharge: 50, payment: { status: 'pending', method: null } });
    expect((await entryOf(a.id)).status).toBe('PENDING');
    await pay(a.id, 'DEBIT_CARD').expect(200);
    expect(await entryOf(a.id)).toMatchObject({ status: 'SETTLED', method: 'DEBIT_CARD' });

    const c = await book('14:00', ['cabelo']);
    await request(app).patch(`/api/appointments/${c.id}/cancel`).set(client.auth).expect(200);
    await pay(c.id, 'CASH').expect(409);
  });

  it('aviso de recebimento leva à lista dos que faltam confirmar, de qualquer dia, e some ao dar baixa', async () => {
    const list = () => request(app).get('/api/admin/appointments').set(admin.auth).query({ pending: 'true' }).expect(200).then((r) => r.body.appointments);
    const alert = async () => (await request(app).get('/api/admin/overview').set(admin.auth).expect(200)).body.attention.find((x) => x.view === 'pending');
    const old = await book('10:00', ['cabelo']), recent = await book('11:00', ['barba']);
    await bringToToday(old.id); await bringToToday(recent.id);
    await pay(old.id).expect(200); await pay(recent.id).expect(200);
    const longAgo = addDays(nowLocal().date, -3);
    await prisma.appointment.update({ where: { id: old.id }, data: { date: longAgo } });
    await prisma.financialEntry.update({ where: { id: (await entryOf(old.id)).id }, data: { date: longAgo } });
    await prisma.financialEntry.create({ data: { type: 'INCOME', activity: 'BARBERSHOP', category: 'Outros', description: 'Manual', amountCents: 1000, date: longAgo, status: 'PENDING' } }); // lançamento manual não é atendimento

    expect(await alert()).toMatchObject({ area: 'appointments', text: '1 atendimento aguardando recebimento e confirmação no caixa.' });
    const waiting = await list();
    expect(waiting.map((a) => a.id)).toEqual([old.id]); // os mesmos do aviso
    expect(waiting[0]).toMatchObject({ date: longAgo, payment: { status: 'pending', amount: 50 } });

    await pay(old.id, 'PIX').expect(200);
    expect(await list()).toEqual([]);
    expect(await alert()).toBeUndefined();
    await request(app).get('/api/admin/appointments').set(client.auth).query({ pending: 'true' }).expect(403);
  });
});

describe('mensagem de retorno 15 dias depois', () => {
  const today = nowLocal().date;
  let n = 0;
  const completed = async (userId, date, barberId = 'rafael') => {
    const start = 9 * 60 + (n++ % 20) * 30; // horários diferentes: não esbarra na trava de sobreposição
    return prisma.appointment.create({ data: { userId, barberId, date, time: '09:00', startMin: start, endMin: start + 30, status: 'COMPLETED', priceCents: 5000, duration: 30 } });
  };
  const messages = (u) => prisma.notification.findMany({ where: { userId: u.user.id, message: { contains: 'Já faz 15 dias' } } });

  it('envia uma vez só, 15 dias depois, convidando a agendar', async () => {
    const a = await completed(client.user.id, addDays(today, -15));
    await sendFollowUps({ date: today, min: 10 * 60 });
    const sent = await messages(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].message).toContain(`Olá, ${client.user.name.split(' ')[0]}!`);
    expect(sent[0].message).toContain('/agendar');
    expect((await prisma.appointment.findUnique({ where: { id: a.id } })).followUpSentAt).not.toBeNull();
    await sendFollowUps({ date: today, min: 10 * 60 });
    expect(await messages(client)).toHaveLength(1);
  });

  it('não envia fora do horário comercial, para atendimentos antigos, nem para quem já marcou ou voltou', async () => {
    const [marcou, voltou, antigo] = await Promise.all([createUser(), createUser(), createUser()]);
    await completed(client.user.id, addDays(today, -15));
    await sendFollowUps({ date: today, min: 22 * 60 }); // 22h: espera o horário comercial
    expect(await messages(client)).toHaveLength(0);

    await completed(marcou.user.id, addDays(today, -15));
    await prisma.appointment.create({ data: { userId: marcou.user.id, barberId: 'bruno', date: addDays(today, 3), time: '10:00', startMin: 600, endMin: 630, priceCents: 5000, duration: 30 } });
    const first = await completed(voltou.user.id, addDays(today, -15));
    await completed(voltou.user.id, addDays(today, -5), 'bruno');
    await completed(antigo.user.id, addDays(today, -40)); // de antes da função existir
    await sendFollowUps({ date: today, min: 10 * 60 });

    expect(await messages(client)).toHaveLength(1);
    expect(await messages(marcou)).toHaveLength(0);
    expect(await messages(voltou)).toHaveLength(0);
    expect(await messages(antigo)).toHaveLength(0);
    expect((await prisma.appointment.findUnique({ where: { id: first.id } })).followUpSentAt).not.toBeNull(); // tratado, sem mensagem
  });
});
