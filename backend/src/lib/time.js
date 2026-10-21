import { config } from '../config.js';

export function nowLocal() {
  const s = new Date().toLocaleString('sv-SE', { timeZone: config.TZ_SHOP }); // YYYY-MM-DD HH:mm:ss
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}
export const isDateStr = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
export const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
export const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
export const slots = () => Array.from({ length: config.CLOSE_HOUR - config.OPEN_HOUR }, (_, i) => `${String(config.OPEN_HOUR + i).padStart(2, '0')}:00`);
// Dias fechados (0 = domingo). Por enquanto fixo; vira configuração por dia da semana na etapa de horários.
export const CLOSED_WEEKDAYS = [0];
export const isClosedDay = (d) => CLOSED_WEEKDAYS.includes(weekday(d));
