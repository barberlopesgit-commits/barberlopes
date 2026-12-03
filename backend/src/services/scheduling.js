import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { publicBarber } from '../lib/serialize.js';
import { addDays, fromMin, isDateStr, nowLocal, overlaps, toMin } from '../lib/time.js';
import { breaksOf, fitsDay, getDay } from './hours.js';
import { applyCoupon, resolveCoupon } from './coupons.js';
import { barberDayOn, loadBarberDays } from './barberHours.js';

export const MAX_SERVICES = 5;
export const MAX_KIDS = 5; // crianças no mesmo agendamento (serviço infantil repetido)
const MAX_ACTIVE_PER_USER = 5;
const ACTIVE = { status: { not: 'CANCELLED' } }; // concluído/faltou também ocupam o horário (já aconteceu)

// Serviços escolhidos, na ordem do cliente, com preço e duração vindos do banco (nunca do navegador).
// Repetir o serviço infantil = uma criança a mais (até MAX_KIDS); os outros serviços contam uma vez só.
// Cada item tem qty, e o preço/duração do item já são o total (unitário x quantidade).
export async function resolveServices(serviceIds, db = prisma) {
  const ids = [...new Set(serviceIds)];
  if (!ids.length) throw new HttpError(400, 'Escolha pelo menos um serviço.');
  if (ids.length > MAX_SERVICES) throw new HttpError(400, `Escolha no máximo ${MAX_SERVICES} serviços por agendamento.`);
  const found = await db.service.findMany({ where: { id: { in: ids }, active: true } });
  if (found.length !== ids.length) throw new HttpError(404, 'Serviço não encontrado ou indisponível.');
  const list = ids.map((id) => {
    const s = found.find((x) => x.id === id);
    const qty = s.kids ? serviceIds.filter((x) => x === id).length : 1;
    if (qty > MAX_KIDS) throw new HttpError(400, `No máximo ${MAX_KIDS} crianças por agendamento.`);
    return { ...s, qty, priceCents: s.priceCents * qty, duration: s.duration * qty };
  });
  return { list, kids: list.some((s) => s.kids), duration: list.reduce((s, x) => s + x.duration, 0), priceCents: list.reduce((s, x) => s + x.priceCents, 0) };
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
  for (const [bs, be] of breaksOf(day)) taken.push({ startMin: bs, endMin: be });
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

// Ordem definida pelo dono na Equipe (1, 2, 3...); sem ordem (0) fica depois de quem tem.
export const priorityKey = (b) => (b.priority > 0 ? b.priority : Number.MAX_SAFE_INTEGER);
export const byPriority = (a, b) => priorityKey(a) - priorityKey(b) || a.name.localeCompare(b.name);

// "Sem preferência": entre os barbeiros livres, vai primeiro para quem tem a menor ordem da Equipe; empate (ou sem
// ordem definida) -> o menos agendado no dia; depois o menos agendado na semana; depois o nome.
function rank(barbers, appts, date) {
  const weekEnd = addDays(date, 7);
  const count = (id, test) => appts.filter((a) => a.barberId === id && test(a.date)).length;
  return [...barbers].sort((a, b) =>
    priorityKey(a) - priorityKey(b) ||
    count(a.id, (d) => d === date) - count(b.id, (d) => d === date) ||
    count(a.id, (d) => d >= date && d <= weekEnd) - count(b.id, (d) => d >= date && d <= weekEnd) ||
    a.name.localeCompare(b.name));
}

// Só quem aparece no agendamento: ativo e com o agendamento online ligado. Exceção: a equipe (recepção) pode marcar
// com um barbeiro fora do agendamento online escolhendo ele pelo nome; o "Sem preferência" nunca escolhe esses.
const explicit = (barberId) => barberId && barberId !== 'any';
const activeBarbers = (db, barberId, staff = false) =>
  db.barber.findMany({ where: { active: true, ...(!(staff && explicit(barberId)) && { onlineBooking: true }), ...(explicit(barberId) && { id: barberId }) }, include: { user: { select: { avatarUrl: true } } } });

// Barbeiros que podem fazer estes serviços: com serviço infantil, só quem corta infantil.
async function barbersFor(db, barberId, kids, staff = false) {
  const barbers = await activeBarbers(db, barberId, staff);
  if (!barbers.length) throw new HttpError(404, 'Barbeiro não encontrado.');
  if (!kids) return barbers;
  const able = barbers.filter((b) => b.kids);
  if (!able.length) throw new HttpError(400, barberId && barberId !== 'any' ? 'Este barbeiro não faz corte infantil. Escolha um barbeiro com o selo Corte infantil.' : 'Nenhum barbeiro faz corte infantil no momento.');
  return able;
}
const servicesFor = async (serviceIds) => (serviceIds?.length ? resolveServices(serviceIds) : { duration: config.SLOT_STEP_MINUTES, kids: false });

// Só os inícios válidos do dia para a duração total dos serviços, com o término previsto de cada um.
// "Sem preferência": junta os inícios de todos os barbeiros (a reserva escolhe um que esteja livre).
export async function availability(date, barberId, serviceIds, { staff = false } = {}) {
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const { duration, kids } = await servicesFor(serviceIds);
  const barbers = await barbersFor(prisma, barberId, kids, staff);
  const now = nowLocal();
  const inWindow = date >= now.date && date <= addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const day = await getDay(date);
  if (!inWindow || !day.open) return [];
  const ids = barbers.map((b) => b.id);
  const [{ busyOf }, dayOf] = await Promise.all([loadBusy(prisma, date, date, ids), loadBarberDays(prisma, ids)]);
  const from = firstStart(date, now);
  const starts = new Set(barbers.flatMap((b) => barberStarts(dayOf(day, b.id), busyOf(b.id, date), duration, from)));
  return [...starts].sort((a, b) => a - b).map((start) => ({ time: fromMin(start), endTime: fromMin(start + duration) }));
}

// Barbeiros livres para começar exatamente neste horário (o cliente escolhe o horário antes do barbeiro).
export async function barbersAt(date, time, serviceIds) {
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const start = toMin(time);
  const { duration, kids } = await servicesFor(serviceIds);
  const barbers = (await activeBarbers(prisma)).filter((b) => !kids || b.kids);
  const now = nowLocal();
  const day = await getDay(date);
  if (date < now.date || date > addDays(now.date, config.BOOKING_WINDOW_DAYS) || !day.open) return [];
  const ids = barbers.map((b) => b.id);
  const [{ busyOf }, dayOf] = await Promise.all([loadBusy(prisma, date, date, ids), loadBarberDays(prisma, ids)]);
  const from = firstStart(date, now);
  return barbers.filter((b) => barberStarts(dayOf(day, b.id), busyOf(b.id, date), duration, from).includes(start))
    .sort(byPriority)
    .map(publicBarber);
}

export async function nextAvailable(barberId = 'any', serviceIds, { staff = false } = {}) {
  const { duration, kids } = await servicesFor(serviceIds);
  const barbers = await barbersFor(prisma, barberId, kids, staff);
  const now = nowLocal();
  const last = addDays(now.date, config.BOOKING_WINDOW_DAYS);
  const ids = barbers.map((b) => b.id);
  const [{ appts, busyOf }, dayOf] = await Promise.all([loadBusy(prisma, now.date, addDays(last, 7), ids), loadBarberDays(prisma, ids)]);
  for (let d = now.date; d <= last; d = addDays(d, 1)) {
    const day = await getDay(d);
    const from = firstStart(d, now);
    let best = null, free = [];
    for (const b of barbers) {
      const first = barberStarts(dayOf(day, b.id), busyOf(b.id, d), duration, from)[0];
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

// Checagens do cliente dentro da transação: limite de agendamentos ativos e nada dele no mesmo horário.
// byStaff: marcado pela recepção (as mensagens falam do cliente, não de "você").
async function checkClient(tx, userId, date, start, end, count = 1, byStaff = false) {
  const now = nowLocal();
  const upcoming = await tx.appointment.count({
    where: { userId, status: 'CONFIRMED', OR: [{ date: { gt: now.date } }, { date: now.date, startMin: { gt: now.min } }] },
  });
  const who = byStaff ? 'O cliente já tem' : 'Você já tem';
  if (upcoming + count > MAX_ACTIVE_PER_USER) throw new HttpError(409, `${who} ${upcoming} agendamento(s) ativo(s) (máximo ${MAX_ACTIVE_PER_USER}). Cancele um para marcar outro.`);
  const mine = await tx.appointment.findMany({ where: { userId, date, status: 'CONFIRMED' }, select: { startMin: true, endMin: true } });
  if (mine.some((a) => overlaps(start, end, a.startMin, a.endMin))) throw new HttpError(409, `${who} um agendamento que coincide com esse horário.`);
}

// Reserva um atendimento dentro da transação: recalcula a agenda com os dados da transação (o início precisa ser um
// dos que a agenda oferece agora), escolhe o barbeiro e aplica o desconto de retorno, se houver.
// avoid: barbeiros que não podem ser usados (o da outra parte da família, que atende no mesmo horário).
async function bookInTx(tx, userId, { services, barberId, date, start, day, include, avoid = [], discount = true, createdById = null, couponCode = null }) {
  const now = nowLocal();
  const end = start + services.duration;
  const barbers = (await barbersFor(tx, barberId, services.kids, !!createdById)).filter((b) => !avoid.includes(b.id));
  if (!barbers.length) throw new HttpError(409, 'Este barbeiro já está com a outra parte do agendamento. Escolha outro.');
  const ids = barbers.map((b) => b.id);
  const [{ appts, busyOf }, dayOf] = await Promise.all([loadBusy(tx, date, addDays(date, 7), ids), loadBarberDays(tx, ids)]);
  const from = firstStart(date, now);
  const free = barbers.filter((b) => barberStarts(dayOf(day, b.id), busyOf(b.id, date), services.duration, from).includes(start));
  if (!free.length) {
    // Período livre, mas fora dos inícios da agenda (ex.: 10:03): pedido inválido, não corrida com outro cliente.
    const clear = start >= from && barbers.some((b) => fitsDay(dayOf(day, b.id), start, end) && !busyOf(b.id, date).some((x) => overlaps(start, end, x.startMin, x.endMin)));
    if (clear) throw new HttpError(400, 'Escolha um dos horários oferecidos na agenda.');
    throw new HttpError(409, 'Este horário não está mais disponível para a duração escolhida. Escolha outro.');
  }
  const barber = rank(free, appts, date)[0];

  // Desconto válido (convite de 15 dias ou campanha): aplicado nesta reserva e consumido (volta se cancelar dentro da validade).
  const u = discount ? await tx.user.findUnique({ where: { id: userId }, select: { returnDiscountPct: true, returnDiscountUntil: true, discountCampaignId: true } }) : null;
  const pct = u?.returnDiscountPct && u.returnDiscountUntil > new Date() ? u.returnDiscountPct : 0;
  let lines = services.list.map((x) => ({ ...x, priceCents: Math.round((x.priceCents * (100 - pct)) / 100) }));
  // Cupom: não acumula com o desconto de retorno. Vale o maior; o outro continua guardado para o cliente.
  let coupon = null;
  if (couponCode) {
    const c = await resolveCoupon(tx, couponCode, userId, { byStaff: !!createdById });
    const applied = applyCoupon(c, services.list);
    const returnOff = services.priceCents - lines.reduce((t, x) => t + x.priceCents, 0);
    if (applied.discountCents > returnOff) { lines = applied.lines; coupon = { couponId: c.id, couponCode: c.code, couponDiscountCents: applied.discountCents }; }
  }
  const usedReturn = pct && !coupon;
  if (usedReturn) await tx.user.update({ where: { id: userId }, data: { returnDiscountPct: null, returnDiscountUntil: null, discountCampaignId: null } });

  return tx.appointment.create({
    data: {
      userId, createdById, barberId: barber.id, date, time: fromMin(start), startMin: start, endMin: end,
      priceCents: lines.reduce((t, x) => t + x.priceCents, 0), duration: services.duration,
      ...(usedReturn && { discountPct: pct, discountUntil: u.returnDiscountUntil, discountCampaignId: u.discountCampaignId }),
      ...coupon,
      services: { create: lines.map((x, i) => ({ serviceId: x.id, name: x.name, priceCents: x.priceCents, duration: x.duration, qty: x.qty, sortOrder: i })) },
    },
    include,
  });
}

// Tenta de novo em corrida com outro cliente ou pool ocupado (recalcula com os dados novos).
async function withRetry(fn) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await prisma.$transaction(fn, TX); }
    catch (e) { if (!isRetryable(e)) throw e; }
  }
  throw new HttpError(409, 'Muitas pessoas agendando agora. Tente novamente.');
}

// createdById: quem marcou pela recepção (o agendamento continua sendo do cliente, com as mesmas regras do site).
export async function createAppointment(userId, { serviceIds, barberId, date, time, couponCode }, include, { createdById = null } = {}) {
  const start = toMin(time);
  const services = await resolveServices(serviceIds);
  const day = await assertBookable(prisma, date, start, services.duration);
  return withRetry(async (tx) => {
    await checkClient(tx, userId, date, start, start + services.duration, 1, !!createdById);
    return bookInTx(tx, userId, { services, barberId, date, start, day, include, createdById, couponCode });
  });
}

/* ---------- Família: pai e crianças ao mesmo tempo, cada um com o seu barbeiro ---------- */

// Serviços do adulto (sem serviço infantil; pode ser vazio = só as crianças) e o serviço infantil x quantidade.
async function familyServices(serviceIds, kidsServiceId, kids) {
  const kidsServices = await resolveServices(Array(kids).fill(kidsServiceId));
  if (!kidsServices.kids) throw new HttpError(400, 'Escolha o serviço infantil para as crianças.');
  const parent = serviceIds?.length ? await resolveServices(serviceIds) : null;
  if (parent?.kids) throw new HttpError(400, 'O corte das crianças vai à parte, com o barbeiro infantil.');
  return { parent, kids: kidsServices };
}

// Horários em que as crianças começam com um barbeiro infantil e o adulto, no mesmo horário, com outro barbeiro.
// Sem serviços do adulto, é a agenda normal do serviço infantil.
export async function familyAvailability(date, serviceIds, kidsServiceId, kids) {
  const { parent, kids: k } = await familyServices(serviceIds, kidsServiceId, kids);
  if (!parent) return availability(date, 'any', Array(kids).fill(kidsServiceId));
  if (!isDateStr(date)) throw new HttpError(400, 'Data inválida.');
  const now = nowLocal();
  const day = await getDay(date);
  if (date < now.date || date > addDays(now.date, config.BOOKING_WINDOW_DAYS) || !day.open) return [];
  const barbers = await activeBarbers(prisma);
  const ids = barbers.map((b) => b.id);
  const [{ busyOf }, dayOf] = await Promise.all([loadBusy(prisma, date, date, ids), loadBarberDays(prisma, ids)]);
  const from = firstStart(date, now);
  const startsFor = (b, duration) => new Set(barberStarts(dayOf(day, b.id), busyOf(b.id, date), duration, from));
  const parentStarts = new Map(barbers.map((b) => [b.id, startsFor(b, parent.duration)]));
  const kidsStarts = new Map(barbers.filter((b) => b.kids).map((b) => [b.id, startsFor(b, k.duration)]));
  const times = new Set();
  for (const [kid, ks] of kidsStarts) {
    for (const t of ks) if (barbers.some((b) => b.id !== kid && parentStarts.get(b.id).has(t))) times.add(t);
  }
  return [...times].sort((a, b) => a - b).map((t) => ({ time: fromMin(t), endTime: fromMin(t + parent.duration), kidsEndTime: fromMin(t + k.duration) }));
}

// Quem está livre no horário: para o adulto e (barbeiros infantis) para as crianças. Precisam ser pessoas diferentes.
export async function familyBarbersAt(date, time, serviceIds, kidsServiceId, kids) {
  const { parent } = await familyServices(serviceIds, kidsServiceId, kids);
  return {
    parent: parent ? await barbersAt(date, time, serviceIds) : [],
    kids: await barbersAt(date, time, Array(kids).fill(kidsServiceId)),
  };
}

// Reserva da família numa transação só: o atendimento das crianças (barbeiro infantil) e o do adulto (outro barbeiro),
// no mesmo horário. Ou os dois são criados, ou nenhum. O desconto de retorno vai para o atendimento do adulto.
export async function createFamilyAppointments(userId, { serviceIds, kidsServiceId, kids, barberId, kidsBarberId, date, time }, include) {
  const start = toMin(time);
  const { parent, kids: k } = await familyServices(serviceIds, kidsServiceId, kids);
  const longest = Math.max(parent?.duration ?? 0, k.duration);
  const day = await assertBookable(prisma, date, start, longest);
  if (parent && barberId && barberId !== 'any' && barberId === kidsBarberId) throw new HttpError(400, 'Escolha barbeiros diferentes para você e para as crianças: os atendimentos são no mesmo horário.');
  return withRetry(async (tx) => {
    await checkClient(tx, userId, date, start, start + longest, parent ? 2 : 1);
    const parentPick = parent && barberId && barberId !== 'any' ? [barberId] : []; // não tira do adulto o barbeiro que ele escolheu
    const kidsAppt = await bookInTx(tx, userId, { services: k, barberId: kidsBarberId, date, start, day, include, avoid: parentPick, discount: !parent });
    const parentAppt = parent && await bookInTx(tx, userId, { services: parent, barberId, date, start, day, include, avoid: [kidsAppt.barberId] });
    return [parentAppt, kidsAppt].filter(Boolean);
  });
}

// Bloqueio de um intervalo da agenda do barbeiro (ex.: 14:00 às 15:30), dentro do expediente.
export async function createBlock(barberId, { date, start: startTime, end: endTime, reason }) {
  const start = toMin(startTime), end = toMin(endTime);
  if (end <= start) throw new HttpError(400, 'O fim do bloqueio precisa ser depois do início.');
  assertDateInWindow(date);
  const day = await barberDayOn(barberId, date);
  if (!day.open || start < day.openMin || end > day.closeMin) throw new HttpError(400, 'O bloqueio precisa estar dentro do seu expediente do dia.');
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
