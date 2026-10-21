import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { resetDb } from './helpers.js';

beforeAll(resetDb);
const novo = { name: 'Maria Silva', email: 'Maria@Teste.com', phone: '(11) 98888-7777', password: 'senha-forte-123' };

describe('autenticação', () => {
  it('cadastra, normaliza e-mail/telefone e nunca devolve o hash da senha', async () => {
    const { body } = await request(app).post('/api/auth/register').send(novo).expect(201);
    expect(body.token).toBeTruthy();
    expect(body.user).toMatchObject({ email: 'maria@teste.com', phone: '11988887777', role: 'client' });
    expect(JSON.stringify(body)).not.toContain('scrypt');
    const db = await prisma.user.findUnique({ where: { email: 'maria@teste.com' } });
    expect(db.phone).toBe('5511988887777');
    expect(db.passwordHash).not.toContain(novo.password);
  });

  it('recusa e-mail repetido e senha curta', async () => {
    await request(app).post('/api/auth/register').send(novo).expect(409);
    await request(app).post('/api/auth/register').send({ ...novo, email: 'x@teste.com', password: '123' }).expect(400);
  });

  it('login certo entra; senha errada e e-mail inexistente dão a mesma resposta', async () => {
    await request(app).post('/api/auth/login').send({ email: novo.email, password: novo.password }).expect(200);
    const a = await request(app).post('/api/auth/login').send({ email: novo.email, password: 'errada-123' }).expect(401);
    const b = await request(app).post('/api/auth/login').send({ email: 'ninguem@teste.com', password: 'errada-123' }).expect(401);
    expect(a.body).toEqual(b.body);
  });

  it('rotas protegidas exigem token válido', async () => {
    await request(app).get('/api/users/me').expect(401);
    await request(app).get('/api/users/me').set('Authorization', 'Bearer token-falso').expect(401);
  });

  it('"sair de todos os aparelhos" invalida o token antigo', async () => {
    const { body } = await request(app).post('/api/auth/login').send({ email: novo.email, password: novo.password });
    const auth = { Authorization: `Bearer ${body.token}` };
    await request(app).get('/api/users/me').set(auth).expect(200);
    await request(app).post('/api/auth/logout-all').set(auth).expect(204);
    await request(app).get('/api/users/me').set(auth).expect(401);
  });
});
