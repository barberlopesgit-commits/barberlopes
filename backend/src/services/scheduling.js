import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { addDays, isClosedDay, isDateStr, nowLocal, slots } from '../lib/time.js';

export const slotKey = (barberId, date, time) => `${barberId}|${date}|${time}`;

function assertBookable(date, time) {
  const now = nowLocal();
  if (!isDateStr(date) || !slots().includes(time)) throw new HttpError(400, 'Data ou horário inválido.');
  if (isClosedDay(date)) throw new HttpError(400, 'A barbearia fecha aos domingos.');
  if (date < now.date || (date === now.date && time <= now.time)) throw new HttpError(400, 'Esse horário já passou.');
  if (date > addDays(now.date, config.BOOKING_WINDOW_DAYS)) throw new HttpError(400, `Agendamentos abertos até ${config.BOOKING_WINDOW_DAYS} dias à frente.`);
}

async function loadBusy(db, from, to, barberIds) {
  const where = { date: { gte: from, lte: to }, ...(barberIds && { barberId: { in: barberIds } }) };
  const [appts, blocks] = await Promise.all([
    db.appointment.findMany({ where: { ...where, activeSlot: { not: null } }, select: { barberId: true, date: true, time: true } }),
    db.block.findMany({ where, select: { barberId: true, date: true, time: true } }),
  ]);
  return { appts, busy: new Set([...appts, ...blocks].map((x) => slotKey(x.barberId, x.date, x.time))) };
}

// "Sem preferência": entre os barbeiros livres, escolhe o menos agendado no dia; empate -> menos agendado na semana; depois nome.
function rank(barbers, appts, date) {
  const weekEnd = addDays(date, 7);
  const count = (id, test) => appts.filter((a) => a.barberId === id && test(a.date)).length;
  return [...barbers].sort((a, b) =>
    count(a.id, (d) => d === date) - count(b.id, (d) => d === date) ||
    count(a.id, (d) => d >= date && d <= weekEnd) - count(b.id, (d) => d >= date && d <= weekEnd) ||
    a.name.localeCompare(b.name));
}

const activeBarbers = (db, barberId) =>
  db.barber.findMany({ where: { active: true, ...(barberId && barberId !== 'any' && { id: barberId }) } });

export async function availability(date, barberId) {
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const now = nowLocal();
  const { busy } = await loadBusy(prisma, date, date, barbers.map((b) => b.id));
  const open = !isClosedDay(date) && date >= now.date && date <= addDays(now.date, config.BOOKING_WINDOW_DAYS);
  return slots().map((time) => ({
    time,
    available: open && !(date === now.date && time <= now.time) && barbers.some((b) => !busy.has(slotKey(b.id, date, time))),
  }));
}

export async function nextAvailable(barberId = 'any') {
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const now = nowLocal();
  const last = addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const { appts, busy } = await loadBusy(prisma, now.date, addDays(last, 7), barbers.map((b) => b.id));
  for (let d = now.date; d <= last; d = addDays(d, 1)) {
    if (isClosedDay(d)) continue;
    for (const time of slots()) {
      if (d === now.date && time <= now.time) continue;
      const free = barbers.filter((b) => !busy.has(slotKey(b.id, d, time)));
      if (free.length) { const pick = rank(free, appts, d)[0]; return { date: d, time, barberId: pick.id, barberName: pick.name }; }
    }
  }
  return null;
}

const MAX_ACTIVE_PER_USER = 5;
// P2034: conflito de serialização. P2002: UNIQUE do horário. P2028: nenhuma conexão livre a tempo (pico de acessos).
const RETRYABLE = new Set(['P2034', 'P2002', 'P2028']);
const TX = { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 };

export async function createAppointment(userId, { serviceId, barberId, date, time }, include) {
  assertBookable(date, time);
  const service = await prisma.service.findFirst({ where: { id: serviceId, active: true } });
  if (!service) throw new HttpError(404, 'Serviço não encontrado.');

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const now = nowLocal();
        const upcoming = await tx.appointment.count({
          where: { userId, status: 'CONFIRMED', OR: [{ date: { gt: now.date } }, { date: now.date, time: { gt: now.time } }] },
        });
        if (upcoming >= MAX_ACTIVE_PER_USER) throw new HttpError(409, `Você já tem ${MAX_ACTIVE_PER_USER} agendamentos ativos. Cancele um para marcar outro.`);
        if (await tx.appointment.findFirst({ where: { userId, date, time, status: 'CONFIRMED' } })) throw new HttpError(409, 'Você já tem um agendamento nesse horário.');

        const barbers = await activeBarbers(tx, barberId);
        if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
        const { appts, busy } = await loadBusy(tx, date, addDays(date, 7), barbers.map((b) => b.id));
        const free = barbers.filter((b) => !busy.has(slotKey(b.id, date, time)));
        if (!free.length) throw new HttpError(409, 'Este horário não está mais disponível. Escolha outro.');
        const barber = rank(free, appts, date)[0];

        return tx.appointment.create({
          data: { userId, barberId: barber.id, serviceId, date, time, priceCents: service.priceCents, duration: service.duration, activeSlot: slotKey(barber.id, date, time) },
          include,
        });
      }, TX);
    } catch (e) {
      if (RETRYABLE.has(e.code)) continue; // corrida com outro cliente ou pool ocupado: tenta de novo
      throw e;
    }
  }
  throw new HttpError(409, 'Muitas pessoas agendando agora. Tente novamente.');
}

export async function createBlock(barberId, { date, time, reason }) {
  assertBookable(date, time);
  try {
    return await prisma.$transaction(async (tx) => {
      if (await tx.appointment.findFirst({ where: { barberId, date, time, activeSlot: { not: null } } }))
        throw new HttpError(409, 'Já existe um agendamento nesse horário. Cancele-o antes de bloquear.');
      return tx.block.create({ data: { barberId, date, time, reason: reason || null } });
    }, TX);
  } catch (e) {
    if (RETRYABLE.has(e.code)) throw new HttpError(409, 'Esse horário já está bloqueado ou foi reservado agora.');
    throw e;
  }
}
