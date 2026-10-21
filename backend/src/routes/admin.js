import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { addDays, nowLocal, TIME_RE, toMin, weekday } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { exceptionToApi, fitsDay, getDay, getWeek, weekToApi } from '../services/hours.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

// Visão geral com números reais do banco. Os módulos novos (loja, VIP, financeiro) entram aqui conforme forem criados.
adminRouter.get('/overview', async (req, res) => {
  const now = nowLocal();
  const monthStart = `${now.date.slice(0, 7)}-01`;
  const [clients, barbers, today, upcoming, byStatus, revenue] = await Promise.all([
    prisma.user.count({ where: { role: 'CLIENT' } }),
    prisma.barber.count({ where: { active: true } }),
    prisma.appointment.count({ where: { date: now.date, status: { not: 'CANCELLED' } } }),
    prisma.appointment.count({ where: { status: 'CONFIRMED', date: { gte: now.date, lte: addDays(now.date, 7) } } }),
    prisma.appointment.groupBy({ by: ['status'], where: { date: { gte: monthStart, lte: now.date } }, _count: true }),
    // Serviços concluídos no mês (valor do serviço, pago na barbearia). Não é dinheiro conferido em caixa.
    prisma.appointment.aggregate({ where: { status: 'COMPLETED', date: { gte: monthStart, lte: now.date } }, _sum: { priceCents: true } }),
  ]);
  res.json({
    clients, barbers,
    appointments: {
      today, next7Days: upcoming,
      month: Object.fromEntries(byStatus.map((s) => [s.status.toLowerCase(), s._count])),
    },
    completedServicesMonth: (revenue._sum.priceCents ?? 0) / 100,
    period: { from: monthStart, to: now.date },
  });
});

/* ---------- Horário de funcionamento ---------- */

const time = z.string().regex(TIME_RE, 'Horário inválido (use HH:mm)');
const step = config.SLOT_STEP_MINUTES;
const hoursFields = { openTime: time, closeTime: time, breakStart: time.nullish(), breakEnd: time.nullish() };

// Regras comuns a um dia da semana e a uma exceção com horário especial (valores ainda em "HH:mm").
function checkHours(d, ctx) {
  const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  const [open, close] = [toMin(d.openTime), toMin(d.closeTime)];
  const [bs, be] = [d.breakStart ? toMin(d.breakStart) : null, d.breakEnd ? toMin(d.breakEnd) : null];
  if (close <= open) issue('O fechamento precisa ser depois da abertura.');
  if ([open, close, bs, be].some((m) => m != null && m % step !== 0)) issue(`Use horários múltiplos de ${step} minutos.`);
  if ((bs == null) !== (be == null)) issue('Informe início e fim do intervalo, ou deixe os dois vazios.');
  else if (bs != null && !(open < bs && bs < be && be < close)) issue('O intervalo precisa ficar dentro do expediente.');
}
const toMinutes = (d) => ({
  openMin: toMin(d.openTime), closeMin: toMin(d.closeTime),
  breakStartMin: d.breakStart ? toMin(d.breakStart) : null, breakEndMin: d.breakEnd ? toMin(d.breakEnd) : null,
});

const weekdayNum = z.number().int().min(0).max(6);
const dayInput = z.discriminatedUnion('open', [
  z.object({ weekday: weekdayNum, open: z.literal(false) }),
  z.object({ weekday: weekdayNum, open: z.literal(true), ...hoursFields }),
]).superRefine((d, ctx) => { if (d.open) checkHours(d, ctx); });

const weekSchema = z.object({ days: z.array(dayInput).length(7) })
  .refine((b) => new Set(b.days.map((d) => d.weekday)).size === 7, 'Envie os 7 dias da semana, uma vez cada.');

// Agendamentos confirmados futuros que deixariam de caber no novo horário. Não são cancelados automaticamente:
// o admin vê a lista e decide (avisar o cliente, remarcar, cancelar pela agenda do barbeiro).
async function conflictsFor(dayRules, dates) {
  const now = nowLocal();
  const appts = await prisma.appointment.findMany({
    where: { status: 'CONFIRMED', date: dates ? { in: dates } : { gte: now.date } },
    include: { user: { select: { name: true } }, barber: true, services: { orderBy: { sortOrder: 'asc' } } }, orderBy: [{ date: 'asc' }, { startMin: 'asc' }],
  });
  return appts.filter((a) => !(a.date === now.date && a.startMin <= now.min))
    .filter((a) => { const r = dayRules(a.date); return !r || !fitsDay(r, a.startMin, a.endMin); })
    .map((a) => ({ id: a.id, date: a.date, time: a.time, clientName: a.user.name, barberName: a.barber.name, services: serviceNames(a) }));
}

adminRouter.get('/schedule', async (req, res) => {
  const [week, exceptions] = await Promise.all([
    getWeek(),
    prisma.scheduleException.findMany({ where: { date: { gte: nowLocal().date } }, orderBy: { date: 'asc' } }),
  ]);
  res.json({ stepMinutes: step, week: weekToApi(week), exceptions: exceptions.map(exceptionToApi) });
});

adminRouter.put('/schedule/week', validate(weekSchema), async (req, res) => {
  const days = req.valid.body.days.map((d) => (d.open ? { weekday: d.weekday, open: true, ...toMinutes(d) } : { weekday: d.weekday, open: false }));
  await prisma.$transaction(days.map((d) => prisma.businessHours.upsert({ where: { weekday: d.weekday }, update: d, create: d })));
  // Conflitos avaliados com as regras efetivas (exceções continuam valendo nos dias delas).
  const exceptions = new Map((await prisma.scheduleException.findMany({ where: { date: { gte: nowLocal().date } } })).map((e) => [e.date, e]));
  const week = await getWeek();
  const rules = (date) => {
    const e = exceptions.get(date);
    if (e) return e.closed ? { open: false } : { open: true, openMin: e.openMin, closeMin: e.closeMin, breakStartMin: e.breakStartMin, breakEndMin: e.breakEndMin };
    return week[weekday(date)];
  };
  res.json({ week: weekToApi(week), conflicts: await conflictsFor(rules) });
});

const dateParam = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida') });
const reason = z.string().trim().max(80).optional();
const exceptionSchema = z.discriminatedUnion('closed', [
  z.object({ closed: z.literal(true), reason }),
  z.object({ closed: z.literal(false), reason, ...hoursFields }),
]).superRefine((d, ctx) => { if (!d.closed) checkHours(d, ctx); });

adminRouter.put('/schedule/exceptions/:date', validate(dateParam, 'params'), validate(exceptionSchema), async (req, res) => {
  const { date } = req.valid.params, b = req.valid.body;
  if (date < nowLocal().date) throw new HttpError(400, 'Não dá para alterar o horário de um dia que já passou.');
  const data = b.closed
    ? { closed: true, openMin: null, closeMin: null, breakStartMin: null, breakEndMin: null, reason: b.reason || null }
    : { closed: false, ...toMinutes(b), reason: b.reason || null };
  const e = await prisma.scheduleException.upsert({ where: { date }, update: data, create: { date, ...data } });
  const day = await getDay(date);
  res.json({ exception: exceptionToApi(e), conflicts: await conflictsFor(() => day, [date]) });
});

adminRouter.delete('/schedule/exceptions/:date', validate(dateParam, 'params'), async (req, res) => {
  const r = await prisma.scheduleException.deleteMany({ where: { date: req.valid.params.date } });
  if (!r.count) throw new HttpError(404, 'Exceção não encontrada.');
  res.status(204).end();
});
