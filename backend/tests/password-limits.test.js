import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { MAX_CODES_PER_HOUR } from '../src/services/passwordReset.js';
import { createUser, resetDb } from './helpers.js';

beforeAll(resetDb);

describe('recuperação de senha: limites', () => {
  it('no máximo 5 pedidos por IP a cada 15 minutos', async () => {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await request(app).post('/api/auth/password/forgot').send({ email: `x${i}@teste.com` })).status);
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it(`no máximo ${MAX_CODES_PER_HOUR} códigos por conta por hora (mesmo vindo de IPs diferentes)`, async () => {
    const { requestReset } = await import('../src/services/passwordReset.js');
    const { user } = await createUser();
    for (let i = 0; i < MAX_CODES_PER_HOUR + 2; i++) {
      await requestReset(user.email);
      await prisma.passwordReset.updateMany({ where: { userId: user.id }, data: { createdAt: { set: new Date(Date.now() - (i + 1) * 61 * 1000) } } }); // pula o intervalo de 1 min
    }
    expect(await prisma.passwordReset.count({ where: { userId: user.id } })).toBe(MAX_CODES_PER_HOUR);
  });
});
