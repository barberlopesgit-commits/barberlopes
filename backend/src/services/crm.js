import { prisma } from '../db.js';
import { addDays, nowLocal } from '../lib/time.js';
import { nationalPhone } from '../lib/phone.js';
import { toCsv } from '../lib/csv.js';

// Públicos do CRM: calculados na hora a partir do histórico (nada fica gravado). Só clientes com conta ativa.
export const SEGMENTS = {
  inactive: { label: 'Inativos', description: 'Já foram atendidos, mas não voltam há {days} dias e não têm horário marcado.', test: (s, t) => s.visits > 0 && s.lastVisit <= t.inactiveSince && !s.next },
  frequent: { label: 'Frequentes', description: '3 ou mais atendimentos nos últimos 90 dias.', test: (s) => s.recentVisits >= 3 },
  no_show: { label: 'Faltosos', description: 'Faltaram nos últimos 90 dias e não têm horário marcado.', test: (s) => s.recentNoShows > 0 && !s.next },
  new: { label: 'Novos', description: 'Primeiro atendimento nos últimos 30 dias.', test: (s, t) => s.visits > 0 && s.firstVisit >= t.newSince },
  never: { label: 'Nunca agendaram', description: 'Criaram a conta, mas nunca marcaram horário.', test: (s) => s.bookings === 0 },
  vip_active: { label: 'VIP ativos', description: 'Assinatura VIP em dia.', test: (s) => s.vip === 'ACTIVE' },
  vip_former: { label: 'Ex-VIP', description: 'Já tiveram o plano VIP e hoje não têm.', test: (s) => s.vipFormer },
  store: { label: 'Compraram na loja', description: 'Pelo menos uma compra paga na loja.', test: (s) => s.orders > 0 },
};
export const DEFAULT_INACTIVE_DAYS = 90;

// Pode receber campanha: celular cadastrado e aceitou promoções (opção no Perfil).
export const canReceive = (u) => !!u.phone && u.returnMessages && !u.deletedAt && u.role === 'CLIENT';

async function clientStats() {
  const today = nowLocal().date, since90 = addDays(today, -90);
  const users = await prisma.user.findMany({
    where: { role: 'CLIENT', deletedAt: null },
    select: { id: true, name: true, email: true, phone: true, returnMessages: true, role: true, deletedAt: true, createdAt: true },
    orderBy: { name: 'asc' },
  });
  const [visits, recent, next, noShows, bookings, subs, orders] = await Promise.all([
    prisma.appointment.groupBy({ by: ['userId'], where: { status: 'COMPLETED' }, _count: true, _max: { date: true }, _min: { date: true } }),
    prisma.appointment.groupBy({ by: ['userId'], where: { status: 'COMPLETED', date: { gte: since90 } }, _count: true }),
    prisma.appointment.groupBy({ by: ['userId'], where: { status: 'CONFIRMED', date: { gte: today } }, _min: { date: true } }),
    prisma.appointment.groupBy({ by: ['userId'], where: { status: 'NO_SHOW', date: { gte: since90 } }, _count: true }),
    prisma.appointment.groupBy({ by: ['userId'], _count: true }),
    prisma.subscription.findMany({ select: { userId: true, status: true } }),
    prisma.order.groupBy({ by: ['userId'], where: { status: { in: ['PAID', 'READY_FOR_PICKUP', 'DELIVERED'] } }, _count: true }),
  ]);
  const index = (rows) => new Map(rows.map((r) => [r.userId, r]));
  const [v, r, n, ns, b, o] = [visits, recent, next, noShows, bookings, orders].map(index);
  const subsOf = new Map();
  for (const s of subs) subsOf.set(s.userId, [...(subsOf.get(s.userId) ?? []), s.status]);
  return users.map((u) => {
    const st = subsOf.get(u.id) ?? [];
    const vip = st.includes('ACTIVE') ? 'ACTIVE' : null;
    return {
      user: u,
      visits: v.get(u.id)?._count ?? 0, lastVisit: v.get(u.id)?._max.date ?? null, firstVisit: v.get(u.id)?._min.date ?? null,
      recentVisits: r.get(u.id)?._count ?? 0, next: n.get(u.id)?._min.date ?? null, recentNoShows: ns.get(u.id)?._count ?? 0,
      bookings: b.get(u.id)?._count ?? 0, orders: o.get(u.id)?._count ?? 0,
      vip, vipFormer: !vip && !st.includes('PENDING') && !st.includes('OVERDUE') && st.some((x) => x === 'CANCELLED'),
    };
  });
}

const thresholds = (days) => {
  const today = nowLocal().date;
  return { inactiveSince: addDays(today, -days), newSince: addDays(today, -30) };
};
const describe = (id, days) => SEGMENTS[id].description.replace('{days}', days);

// Resumo de todos os públicos: quantos são e quantos podem receber campanha.
export async function segmentSummary(days = DEFAULT_INACTIVE_DAYS) {
  const stats = await clientStats();
  const t = thresholds(days);
  return Object.entries(SEGMENTS).map(([id, s]) => {
    const members = stats.filter((x) => s.test(x, t));
    return { id, label: s.label, description: describe(id, days), total: members.length, reachable: members.filter((x) => canReceive(x.user)).length };
  });
}

// Pessoas de um público, com o motivo de quem não pode receber campanha.
export async function segmentMembers(id, days = DEFAULT_INACTIVE_DAYS) {
  const s = SEGMENTS[id];
  const t = thresholds(days);
  const members = (await clientStats()).filter((x) => s.test(x, t));
  return {
    id, label: s.label, description: describe(id, days), days,
    members: members.map((x) => ({
      id: x.user.id, name: x.user.name, email: x.user.email, phone: nationalPhone(x.user.phone), since: x.user.createdAt,
      visits: x.visits, lastVisit: x.lastVisit, nextAppointment: x.next,
      reachable: canReceive(x.user), reason: !x.user.phone ? 'sem celular' : !x.user.returnMessages ? 'não aceita promoções' : null,
    })),
  };
}

export function segmentCsv(seg) {
  const br = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
  return toCsv([
    [seg.label, seg.description], [],
    ['Nome', 'Celular', 'E-mail', 'Atendimentos', 'Última visita', 'Próximo horário', 'Aceita promoções'],
    ...seg.members.map((m) => [m.name, m.phone, m.email, m.visits, br(m.lastVisit), br(m.nextAppointment), m.reachable ? 'Sim' : `Não (${m.reason})`]),
  ]);
}
