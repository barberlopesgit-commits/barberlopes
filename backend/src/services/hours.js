import { prisma } from '../db.js';
import { config } from '../config.js';
import { addDays, fromMin, nowLocal, overlaps, weekday } from '../lib/time.js';

// Horário padrão usado só quando a tabela está vazia (primeiro start): seg a sáb, OPEN_HOUR às CLOSE_HOUR.
export const defaultWeek = (openHour = config.OPEN_HOUR, closeHour = config.CLOSE_HOUR) =>
  Array.from({ length: 7 }, (_, weekday) => ({ weekday, open: weekday !== 0, openMin: openHour * 60, closeMin: closeHour * 60, breakStartMin: null, breakEndMin: null }));

export async function getWeek(db = prisma) {
  const rows = await db.businessHours.findMany({ orderBy: { weekday: 'asc' } });
  const byDay = new Map(rows.map((r) => [r.weekday, r]));
  return defaultWeek().map((d) => byDay.get(d.weekday) ?? d);
}

// Regras efetivas de um dia: exceção (feriado/horário especial) tem prioridade sobre o horário da semana.
export async function getDay(date, db = prisma) {
  const [week, exception] = await Promise.all([getWeek(db), db.scheduleException.findUnique({ where: { date } })]);
  const base = week[weekday(date)];
  if (exception?.closed) return { date, open: false, reason: exception.reason || 'Fechado', exception: true };
  if (exception) return { date, open: true, openMin: exception.openMin, closeMin: exception.closeMin, breakStartMin: exception.breakStartMin, breakEndMin: exception.breakEndMin, reason: exception.reason, exception: true };
  if (!base.open) return { date, open: false, reason: 'Fechado', exception: false };
  return { date, open: true, openMin: base.openMin, closeMin: base.closeMin, breakStartMin: base.breakStartMin, breakEndMin: base.breakEndMin, exception: false };
}

// Um atendimento de [start, end) cabe no expediente do dia, sem invadir o intervalo?
export function fitsDay(day, start, end) {
  if (!day.open || start < day.openMin || end > day.closeMin) return false;
  if (day.breakStartMin != null && overlaps(start, end, day.breakStartMin, day.breakEndMin)) return false;
  return true;
}

// Inícios possíveis (a cada SLOT_STEP_MINUTES desde a abertura) para um atendimento de `duration` minutos.
export function startTimes(day, duration) {
  if (!day.open) return [];
  const out = [];
  for (let m = day.openMin; m + duration <= day.closeMin; m += config.SLOT_STEP_MINUTES) {
    if (fitsDay(day, m, m + duration)) out.push(m);
  }
  return out;
}

export const isStepAligned = (day, start) => (start - day.openMin) % config.SLOT_STEP_MINUTES === 0;

const toApi = (d) => ({
  weekday: d.weekday, open: d.open, openTime: fromMin(d.openMin), closeTime: fromMin(d.closeMin),
  breakStart: d.breakStartMin != null ? fromMin(d.breakStartMin) : null, breakEnd: d.breakEndMin != null ? fromMin(d.breakEndMin) : null,
});
export const exceptionToApi = (e) => ({
  date: e.date, closed: e.closed, reason: e.reason,
  openTime: e.openMin != null ? fromMin(e.openMin) : null, closeTime: e.closeMin != null ? fromMin(e.closeMin) : null,
  breakStart: e.breakStartMin != null ? fromMin(e.breakStartMin) : null, breakEnd: e.breakEndMin != null ? fromMin(e.breakEndMin) : null,
});

// Versão pública (GET /api/shop): semana + exceções dentro da janela de agendamento.
export async function publicSchedule() {
  const today = nowLocal().date;
  const [week, exceptions] = await Promise.all([
    getWeek(),
    prisma.scheduleException.findMany({ where: { date: { gte: today, lte: addDays(today, config.BOOKING_WINDOW_DAYS) } }, orderBy: { date: 'asc' } }),
  ]);
  return { week: week.map(toApi), exceptions: exceptions.map(exceptionToApi) };
}
export const weekToApi = (week) => week.map(toApi);
