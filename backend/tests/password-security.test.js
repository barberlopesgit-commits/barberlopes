import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testOutbox } from '../src/services/email.js';
import { MAX_ATTEMPTS, requestReset } from '../src/services/passwordReset.js';
import { codeFrom, createUser, resetDb, waitForEmail } from './helpers.js';

beforeEach(async () => { await resetDb(); testOutbox().length = 0; });
const post = (path, body) => request(app).post(`/api/auth/password${path}`).send(body);
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('recuperação de senha: segurança', () => {
  it(`depois de ${MAX_ATTEMPTS} códigos errados, nem o certo funciona`, async () => {
    const { user } = await createUser();
    await post('/forgot', { email: user.email }).expect(202);
    const code = codeFrom(await waitForEmail(user.email));
    for (let i = 0; i < MAX_ATTEMPTS; i++) await post('/verify', { email: user.email, code: wrong(code) }).expect(400);
    const { body } = await post('/verify', { email: user.email, code }).expect(400);
    expect(body.message).toMatch(/inválido ou expirado/);
    expect(body).not.toHaveProperty('resetToken');
  });

  it('código expirado não vale', async () => {
    const { user } = await createUser();
    await requestReset(user.email); // direto no serviço: poupa o limite de pedidos por IP deste arquivo
    const code = codeFrom(await waitForEmail(user.email));
    await prisma.passwordReset.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await post('/verify', { email: user.email, code }).expect(400);
  });

  it('o código de uma conta não serve para outra, nem o token de troca', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await post('/forgot', { email: a.user.email }).expect(202);
    const codeA = codeFrom(await waitForEmail(a.user.email));
    await post('/verify', { email: b.user.email, code: codeA }).expect(400); // B nem pediu código
    const { body: { resetToken } } = await post('/verify', { email: a.user.email, code: codeA }).expect(200);
    await post('/reset', { resetToken, password: 'senha-da-conta-a', confirmPassword: 'senha-da-conta-a' }).expect(200);
    // A senha de B continua a mesma.
    await request(app).post('/api/auth/login').send({ email: b.user.email, password: 'senha-da-conta-a' }).expect(401);
    // Token de login não serve como token de troca de senha (finalidade diferente).
    await post('/reset', { resetToken: a.token, password: 'qualquer-senha', confirmPassword: 'qualquer-senha' }).expect(400);
  });

  it('espera 1 min para reenviar; o código novo invalida o anterior', async () => {
    const { user } = await createUser();
    await post('/forgot', { email: user.email }).expect(202);
    const first = codeFrom(await waitForEmail(user.email));
    await post('/forgot', { email: user.email }).expect(202); // dentro do intervalo: ignorado em silêncio
    expect(await waitForEmail(user.email, { after: 1, timeout: 300 })).toBeNull();
    await prisma.passwordReset.updateMany({ where: { userId: user.id }, data: { createdAt: new Date(Date.now() - 2 * 60 * 1000) } });
    await post('/forgot', { email: user.email }).expect(202);
    const second = codeFrom(await waitForEmail(user.email, { after: 1 }));
    if (second !== first) await post('/verify', { email: user.email, code: first }).expect(400);
    await post('/verify', { email: user.email, code: second }).expect(200);
  });

  it('valida o formato dos dados', async () => {
    await post('/verify', { email: 'x@teste.com', code: '12ab56' }).expect(400);
    await post('/reset', { resetToken: 'curto', password: 'nova-senha-123', confirmPassword: 'nova-senha-123' }).expect(400);
  });
});
