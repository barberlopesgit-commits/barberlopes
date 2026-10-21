import { config } from '../config.js';

export function nowLocal() {
  const s = new Date().toLocaleString('sv-SE', { timeZone: config.TZ_SHOP }); // YYYY-MM-DD HH:mm:ss
  return { date: s.slice(0, 10), time: s.slice(11, 16), min: toMin(s.slice(11, 16)) };
}
export const isDateStr = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
export const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
export const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });

// Horários como minutos desde 00:00 (horário local da barbearia): "09:15" <-> 555.
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
export const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;
// Data (YYYY-MM-DD) de um instante no fuso da barbearia.
export const localDate = (d = new Date()) => new Date(d).toLocaleDateString('sv-SE', { timeZone: config.TZ_SHOP });
