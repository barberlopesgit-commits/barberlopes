import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { addDays, fromMin, isDateStr, nowLocal, overlaps, toMin } from '../lib/time.js';
import { fitsDay, getDay } from './hours.js';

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

// Valida no servidor o básico do horário pedido: data, expediente, intervalo e horário passado.
// Se o início é um dos oferecidos pela agenda (e se ainda está livre) é conferido na transação da reserva.
async function assertBookable(db, date, start, duration) {
  assertDateInWindow(date);
  const day = await getDay(date, db);
  if (!day.open) throw new HttpError(400, `A barbearia não abre neste dia${day.reason && day.reason !== 'Fechado' ? ` (${day.reason})` : ''}.`);
  if (!fitsDay(day, start, start + duration))
    throw new HttpError(400, 'Horário fora do expediente ou do intervalo permitido para a duração escolhida.');
  const now = nowLocal();
  if (date === now.date && start <= now.min) throw new HttpError(400, 'Esse horário já passou.');
  return day;
}

/* ---------- Agenda: janelas livres e inícios possíveis ---------- */

// Janelas livres [início, fim) de um barbeiro no dia: o expediente menos o intervalo, os bloqueios e os
// atendimentos. `from`: primeiro minuto que ainda pode ser oferecido (hoje, depois de agora).
export function freeWindows(day, busy, from = 0) {
  if (!day.open) return [];
  const taken = [...busy];
  if (day.breakStartMin != null) taken.push({ startMin: day.breakStartMin, endMin: day.breakEndMin });
  taken.sort((a, b) => a.startMin - b.startMin);
  const out = [];
  let cursor = Math.max(day.openMin, from);
  for (const t of taken) {
    if (cursor >= day.closeMin) break;
    if (t.startMin > cursor) out.push([cursor, Math.min(t.startMin, day.closeMin)]);
    cursor = Math.max(cursor, t.endMin);
  }
  if (cursor < day.closeMin) out.push([cursor, day.closeMin]);
  return out;
}

// Inícios em que o atendimento inteiro cabe numa janela livre: o começo exato da janela (logo depois do
// compromisso anterior, ex.: 11:10), os minutos múltiplos de `step` no relógio e o último encaixe, que termina
// exatamente no início do próximo compromisso. A grade só dá a precisão; quem decide se há vaga são as janelas.
export function startOptions(windows, duration, step) {
  const out = new Set();
  for (const [ws, we] of windows) {
    const last = we - duration;
    if (last < ws) continue; // não cabe nesta janela
    out.add(ws);
    for (let m = Math.ceil(ws / step) * step; m < last; m += step) out.add(m);
    out.add(last);
  }
  return [...out].sort((a, b) => a - b);
}

// Hoje só a partir do próximo minuto "redondo" depois de agora (10:07 -> 10:10 com precisão de 10).
const firstStart = (date, now) => (date === now.date ? Math.ceil((now.min + 1) / config.SLOT_STEP_MINUTES) * config.SLOT_STEP_MINUTES : 0);
const barberStarts = (day, busy, duration, from) => startOptions(freeWindows(day, busy, from), duration, config.SLOT_STEP_MINUTES);

// O que ocupa a agenda: atendimentos não cancelados (com a margem de preparação antes e depois) e bloqueios.
async function loadBusy(db, from, to, barberIds) {
  const where = { date: { gte: from, lte: to }, barberId: { in: barberIds } };
  const [appts, blocks] = await Promise.all([
    db.appointment.findMany({ where: { ...where, ...ACTIVE }, select: { barberId: true, date: true, startMin: true, endMin: true } }),
    db.block.findMany({ where, select: { barberId: true, date: true, startMin: true, endMin: true } }),
  ]);
  const pad = config.BOOKING_BUFFER_MINUTES;
  const busy = [...appts.map((a) => ({ ...a, startMin: a.startMin - pad, endMin: a.endMin + pad })), ...blocks];
  const busyOf = (barberId, date) => busy.filter((x) => x.barberId === barberId && x.date === date);
  return { appts, busyOf };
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

// Só os inícios válidos do dia para a duração total dos serviços, com o término previsto de cada um.
// "Sem preferência": junta os inícios de todos os barbeiros (a reserva escolhe um que esteja livre).
export async function availability(date, barberId, serviceIds) {
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const duration = serviceIds?.length ? (await resolveServices(serviceIds)).duration : config.SLOT_STEP_MINUTES;
  const now = nowLocal();
  const inWindow = date >= now.date && date <= addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const day = await getDay(date);
  if (!inWindow || !day.open) return [];
  const { busyOf } = await loadBusy(prisma, date, date, barbers.map((b) => b.id));
  const from = firstStart(date, now);
  const starts = new Set(barbers.flatMap((b) => barberStarts(day, busyOf(b.id, date), duration, from)));
  return [...starts].sort((a, b) => a - b).map((start) => ({ time: fromMin(start), endTime: fromMin(start + duration) }));
}

export async function nextAvailable(barberId = 'any', serviceIds) {
  const barbers = await activeBarbers(prisma, barberId);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  const duration = serviceIds?.length ? (await resolveServices(serviceIds)).duration : config.SLOT_STEP_MINUTES;
  const now = nowLocal();
  const last = addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const { appts, busyOf } = await loadBusy(prisma, now.date, addDays(last, 7), barbers.map((b) => b.id));
  for (let d = now.date; d <= last; d = addDays(d, 1)) {
    const day = await getDay(d);
    const from = firstStart(d, now);
    let best = null, free = [];
    for (const b of barbers) {
      const first = barberStarts(day, busyOf(b.id, d), duration, from)[0];
      if (first == null || (best != null && first > best)) continue;
      if (first !== best) { best = first; free = []; }
      free.push(b);
    }
    if (free.length) { const pick = rank(free, appts, d)[0]; return { date: d, time: fromMin(best), endTime: fromMin(best + duration), barberId: pick.id, barberName: pick.name }; }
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
  const day = await assertBookable(prisma, date, start, services.duration);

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
        // Recalcula a agenda com os dados desta transação: o início precisa ser um dos que a agenda oferece agora.
        const { appts, busyOf } = await loadBusy(tx, date, addDays(date, 7), barbers.map((b) => b.id));
        const from = firstStart(date, now);
        const free = barbers.filter((b) => barberStarts(day, busyOf(b.id, date), services.duration, from).includes(start));
        if (!free.length) {
          // Período livre, mas fora dos inícios da agenda (ex.: 10:03): pedido inválido, não corrida com outro cliente.
          const clear = start >= from && barbers.some((b) => !busyOf(b.id, date).some((x) => overlaps(start, end, x.startMin, x.endMin)));
          if (clear) throw new HttpError(400, 'Escolha um dos horários oferecidos na agenda.');
          throw new HttpError(409, 'Este horário não está mais disponível para a duração escolhida. Escolha outro.');
        }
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
