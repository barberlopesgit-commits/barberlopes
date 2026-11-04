import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { addDays, fromMin, nowLocal, overlaps, TIME_RE, toMin, weekday } from '../lib/time.js';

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

// Intervalos do dia: o da barbearia e, no dia de um barbeiro, também o dele.
export const breaksOf = (day) => day.breaks ?? (day.breakStartMin != null ? [[day.breakStartMin, day.breakEndMin]] : []);

// Um atendimento de [start, end) cabe no expediente do dia, sem invadir nenhum intervalo?
export function fitsDay(day, start, end) {
  if (!day.open || start < day.openMin || end > day.closeMin) return false;
  return !breaksOf(day).some(([bs, be]) => overlaps(start, end, bs, be));
}

// Dia efetivo de um barbeiro: o dia da barbearia (com feriados e horários especiais) cruzado com o horário
// semanal dele. Sem horário próprio, segue o da barbearia. Os dois intervalos ficam bloqueados.
export function barberDay(shopDay, row) {
  if (!shopDay.open || !row) return shopDay;
  if (!row.open) return { date: shopDay.date, open: false, reason: 'Folga do barbeiro' };
  const openMin = Math.max(shopDay.openMin, row.openMin), closeMin = Math.min(shopDay.closeMin, row.closeMin);
  if (openMin >= closeMin) return { date: shopDay.date, open: false, reason: 'Folga do barbeiro' };
  const breaks = [...breaksOf(shopDay), ...(row.breakStartMin != null ? [[row.breakStartMin, row.breakEndMin]] : [])];
  return { ...shopDay, openMin, closeMin, breaks, breakStartMin: breaks[0]?.[0] ?? null, breakEndMin: breaks[0]?.[1] ?? null };
}

/* ---------- Validação de horários (barbearia e barbeiros) ---------- */

const time = z.string().regex(TIME_RE, 'Horário inválido (use HH:mm)');
// Expediente e intervalo em múltiplos de 5 min (mesma unidade da duração dos serviços), independente da precisão da agenda.
export const HOURS_UNIT = 5;
export const hoursFields = { openTime: time, closeTime: time, breakStart: time.nullish(), breakEnd: time.nullish() };

// Regras comuns a um dia da semana e a uma exceção com horário especial (valores ainda em "HH:mm").
export function checkHours(d, ctx) {
  const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  const [open, close] = [toMin(d.openTime), toMin(d.closeTime)];
  const [bs, be] = [d.breakStart ? toMin(d.breakStart) : null, d.breakEnd ? toMin(d.breakEnd) : null];
  if (close <= open) issue('O fechamento precisa ser depois da abertura.');
  if ([open, close, bs, be].some((m) => m != null && m % HOURS_UNIT !== 0)) issue(`Use horários múltiplos de ${HOURS_UNIT} minutos.`);
  if ((bs == null) !== (be == null)) issue('Informe início e fim do intervalo, ou deixe os dois vazios.');
  else if (bs != null && !(open < bs && bs < be && be < close)) issue('O intervalo precisa ficar dentro do expediente.');
}
export const toMinutes = (d) => ({
  openMin: toMin(d.openTime), closeMin: toMin(d.closeTime),
  breakStartMin: d.breakStart ? toMin(d.breakStart) : null, breakEndMin: d.breakEnd ? toMin(d.breakEnd) : null,
});
const weekdayNum = z.number().int().min(0).max(6);
export const dayInput = z.discriminatedUnion('open', [
  z.object({ weekday: weekdayNum, open: z.literal(false) }),
  z.object({ weekday: weekdayNum, open: z.literal(true), ...hoursFields }),
]).superRefine((d, ctx) => { if (d.open) checkHours(d, ctx); });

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
