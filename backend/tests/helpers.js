import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/lib/crypto.js';
import { signToken } from '../src/lib/jwt.js';
import { addDays, nowLocal, weekday } from '../src/lib/time.js';

export const PASSWORD = 'senha-forte-123';
let hash;

export async function resetDb() {
  await new Promise((r) => setTimeout(r, 50)); // avisos em segundo plano do teste anterior
  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await prisma.service.createMany({ data: [
    { id: 'cabelo', name: 'Corte de cabelo', priceCents: 5000, duration: 45, sortOrder: 1 },
    { id: 'barba', name: 'Barba', priceCents: 4000, duration: 30, sortOrder: 2 },
    { id: 'sobrancelha', name: 'Sobrancelha', priceCents: 2000, duration: 15, sortOrder: 3 },
    { id: 'antigo', name: 'Serviço desativado', priceCents: 1000, duration: 15, active: false },
  ] });
  // Seg a sáb 09:00–20:00, domingo fechado (mesmo padrão do seed).
  await prisma.businessHours.createMany({ data: Array.from({ length: 7 }, (_, d) => ({ weekday: d, open: d !== 0, openMin: 540, closeMin: 1200 })) });
  await prisma.barber.createMany({ data: [
    { id: 'rafael', name: 'Rafael', whatsapp: '5511900000001' },
    { id: 'bruno', name: 'Bruno' },
  ] });
}

let seq = 0;
export async function createUser({ role = 'CLIENT', barberId, phone = '5511988887777' } = {}) {
  hash ??= await hashPassword(PASSWORD);
  const user = await prisma.user.create({
    data: { name: `Pessoa ${++seq}`, email: `pessoa${seq}@teste.com`, phone, passwordHash: hash, role },
  });
  if (barberId) await prisma.barber.update({ where: { id: barberId }, data: { userId: user.id } });
  const token = signToken(user);
  return { user, token, auth: { Authorization: `Bearer ${token}` } };
}

// O barbeiro só conclui a partir do dia do atendimento: os testes marcam para depois de amanhã e trazem para hoje antes de concluir.
export const bringToToday = (id) => prisma.appointment.update({ where: { id }, data: { date: nowLocal().date } });

// Só o dono conclui o atendimento (ao receber no caixa). Sem forma de pagamento, a receita fica a receber.
export async function completeAsOwner(owner, id, method) {
  await bringToToday(id);
  const res = await request(app).post(`/api/admin/appointments/${id}/complete`).set(owner.auth).send(method ? { method } : {});
  if (res.status !== 200) throw new Error(`concluir: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// Próximo dia aberto a partir de depois de amanhã (evita depender da hora em que o teste roda).
export function nextOpenDate(offset = 2) {
  let d = addDays(nowLocal().date, offset);
  while (weekday(d) === 0) d = addDays(d, 1);
  return d;
}
export function nextClosedDate() {
  let d = addDays(nowLocal().date, 1);
  while (weekday(d) !== 0) d = addDays(d, 1);
  return d;
}

// E-mails "enviados" no provedor memory (o envio da recuperação de senha roda em segundo plano).
export async function waitForEmail(to, { after = 0, timeout = 10000 } = {}) {
  const { testOutbox } = await import('../src/services/email.js');
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const found = testOutbox().filter((m) => m.to === to).slice(after);
    if (found.length) return found[0];
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}
export const codeFrom = (mail) => mail.text.match(/\b(\d{6})\b/)[1];
