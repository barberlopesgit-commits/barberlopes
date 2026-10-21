import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { resetDb } from './helpers.js';

beforeAll(resetDb);

describe('rotas públicas', () => {
  it('health responde com o banco no ar', async () => {
    await request(app).get('/health').expect(200, { ok: true });
  });

  it('GET /api/shop devolve os dados de configuração da barbearia', async () => {
    const { body } = await request(app).get('/api/shop').expect(200);
    expect(body).toMatchObject({ name: 'Barbearia Teste', whatsapp: '5511999999999', openHour: 9, closeHour: 20, closedWeekdays: [0], bookingWindowDays: 30 });
    expect(body.slots[0]).toBe('09:00');
    expect(body.slots.at(-1)).toBe('19:00');
  });

  it('serviços e barbeiros vêm do banco, só os ativos', async () => {
    const { body: services } = await request(app).get('/api/services').expect(200);
    expect(services.map((s) => s.id)).toEqual(['cabelo', 'barba']);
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
