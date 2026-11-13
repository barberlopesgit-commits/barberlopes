import { prisma } from '../db.js';
import { nowLocal } from '../lib/time.js';

export const REMOVED_NAME = 'Cliente removido';

// O que ainda está em andamento e impede a exclusão: nada de cobrança recorrente, horário ou pedido sem dono.
async function blockers(tx, userId) {
  const today = nowLocal().date;
  const [appointments, unpaid, orders, subscriptions, registrations] = await Promise.all([
    tx.appointment.findMany({ where: { userId, status: 'CONFIRMED', date: { gte: today } }, select: { id: true } }),
    tx.appointment.findMany({ where: { userId, status: 'COMPLETED' }, select: { id: true } })
      .then((list) => tx.financialEntry.count({ where: { sourceType: 'appointment', status: 'PENDING', sourceId: { in: list.map((a) => a.id) } } })),
    tx.order.count({ where: { userId, status: { in: ['PENDING_PAYMENT', 'PAID', 'READY_FOR_PICKUP', 'PAYMENT_REVIEW'] } } }),
    tx.subscription.count({ where: { userId, status: { in: ['PENDING', 'ACTIVE', 'OVERDUE'] } } }),
    tx.eventRegistration.count({
      where: { userId, OR: [{ status: { in: ['PENDING_PAYMENT', 'PAYMENT_REVIEW'] } }, { status: 'CONFIRMED', event: { date: { gte: today } } }] },
    }),
  ]);
  return [
    appointments.length && 'cancele seus agendamentos marcados',
    unpaid && 'acerte com a barbearia os atendimentos aguardando pagamento',
    orders && 'conclua ou cancele seus pedidos em andamento',
    subscriptions && 'cancele o seu plano VIP',
    registrations && 'conclua ou cancele suas inscrições em eventos',
  ].filter(Boolean);
}

// Exclui a conta removendo os dados pessoais. Pedidos, atendimentos, comissões e lançamentos continuam, sem identificar
// a pessoa: o caixa, as comissões e os registros financeiros precisam continuar corretos.
// Devolve { blocked } se algo impedir, ou { avatarUrl } com a foto a apagar depois de confirmar.
export async function deleteAccount(userId) {
  return prisma.$transaction(async (tx) => {
    const blocked = await blockers(tx, userId);
    if (blocked.length) return { blocked };
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });

    const registrations = await tx.eventRegistration.findMany({ where: { userId }, select: { id: true, participantName: true } });
    const [appointments, payments] = await Promise.all([
      tx.appointment.findMany({ where: { userId }, select: { id: true } }),
      tx.payment.findMany({ where: { OR: [{ order: { userId } }, { subscription: { userId } }, { registration: { userId } }] }, select: { id: true } }),
    ]);
    const entries = await tx.financialEntry.findMany({
      where: { OR: [{ sourceType: 'appointment', sourceId: { in: appointments.map((a) => a.id) } }, { sourceType: 'payment', sourceId: { in: payments.map((p) => p.id) } }] },
      select: { id: true, description: true },
    });
    const names = [...new Set([user.name, ...registrations.map((r) => r.participantName)])].filter(Boolean);
    for (const e of entries) {
      const description = names.reduce((text, name) => text.replaceAll(name, REMOVED_NAME), e.description);
      if (description !== e.description) await tx.financialEntry.update({ where: { id: e.id }, data: { description } });
    }

    await tx.eventRegistration.updateMany({ where: { userId }, data: { participantName: REMOVED_NAME, artistName: null, phone: '', notes: null } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.campaignRecipient.updateMany({ where: { userId, status: 'PENDING' }, data: { status: 'SKIPPED', error: 'conta excluída' } });
    await tx.socialAccount.deleteMany({ where: { userId } });
    await tx.passwordReset.deleteMany({ where: { userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        name: REMOVED_NAME, email: `removido-${userId}@excluido.invalid`, emailVerified: false, phone: null, passwordHash: null, avatarUrl: null,
        asaasCustomerId: null, returnMessages: false, returnDiscountPct: null, returnDiscountUntil: null, discountCampaignId: null,
        tokenVersion: { increment: 1 }, deletedAt: new Date(), // encerra todas as sessões
      },
    });
    return { avatarUrl: user.avatarUrl };
  }, { timeout: 20000 });
}
