import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { fromMin, nowLocal, weekday } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { barberDay, dayInput, fitsDay, getDay, getWeek, toMinutes, weekToApi } from './hours.js';

// Horário de cada barbeiro: o próprio barbeiro (no painel dele) ou o dono define os dias e horários da semana,
// sempre dentro do funcionamento da barbearia. Sem horário próprio, o barbeiro segue o da barbearia.
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

// Função (dia da barbearia, barbeiro) -> dia efetivo do barbeiro, com os horários já carregados de uma vez.
export async function loadBarberDays(db, barberIds) {
  const rows = await db.barberHours.findMany({ where: { barberId: { in: barberIds } } });
  const byBarber = new Map();
  for (const r of rows) {
    if (!byBarber.has(r.barberId)) byBarber.set(r.barberId, []);
    byBarber.get(r.barberId)[r.weekday] = r;
  }
  return (shopDay, barberId) => barberDay(shopDay, byBarber.get(barberId)?.[weekday(shopDay.date)]);
}

// Dia efetivo de um barbeiro numa data (agenda do painel, bloqueios e folgas).
export async function barberDayOn(barberId, date, db = prisma) {
  const dayOf = await loadBarberDays(db, [barberId]);
  return dayOf(await getDay(date, db), barberId);
}

// Corpo do PUT: os 7 dias da semana, ou { followShop: true } para voltar a seguir o horário da barbearia.
export const scheduleSchema = z.union([
  z.object({ followShop: z.literal(true) }),
  z.object({ days: z.array(dayInput).length(7) }).refine((b) => new Set(b.days.map((d) => d.weekday)).size === 7, 'Envie os 7 dias da semana, uma vez cada.'),
]);
export const scheduleInput = (body) => (body.followShop ? null : body.days.map((d) => (d.open ? { weekday: d.weekday, open: true, minutes: toMinutes(d) } : { weekday: d.weekday, open: false })));

export async function getBarberSchedule(barberId) {
  const [rows, shop] = await Promise.all([prisma.barberHours.findMany({ where: { barberId }, orderBy: { weekday: 'asc' } }), getWeek()]);
  const own = rows.length === 7 ? rows : null;
  return { custom: !!own, week: weekToApi(own ?? shop), shopWeek: weekToApi(shop) };
}

// days: os 7 dias (já validados: horários em múltiplos de 5, intervalo dentro do expediente) ou null para voltar
// a seguir o horário da barbearia. Agendamento confirmado que deixaria de caber impede a mudança: o barbeiro
// cancela antes (o cliente é avisado) e tenta de novo.
export async function saveBarberSchedule(barberId, days) {
  const shop = await getWeek();
  // Ordenados: a posição no array é o dia da semana.
  const rows = days && [...days].sort((x, y) => x.weekday - y.weekday).map((d) => (d.open
    ? { barberId, weekday: d.weekday, open: true, ...d.minutes }
    : { barberId, weekday: d.weekday, open: false, openMin: 0, closeMin: 0, breakStartMin: null, breakEndMin: null }));
  for (const r of rows ?? []) {
    const s = shop[r.weekday];
    if (!r.open) continue;
    if (!s.open) throw new HttpError(400, `A barbearia não abre no(a) ${WEEKDAYS[r.weekday]}. Marque esse dia como folga.`);
    if (r.openMin < s.openMin || r.closeMin > s.closeMin) throw new HttpError(400, `No(a) ${WEEKDAYS[r.weekday]}, o horário precisa ficar dentro do funcionamento da barbearia (${fromMin(s.openMin)} às ${fromMin(s.closeMin)}).`);
  }

  const now = nowLocal();
  const future = await prisma.appointment.findMany({
    where: { barberId, status: 'CONFIRMED', OR: [{ date: { gt: now.date } }, { date: now.date, startMin: { gt: now.min } }] },
    include: { user: { select: { name: true } }, services: { orderBy: { sortOrder: 'asc' } } }, orderBy: [{ date: 'asc' }, { startMin: 'asc' }],
  });
  const shopDays = new Map();
  const conflicts = [];
  for (const a of future) {
    if (!shopDays.has(a.date)) shopDays.set(a.date, await getDay(a.date));
    const day = barberDay(shopDays.get(a.date), rows?.[weekday(a.date)]);
    if (!fitsDay(day, a.startMin, a.endMin)) conflicts.push({ id: a.id, date: a.date, time: a.time, clientName: a.user.name, services: serviceNames(a) });
  }
  if (conflicts.length) throw new HttpError(409, `${conflicts.length} agendamento(s) confirmado(s) ficariam fora do novo horário. Cancele ou remarque esses horários antes (o cliente é avisado pelo WhatsApp).`, { conflicts });

  await prisma.$transaction([
    prisma.barberHours.deleteMany({ where: { barberId } }),
    ...(rows ? [prisma.barberHours.createMany({ data: rows })] : []),
  ]);
  return getBarberSchedule(barberId);
}
