import { prisma } from '../db.js';
import { config } from '../config.js';
import { addDays, nowLocal } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { notify } from './notify.js';
import { waMessage } from './waTemplates.js';
import { getNumberSetting, RETURN_DISCOUNT, RETURN_DISCOUNT_DAYS } from './settings.js';

export const FOLLOW_UP_DAYS = 15;

// Mensagem de retorno: 15 dias depois de cada atendimento concluído, uma vez só, das 9h às 20h.
// Só atendimentos de 15 ou 16 dias atrás (quem cortou antes desta função existir não recebe tudo de uma vez).
// Não envia se o cliente recusou no perfil, se já tem horário marcado ou se voltou depois desse atendimento.
export async function sendFollowUps(now = nowLocal()) {
  if (now.min < 9 * 60 || now.min >= 20 * 60) return;
  const target = addDays(now.date, -FOLLOW_UP_DAYS);
  const percent = await getNumberSetting(RETURN_DISCOUNT); // lido a cada rodada: vale o que o dono definiu na hora do envio
  const due = await prisma.appointment.findMany({
    where: { status: 'COMPLETED', followUpSentAt: null, date: { gte: addDays(target, -1), lte: target }, user: { returnMessages: true } },
    include: { user: true }, orderBy: [{ date: 'desc' }, { startMin: 'desc' }],
  });
  for (const a of due) {
    const claimed = await prisma.appointment.updateMany({ where: { id: a.id, followUpSentAt: null }, data: { followUpSentAt: new Date() } });
    if (claimed.count === 0) continue; // outra instância já cuidou
    const newer = await prisma.appointment.count({
      where: {
        userId: a.userId, id: { not: a.id },
        OR: [
          { status: 'CONFIRMED', date: { gte: now.date } }, // já marcou outro horário
          { status: 'COMPLETED', OR: [{ date: { gt: a.date } }, { date: a.date, startMin: { gt: a.startMin } }] }, // voltou depois
        ],
      },
    });
    if (newer) continue; // fica marcado como tratado, sem mensagem
    const firstName = a.user.name.split(' ')[0];
    const link = `${config.FRONTEND_URL}/agendar`;
    if (!percent) {
      await notify({ userId: a.userId, phone: a.user.phone, ...waMessage('retorno_cliente', firstName, config.SHOP_NAME, link) });
      continue;
    }
    // O desconto fica guardado no cliente (percentual e validade de agora): mudar o percentual depois não afeta quem já recebeu.
    const untilDate = addDays(now.date, RETURN_DISCOUNT_DAYS);
    const until = new Date(`${untilDate}T23:59:59-03:00`); // fim do dia, horário de Brasília
    await prisma.user.update({ where: { id: a.userId }, data: { returnDiscountPct: percent, returnDiscountUntil: until } });
    await notify({ userId: a.userId, phone: a.user.phone, ...waMessage('retorno_cliente_desconto', firstName, config.SHOP_NAME, untilDate.split('-').reverse().slice(0, 2).join('/'), percent, link) });
  }
}

// A cada 5 min avisa o cliente quando falta até 2h para o horário (uma vez só).
export function startReminders() {
  const tick = async () => {
    try {
      const now = nowLocal();
      const due = await prisma.appointment.findMany({
        where: { status: 'CONFIRMED', reminderSentAt: null, date: now.date, startMin: { gt: now.min, lte: now.min + 120 } },
        include: { user: true, barber: true, services: { orderBy: { sortOrder: 'asc' } } },
      });
      for (const a of due) {
        const claimed = await prisma.appointment.updateMany({ where: { id: a.id, reminderSentAt: null }, data: { reminderSentAt: new Date() } });
        if (claimed.count === 0) continue; // outra instância já cuidou
        await notify({ userId: a.userId, phone: a.user.phone, ...waMessage('lembrete_agendamento', a.time, serviceNames(a), a.barber.name, config.SHOP_NAME) });
      }
      await sendFollowUps(now);
    } catch (e) { console.error('[reminders]', e.message); }
  };
  setInterval(tick, 5 * 60 * 1000).unref();
  console.log('Lembretes ativados');
}
