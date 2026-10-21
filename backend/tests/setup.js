import { afterAll, vi } from 'vitest';
import { applyTestEnv } from './env.js';

applyTestEnv();
vi.spyOn(console, 'log').mockImplementation(() => {}); // silencia o provedor "console" do WhatsApp

afterAll(async () => {
  const { prisma } = await import('../src/db.js');
  await new Promise((r) => setTimeout(r, 100)); // deixa terminar os avisos disparados em segundo plano
  await prisma.$disconnect();
});
