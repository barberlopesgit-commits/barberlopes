import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { createUser, resetDb } from './helpers.js';

beforeAll(resetDb);

describe('rotas públicas', () => {
  it('health responde com o banco no ar', async () => {
    await request(app).get('/health').expect(200, { ok: true });
  });

  it('GET /api/shop devolve os dados de configuração da barbearia', async () => {
    const { body } = await request(app).get('/api/shop').expect(200);
    expect(body).toMatchObject({ name: 'Barbearia Teste', whatsapp: '5511999999999', bookingWindowDays: 30, stepMinutes: 10, exceptions: [] });
    expect(body.week).toHaveLength(7);
    expect(body.week[0]).toMatchObject({ weekday: 0, open: false });
    expect(body.week[1]).toMatchObject({ weekday: 1, open: true, openTime: '09:00', closeTime: '20:00', breakStart: null });
  });

  it('avisa o site se há pagamento online: sem Asaas, loja, VIP e eventos pagos ficam só na barbearia', async () => {
    const { config } = await import('../src/config.js');
    const saved = { PAYMENT_PROVIDER: config.PAYMENT_PROVIDER, ASAAS_API_KEY: config.ASAAS_API_KEY };
    try {
      expect((await request(app).get('/api/shop').expect(200)).body.onlinePayments).toBe(true);
      Object.assign(config, { PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: undefined });
      expect((await request(app).get('/api/shop').expect(200)).body.onlinePayments).toBe(false);
    } finally { Object.assign(config, saved); }
  });

  it('serviços e barbeiros vêm do banco, só os ativos', async () => {
    const { body: services } = await request(app).get('/api/services').expect(200);
    expect(services.map((s) => s.id)).toEqual(['cabelo', 'barba', 'sobrancelha']); // o desativado não aparece
    expect(services[0]).toMatchObject({ price: 50, duration: 45 });
    const { body: barbers } = await request(app).get('/api/barbers').expect(200);
    expect(barbers.map((b) => b.id)).toEqual(['bruno', 'rafael']);
    expect(barbers[0]).not.toHaveProperty('whatsapp'); // dado interno não vaza
  });

  it('rota inexistente devolve 404 em JSON', async () => {
    const { body } = await request(app).get('/api/nao-existe').expect(404);
    expect(body.message).toBeTruthy();
  });
});

describe('foto do barbeiro no agendamento', () => {
  it('vem do perfil da conta ligada ao barbeiro; sem conta ou sem foto, fica vazia', async () => {
    await resetDb();
    const barber = await createUser({ role: 'BARBER', barberId: 'rafael' });
    await prisma.user.update({ where: { id: barber.user.id }, data: { avatarUrl: '/uploads/media/avatar/abc.webp' } });
    const { body } = await request(app).get('/api/barbers').expect(200);
    expect(body.find((b) => b.id === 'rafael').photo).toMatch(/^https?:\/\/.+\/uploads\/media\/avatar\/abc\.webp$/);
    expect(body.find((b) => b.id === 'bruno').photo).toBeNull();
    expect(JSON.stringify(body)).not.toContain(barber.user.email); // só nome, especialidade e foto
  });
});
