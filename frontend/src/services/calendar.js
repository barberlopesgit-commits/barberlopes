const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

// Evento com Hora, Dia, Data e Nome do cliente, para o botão "Adicionar ao Google Agenda" do cliente.
export function buildCalendarEvent({ clientName, serviceName, barberName, date, time, duration, location = '' }) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const start = new Date(y, m - 1, d, hh, mm);
  const end = new Date(start.getTime() + duration * 60000);
  const weekday = start.toLocaleDateString('pt-BR', { weekday: 'long' });
  return {
    summary: `${serviceName} - ${clientName}`,
    description: `Cliente: ${clientName}\nServiço: ${serviceName}\nBarbeiro: ${barberName}\nDia: ${weekday}\nData: ${start.toLocaleDateString('pt-BR')}\nHora: ${time}`,
    location,
    start: start.toISOString(),
    end: end.toISOString(),
    _startLocal: start,
    _endLocal: end,
  };
}

export function googleCalendarUrl(evt, timezone = 'America/Sao_Paulo') {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: evt.summary,
    dates: `${stamp(evt._startLocal)}/${stamp(evt._endLocal)}`,
    details: evt.description,
    location: evt.location,
    ctz: timezone,
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

// phone: só dígitos com DDI. Sem número configurado, quem chama esconde o botão.
export const whatsappLink = (phone, message = 'Olá! Gostaria de agendar um horário.') =>
  `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

export const formatDateBR = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1); // "Sexta-feira, 23 de outubro" (só a primeira letra)
};
export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
