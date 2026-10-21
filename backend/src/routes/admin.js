import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { addDays, nowLocal } from '../lib/time.js';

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
