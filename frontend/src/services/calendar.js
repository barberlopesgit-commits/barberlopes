import { SHOP } from '../data/shop';

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

// Evento com Hora, Dia, Data e Nome do cliente.
// No backend, o mesmo payload pode ser enviado à Google Calendar API (events.insert) na agenda do barbeiro.
export function buildCalendarEvent({ clientName, serviceName, barberName, date, time, duration }) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const start = new Date(y, m - 1, d, hh, mm);
  const end = new Date(start.getTime() + duration * 60000);
  const weekday = start.toLocaleDateString('pt-BR', { weekday: 'long' });
  return {
    summary: `${serviceName} - ${clientName}`,
    description: `Cliente: ${clientName}\nServiço: ${serviceName}\nBarbeiro: ${barberName}\nDia: ${weekday}\nData: ${start.toLocaleDateString('pt-BR')}\nHora: ${time}`,
    location: SHOP.address,
    start: start.toISOString(),
    end: end.toISOString(),
    _startLocal: start,
    _endLocal: end,
  };
}

export function googleCalendarUrl(evt) {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: evt.summary,
    dates: `${stamp(evt._startLocal)}/${stamp(evt._endLocal)}`,
    details: evt.description,
    location: evt.location,
    ctz: 'America/Sao_Paulo',
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

export const whatsappLink = (message = 'Olá! Gostaria de agendar um horário.') =>
  `https://wa.me/${SHOP.whatsapp}?text=${encodeURIComponent(message)}`;

export const formatDateBR = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
};
export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
