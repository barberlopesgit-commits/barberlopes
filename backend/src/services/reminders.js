import { prisma } from '../db.js';
import { config } from '../config.js';
import { nowLocal } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { notify } from './notify.js';
import { waMessage } from './waTemplates.js';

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
    } catch (e) { console.error('[reminders]', e.message); }
  };
  setInterval(tick, 5 * 60 * 1000).unref();
  console.log('Lembretes ativados');
}
