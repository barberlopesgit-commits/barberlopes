import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testOutbox } from '../src/services/email.js';
import { PASSWORD, codeFrom, createUser, nextOpenDate, resetDb, waitForEmail } from './helpers.js';

let admin, barber, client;
beforeEach(async () => {
  await resetDb();
  testOutbox().length = 0;
  [admin, barber, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser({ role: 'BARBER', barberId: 'rafael' }), createUser()]);
});
const api = (method, path, who = admin) => request(app)[method](`/api/reception${path}`).set(who.auth);
const newClient = (body = {}, who = admin) => api('post', '/clients', who).send({ name: 'João Balcão', email: 'joao@balcao.com', phone: '(11) 97777-6666', ...body });

describe('recepção: acesso', () => {
  it('só administrador e barbeiro usam a recepção', async () => {
    await api('get', '/clients?q=pessoa', client).expect(403);
    await request(app).get('/api/reception/clients?q=pessoa').expect(401);
    await api('get', '/clients?q=pessoa', barber).expect(200);
    await api('get', '/clients?q=pessoa', admin).expect(200);
  });
});

describe('recepção: cadastro e busca', () => {
  it('cadastra sem senha, sem aceitar promoções, e registra quem cadastrou', async () => {
    const { body } = await newClient({}, barber).expect(201);
    expect(body).toMatchObject({ name: 'João Balcão', email: 'joao@balcao.com', phone: '11977776666', verified: false, hasLogin: false, nextAppointment: null });
    const u = await prisma.user.findUnique({ where: { id: body.id } });
    expect(u).toMatchObject({ role: 'CLIENT', passwordHash: null, returnMessages: false, registeredById: barber.user.id });
  });

  it('e-mail repetido: aponta o cadastro existente; conta da equipe não pode ser usada', async () => {
    const { body } = await newClient({ email: client.user.email }).expect(409);
    expect(body.existingId).toBe(client.user.id);
    const staff = await newClient({ email: barber.user.email }).expect(409);
    expect(staff.body.existingId).toBeUndefined();
    await newClient({ phone: '123' }).expect(400);
  });

  it('confirmar contato só para cliente novo do balcão; quem tem conta própria não precisa', async () => {
    const { body: novo } = await newClient().expect(201);
    expect(novo.newAtCounter).toBe(true);
    const find = async (q) => (await api('get', `/clients?q=${encodeURIComponent(q)}`).expect(200)).body[0];
    expect((await find(client.user.email)).newAtCounter).toBe(false); // criou a conta pelo site
    await prisma.user.update({ where: { id: novo.id }, data: { passwordHash: 'x' } }); // depois criou a senha
    expect((await find('joao@balcao.com')).newAtCounter).toBe(false);
  });

  it('busca por nome, e-mail e WhatsApp; só clientes', async () => {
    const { body: created } = await newClient().expect(201);
    for (const q of ['joão', 'balcao.com', '97777']) {
      const { body } = await api('get', `/clients?q=${encodeURIComponent(q)}`).expect(200);
      expect(body.map((c) => c.id)).toContain(created.id);
    }
    const { body } = await api('get', `/clients?q=${encodeURIComponent(barber.user.name)}`).expect(200);
    expect(body.map((c) => c.id)).not.toContain(barber.user.id);
    await api('get', '/clients?q=a').expect(400);
  });

  it('corrige nome e WhatsApp; trocar o WhatsApp exige nova confirmação; não mexe em conta da equipe', async () => {
    await prisma.user.update({ where: { id: client.user.id }, data: { contactVerifiedAt: new Date() } });
    const same = await api('put', `/clients/${client.user.id}`).send({ name: 'Nome Novo', phone: client.user.phone.slice(2) }).expect(200);
    expect(same.body).toMatchObject({ name: 'Nome Novo', verified: true });
    const changed = await api('put', `/clients/${client.user.id}`).send({ name: 'Nome Novo', phone: '11966665555' }).expect(200);
    expect(changed.body.verified).toBe(false);
    await api('put', `/clients/${barber.user.id}`).send({ name: 'X Y', phone: '11966665555' }).expect(404);
  });
});

describe('recepção: e-mail digitado errado', () => {
  it('não aceita domínio com erro de digitação e sugere o certo (cadastro no balcão e no site)', async () => {
    expect((await newClient({ email: 'joao@gmail.co' }).expect(400)).body.message).toContain('Confira o e-mail: você quis dizer joao@gmail.com?');
    expect((await newClient({ email: 'joao@hotmal.com' }).expect(400)).body.message).toContain('joao@hotmail.com');
    await newClient({ email: 'joao@lopesbarbearia.com.br' }).expect(201); // domínio próprio passa
    const site = await request(app).post('/api/auth/register').send({ name: 'Maria Site', email: 'maria@gmial.com', password: PASSWORD }).expect(400);
    expect(site.body.message).toContain('maria@gmail.com');
  });

  it('corrige o e-mail de quem foi cadastrado no balcão; não mexe no login de quem já tem conta', async () => {
    const { body: c } = await newClient({ email: 'joao@balcao.co' }).expect(201);
    await prisma.user.update({ where: { id: c.id }, data: { contactVerifiedAt: new Date() } });
    const { body } = await api('put', `/clients/${c.id}`).send({ name: c.name, phone: c.phone, email: 'joao@balcao.com' }).expect(200);
    expect(body).toMatchObject({ email: 'joao@balcao.com', verified: false }); // contato novo: confirma de novo
    await api('put', `/clients/${c.id}`).send({ name: c.name, phone: c.phone, email: 'joao@gmail.co' }).expect(400);

    const dup = await api('put', `/clients/${c.id}`).send({ name: c.name, phone: c.phone, email: client.user.email }).expect(409);
    expect(dup.body).toMatchObject({ message: `Este e-mail já é do cadastro de ${client.user.name}. Use aquele cadastro.`, existingId: client.user.id });
    expect((await api('put', `/clients/${c.id}`).send({ name: c.name, phone: c.phone, email: admin.user.email }).expect(409)).body.message).toBe('Este e-mail já está em uso por outra conta.');

    const own = await api('put', `/clients/${client.user.id}`).send({ name: client.user.name, phone: client.user.phone.slice(2), email: 'outro@teste.com' }).expect(409);
    expect(own.body.message).toContain('só ele pode trocar');
  });
});

describe('recepção: confirmação do contato por código', () => {
  it('envia o código ao WhatsApp e ao e-mail, guarda só o hash e confirma com o código certo', async () => {
    const { body: c } = await newClient().expect(201);
    const sent = await api('post', `/clients/${c.id}/code`).expect(200);
    expect(sent.body).toMatchObject({ whatsapp: true, email: true });
    const code = codeFrom(await waitForEmail('joao@balcao.com'));
    expect(JSON.stringify(sent.body)).not.toContain(code);
    const row = await prisma.user.findUnique({ where: { id: c.id } });
    expect(row.contactCodeHash).toBeTruthy();
    expect(row.contactCodeHash).not.toContain(code);
    expect(await prisma.notification.count()).toBe(0); // o código não vai para o histórico de avisos

    const wrong = code === '000000' ? '111111' : '000000';
    await api('post', `/clients/${c.id}/verify`).send({ code: wrong }).expect(400);
    const { body } = await api('post', `/clients/${c.id}/verify`).send({ code }).expect(200);
    expect(body.verified).toBe(true);
    await api('post', `/clients/${c.id}/verify`).send({ code }).expect(400); // o código só vale uma vez
  });

  it('espera 60 s para reenviar e bloqueia depois de 5 tentativas erradas', async () => {
    const { body: c } = await newClient().expect(201);
    await api('post', `/clients/${c.id}/code`).expect(200);
    await api('post', `/clients/${c.id}/code`).expect(429);
    const code = codeFrom(await waitForEmail('joao@balcao.com'));
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await api('post', `/clients/${c.id}/verify`).send({ code: wrong }).expect(400);
    await api('post', `/clients/${c.id}/verify`).send({ code }).expect(400); // esgotou: precisa de um código novo
  });
});

describe('recepção: agendar pelo cliente', () => {
  const book = (userId, who = admin, extra = {}) => api('post', '/appointments', who)
    .send({ userId, serviceIds: ['cabelo'], barberId: 'rafael', date: nextOpenDate(), time: '10:00', ...extra });

  it('o agendamento é do cliente, registra quem marcou e aparece na lista dele', async () => {
    const { body } = await book(client.user.id, barber).expect(201);
    expect(body).toMatchObject({ clientName: client.user.name, bookedBy: barber.user.name, status: 'confirmed', time: '10:00' });
    const a = await prisma.appointment.findUnique({ where: { id: body.id } });
    expect(a).toMatchObject({ userId: client.user.id, createdById: barber.user.id });
    const mine = await request(app).get('/api/appointments').set(client.auth).expect(200);
    expect(mine.body.map((x) => x.id)).toContain(body.id);
  });

  it('mesmas regras do site, com mensagens para a recepção', async () => {
    await book(client.user.id).expect(201);
    const { body } = await book(client.user.id, admin, { barberId: 'bruno' }).expect(409);
    expect(body.message).toBe('O cliente já tem um agendamento que coincide com esse horário.');
    const other = await createUser();
    await book(other.user.id).expect(409); // mesmo barbeiro e horário já ocupados
    await book(barber.user.id).expect(404); // só para clientes
    await book(client.user.id, client).expect(403);
  });

  it('cliente cadastrado no balcão cria a senha depois pelo "Esqueci minha senha" e vê o agendamento', async () => {
    const { body: c } = await newClient().expect(201);
    const { body: appt } = await book(c.id).expect(201);
    await request(app).post('/api/auth/password/forgot').send({ email: 'joao@balcao.com' }).expect(202);
    const code = codeFrom(await waitForEmail('joao@balcao.com'));
    const { body: v } = await request(app).post('/api/auth/password/verify').send({ email: 'joao@balcao.com', code }).expect(200);
    const { body: s } = await request(app).post('/api/auth/password/reset').send({ resetToken: v.resetToken, password: PASSWORD, confirmPassword: PASSWORD }).expect(200);
    const mine = await request(app).get('/api/appointments').set({ Authorization: `Bearer ${s.token}` }).expect(200);
    expect(mine.body.map((x) => x.id)).toEqual([appt.id]);
  });
});

describe('recepção: prévia do plano VIP antes de confirmar', () => {
  it('mostra o que o plano cobre na data escolhida; sem plano, nada', async () => {
    const plan = await prisma.vipPlan.create({ data: { name: 'VIP Corte', priceCents: 9000, status: 'ACTIVE', services: { create: [{ serviceId: 'cabelo', quantityPerCycle: 2 }] } } });
    await request(app).post('/api/admin/sales').set(admin.auth).send({ userId: client.user.id, method: 'PIX', items: [{ kind: 'vip', planId: plan.id }] }).expect(201);
    const date = nextOpenDate(1);
    const { body } = await api('post', '/vip-preview', barber).send({ userId: client.user.id, serviceIds: ['cabelo', 'barba'], date }).expect(200);
    expect(body).toMatchObject({ covered: 50, vip: { planName: 'VIP Corte', state: 'active', services: { cabelo: 'covered' } } });
    expect(body.vip.services.barba).toBeUndefined();
    const other = await createUser();
    expect((await api('post', '/vip-preview').send({ userId: other.user.id, serviceIds: ['cabelo'], date }).expect(200)).body).toEqual({ covered: 0, vip: null });
  });
});
