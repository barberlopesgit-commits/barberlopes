import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { addDays, fromMin, isDateStr, nowLocal, overlaps, toMin } from '../lib/time.js';
import { fitsDay, getDay, isStepAligned, startTimes } from './hours.js';

export const MAX_SERVICES = 5;
const MAX_ACTIVE_PER_USER = 5;
const ACTIVE = { status: { not: 'CANCELLED' } }; // concluído/faltou também ocupam o horário (já aconteceu)

// Serviços escolhidos, na ordem do cliente, com preço e duração vindos do banco (nunca do navegador).
export async function resolveServices(serviceIds, db = prisma) {
  const ids = [...new Set(serviceIds)];
  if (!ids.length) throw new HttpError(400, 'Escolha pelo menos um serviço.');
  if (ids.length > MAX_SERVICES) throw new HttpError(400, `Escolha no máximo ${MAX_SERVICES} serviços por agendamento.`);
  const found = await db.service.findMany({ where: { id: { in: ids }, active: true } });
  if (found.length !== ids.length) throw new HttpError(404, 'Serviço não encontrado ou indisponível.');
  const list = ids.map((id) => found.find((s) => s.id === id));
  return { list, duration: list.reduce((s, x) => s + x.duration, 0), priceCents: list.reduce((s, x) => s + x.priceCents, 0) };
}

function assertDateInWindow(date) {
  const now = nowLocal();
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  if (date < now.date) throw new HttpError(400, 'Essa data já passou.');
  if (date > addDays(now.date, config.BOOKING_WINDOW_DAYS)) throw new HttpError(400, `Agendamentos abertos até ${config.BOOKING_WINDOW_DAYS} dias à frente.`);
}

// Valida no servidor o que o seletor do front oferece: expediente, intervalo, passo de minutos e horário passado.
async function assertBookable(db, date, start, duration) {
  assertDateInWindow(date);
  const day = await getDay(date, db);
  if (!day.open) throw new HttpError(400, `A barbearia não abre neste dia${day.reason && day.reason !== 'Fechado' ? ` (${day.reason})` : ''}.`);
  if (!isStepAligned(day, start) || !fitsDay(day, start, start + duration))
    throw new HttpError(400, 'Horário fora do expediente ou do intervalo permitido para a duração escolhida.');
  const now = nowLocal();
  if (date === now.date && start <= now.min) throw new HttpError(400, 'Esse horário já passou.');
  return day;
}

async function loadBusy(db, from, to, barberIds) {
  const where = { date: { gte: from, lte: to }, barberId: { in: barberIds } };
  const [appts, blocks] = await Promise.all([
    db.appointment.findMany({ where: { ...where, ...ACTIVE }, select: { barberId: true, date: true, startMin: true, endMin: true } }),
    db.block.findMany({ where, select: { barberId: true, date: true, startMin: true, endMin: true } }),
  ]);
  const busy = [...appts, ...blocks];
  const isFree = (barberId, date, start, end) => !busy.some((x) => x.barberId === barberId && x.date === date && overlaps(start, end, x.startMin, x.endMin));
  return { appts, isFree };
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

// Inícios do dia para a duração total dos serviços, marcando os que algum barbeiro (ou o escolhido) tem livres.
export async function availability(date, barberId, serviceIds) {
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const duration = serviceIds?.length ? (await resolveServices(serviceIds)).duration : config.SLOT_STEP_MINUTES;
  const now = nowLocal();
  const inWindow = date >= now.date && date <= addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const day = await getDay(date);
  if (!inWindow || !day.open) return [];
  const { isFree } = await loadBusy(prisma, date, date, barbers.map((b) => b.id));
  return startTimes(day, duration).map((start) => ({
    time: fromMin(start),
    available: !(date === now.date && start <= now.min) && barbers.some((b) => isFree(b.id, date, start, start + duration)),
  }));
}

export async function nextAvailable(barberId = 'any', serviceIds) {
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const duration = serviceIds?.length ? (await resolveServices(serviceIds)).duration : config.SLOT_STEP_MINUTES;
  const now = nowLocal();
  const last = addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const { appts, isFree } = await loadBusy(prisma, now.date, addDays(last, 7), barbers.map((b) => b.id));
  for (let d = now.date; d <= last; d = addDays(d, 1)) {
    const day = await getDay(d);
    for (const start of startTimes(day, duration)) {
      if (d === now.date && start <= now.min) continue;
      const free = barbers.filter((b) => isFree(b.id, d, start, start + duration));
      if (free.length) { const pick = rank(free, appts, d)[0]; return { date: d, time: fromMin(start), barberId: pick.id, barberName: pick.name }; }
    }
  }
  return null;
}

// P2034: conflito de serialização. P2028: nenhuma conexão livre a tempo (pico de acessos).
// Alguns erros do Postgres chegam como erro genérico do Prisma (sem code): detectamos pelo SQLSTATE na mensagem.
// 23P01: constraint EXCLUDE "Appointment_no_overlap". 40P01: deadlock entre duas reservas que se cruzam
// (uma espera a outra na checagem da constraint). 40001: falha de serialização.
const isRetryable = (e) => ['P2034', 'P2028'].includes(e?.code) || /Appointment_no_overlap|23P01|40P01|40001/.test(`${e?.message} ${e?.meta?.code ?? ''}`);
const TX = { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 };

export async function createAppointment(userId, { serviceIds, barberId, date, time }, include) {
  const start = toMin(time);
  const services = await resolveServices(serviceIds);
  const end = start + services.duration;
  await assertBookable(prisma, date, start, services.duration);

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const now = nowLocal();
        const upcoming = await tx.appointment.count({
          where: { userId, status: 'CONFIRMED', OR: [{ date: { gt: now.date } }, { date: now.date, startMin: { gt: now.min } }] },
        });
        if (upcoming >= MAX_ACTIVE_PER_USER) throw new HttpError(409, `Você já tem ${MAX_ACTIVE_PER_USER} agendamentos ativos. Cancele um para marcar outro.`);
        const mine = await tx.appointment.findMany({ where: { userId, date, status: 'CONFIRMED' }, select: { startMin: true, endMin: true } });
        if (mine.some((a) => overlaps(start, end, a.startMin, a.endMin))) throw new HttpError(409, 'Você já tem um agendamento que coincide com esse horário.');

        const barbers = await activeBarbers(tx, barberId);
        if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
        const { appts, isFree } = await loadBusy(tx, date, addDays(date, 7), barbers.map((b) => b.id));
        const free = barbers.filter((b) => isFree(b.id, date, start, end));
        if (!free.length) throw new HttpError(409, 'Este horário não está mais disponível para a duração escolhida. Escolha outro.');
        const barber = rank(free, appts, date)[0];

        return tx.appointment.create({
          data: {
            userId, barberId: barber.id, date, time: fromMin(start), startMin: start, endMin: end,
            priceCents: services.priceCents, duration: services.duration,
            services: { create: services.list.map((s, i) => ({ serviceId: s.id, name: s.name, priceCents: s.priceCents, duration: s.duration, sortOrder: i })) },
          },
          include,
        });
      }, TX);
    } catch (e) {
      if (isRetryable(e)) continue; // corrida com outro cliente ou pool ocupado: recalcula com os dados novos
      throw e;
    }
  }
  throw new HttpError(409, 'Muitas pessoas agendando agora. Tente novamente.');
}

// Bloqueio de um intervalo da agenda do barbeiro (ex.: 14:00 às 15:30), dentro do expediente.
export async function createBlock(barberId, { date, start: startTime, end: endTime, reason }) {
  const start = toMin(startTime), end = toMin(endTime);
  if (end <= start) throw new HttpError(400, 'O fim do bloqueio precisa ser depois do início.');
  assertDateInWindow(date);
  const day = await getDay(date);
  if (!day.open || start < day.openMin || end > day.closeMin) throw new HttpError(400, 'O bloqueio precisa estar dentro do expediente do dia.');
  try {
    return await prisma.$transaction(async (tx) => {
      const [appts, blocks] = await Promise.all([
        tx.appointment.findMany({ where: { barberId, date, ...ACTIVE }, select: { startMin: true, endMin: true } }),
        tx.block.findMany({ where: { barberId, date }, select: { startMin: true, endMin: true } }),
      ]);
      if (appts.some((a) => overlaps(start, end, a.startMin, a.endMin))) throw new HttpError(409, 'Já existe agendamento nesse intervalo. Cancele-o antes de bloquear.');
      if (blocks.some((b) => overlaps(start, end, b.startMin, b.endMin))) throw new HttpError(409, 'Esse intervalo já tem um bloqueio.');
      return tx.block.create({ data: { barberId, date, startMin: start, endMin: end, reason: reason || null } });
    }, TX);
  } catch (e) {
    if (isRetryable(e)) throw new HttpError(409, 'A agenda mudou agora há pouco. Atualize e tente de novo.');
    throw e;
  }
}
