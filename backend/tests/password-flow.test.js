import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testOutbox } from '../src/services/email.js';
import { PASSWORD, codeFrom, createUser, resetDb, waitForEmail } from './helpers.js';

beforeEach(async () => { await resetDb(); testOutbox().length = 0; });
const post = (path, body) => request(app).post(`/api/auth/password${path}`).send(body);

describe('recuperação de senha: fluxo completo', () => {
  it('não revela se o e-mail existe e não expõe o código em resposta nem em log', async () => {
    const { user } = await createUser();
    const logs = [];
    const spies = ['log', 'error', 'warn', 'info'].map((m) => vi.spyOn(console, m).mockImplementation((...a) => logs.push(a.join(' '))));
    const a = await post('/forgot', { email: user.email }).expect(202);
    const b = await post('/forgot', { email: 'ninguem@teste.com' }).expect(202);
    expect(a.body).toEqual(b.body);
    const mail = await waitForEmail(user.email);
    // Se o e-mail não chegar, mostra o que o servidor registrou (este teste captura o console).
    expect(mail, `e-mail não chegou. Logs capturados:\n${logs.join('\n').slice(0, 2000)}`).not.toBeNull();
    expect(mail.subject).toContain('código');
    const code = codeFrom(mail);
    expect(JSON.stringify(a.body)).not.toContain(code);
    expect(logs.join('\n')).not.toContain(code);
    expect(await waitForEmail('ninguem@teste.com', { timeout: 300 })).toBeNull();
    const row = await prisma.passwordReset.findFirst({ where: { userId: user.id } });
    expect(row.codeHash).not.toContain(code); // guardado só o HMAC
    spies.forEach((s) => s.mockRestore());
  });

  it('código certo -> nova senha -> sessões antigas caem e o login usa a senha nova', async () => {
    const { user, auth: oldSession } = await createUser();
    await post('/forgot', { email: user.email.toUpperCase() }).expect(202); // e-mail normalizado
    const code = codeFrom(await waitForEmail(user.email));
    const { body: { resetToken } } = await post('/verify', { email: user.email, code }).expect(200);
    await post('/reset', { resetToken, password: 'nova-senha-123', confirmPassword: 'outra-coisa-1' }).expect(400);
    await post('/reset', { resetToken, password: 'curta', confirmPassword: 'curta' }).expect(400);
    const { body } = await post('/reset', { resetToken, password: 'nova-senha-123', confirmPassword: 'nova-senha-123' }).expect(200);
    expect(body.token).toBeTruthy();
    expect(body.user.email).toBe(user.email);

    await request(app).get('/api/users/me').set(oldSession).expect(401); // sessão anterior invalidada
    await request(app).get('/api/users/me').set('Authorization', `Bearer ${body.token}`).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(401);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'nova-senha-123' }).expect(200);
    const db = await prisma.user.findUnique({ where: { id: user.id } });
    expect(db.passwordHash.startsWith('scrypt$')).toBe(true); // mesmo padrão de hash do cadastro
    expect(db.emailVerified).toBe(true);

    // Nada pode ser reaproveitado.
    await post('/reset', { resetToken, password: 'terceira-senha', confirmPassword: 'terceira-senha' }).expect(400);
    await post('/verify', { email: user.email, code }).expect(400);
  });

  it('o código só pode ser conferido uma vez', async () => {
    const { user } = await createUser();
    await post('/forgot', { email: user.email }).expect(202);
    const code = codeFrom(await waitForEmail(user.email));
    const [a, b] = await Promise.all([post('/verify', { email: user.email, code }), post('/verify', { email: user.email, code })]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
  });

  it('conta só com login social também consegue criar uma senha pelo e-mail', async () => {
    const user = await prisma.user.create({ data: { name: 'Social', email: 'social@teste.com', passwordHash: null } });
    await post('/forgot', { email: user.email }).expect(202);
    const code = codeFrom(await waitForEmail(user.email));
    const { body: { resetToken } } = await post('/verify', { email: user.email, code }).expect(200);
    await post('/reset', { resetToken, password: 'minha-senha-1', confirmPassword: 'minha-senha-1' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'minha-senha-1' }).expect(200);
  });
});
