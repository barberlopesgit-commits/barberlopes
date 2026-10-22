import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testStorage } from '../src/services/storage.js';
import { createUser, resetDb } from './helpers.js';

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)]);
const send = (u, buf = png()) => request(app).post('/api/users/me/avatar').set(u.auth).attach('avatar', buf, 'foto.png');

beforeEach(async () => { await resetDb(); testStorage().uploads.length = 0; testStorage().deleted.length = 0; });

describe('foto de perfil', () => {
  it('vai para o armazenamento na nuvem (o disco do servidor some a cada deploy) e troca apaga a anterior', async () => {
    const u = await createUser();
    const { body: a } = await send(u).expect(200);
    expect(a.avatar).toMatch(/\/image\/upload\/v1\/barbearia\/avatar\/[0-9a-f]+\.png$/);
    expect((await prisma.user.findUnique({ where: { id: u.user.id } })).avatarUrl).toBe(a.avatar);
    const { body: b } = await send(u).expect(200);
    expect(b.avatar).not.toBe(a.avatar);
    await expect.poll(() => testStorage().deleted).toContain(testStorage().uploads[0].publicId);
  });

  it('não apaga foto de fora (ex.: do login com Google) e recusa o que não é imagem', async () => {
    const u = await createUser();
    await prisma.user.update({ where: { id: u.user.id }, data: { avatarUrl: 'https://lh3.googleusercontent.com/a/foto.jpg' } });
    await send(u).expect(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(testStorage().deleted).toHaveLength(0);
    await send(u, Buffer.from('não sou uma imagem')).expect(400);
    await request(app).post('/api/users/me/avatar').attach('avatar', png(), 'foto.png').expect(401);
  });
});
