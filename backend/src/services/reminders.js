import { prisma } from '../db.js';
import { config } from '../config.js';
import { nowLocal } from '../lib/time.js';
import { notify } from './notify.js';

// A cada 5 min avisa o cliente quando falta até 2h para o horário (uma vez só).
export function startReminders() {
  const tick = async () => {
    try {
      const now = nowLocal();
      const h = Number(now.time.slice(0, 2)) + 2;
      const limit = `${String(Math.min(h, 23)).padStart(2, '0')}:${now.time.slice(3)}`;
      const due = await prisma.appointment.findMany({
        where: { status: 'CONFIRMED', reminderSentAt: null, date: now.date, time: { gt: now.time, lte: limit } },
        include: { user: true, barber: true, service: true },
      });
      for (const a of due) {
        const claimed = await prisma.appointment.updateMany({ where: { id: a.id, reminderSentAt: null }, data: { reminderSentAt: new Date() } });
        if (claimed.count === 0) continue; // outra instância já cuidou
        await notify({ userId: a.userId, phone: a.user.phone, message: `Lembrete: hoje às ${a.time} você tem ${a.service.name} com ${a.barber.name} na ${config.SHOP_NAME}. Te esperamos!` });
      }
    } catch (e) { console.error('[reminders]', e.message); }
  };
  setInterval(tick, 5 * 60 * 1000).unref();
  console.log('Lembretes ativados');
}
