// Desconto do cliente: um só por vez, aplicado sozinho no próximo agendamento pelo site.
// Convite de 15 dias, campanha e desconto devolvido no cancelamento usam esta função: fica sempre o melhor
// desconto válido (maior percentual; no empate, o que vale por mais tempo). campaignId diz de onde veio.
export function grantDiscount(db, userId, { pct, until, campaignId = null }) {
  if (!pct || !(until > new Date())) return Promise.resolve({ count: 0 });
  return db.user.updateMany({
    where: {
      id: userId,
      OR: [
        { returnDiscountPct: null }, { returnDiscountUntil: null }, { returnDiscountUntil: { lt: new Date() } },
        { returnDiscountPct: { lt: pct } }, { returnDiscountPct: pct, returnDiscountUntil: { lt: until } },
      ],
    },
    data: { returnDiscountPct: pct, returnDiscountUntil: until, discountCampaignId: campaignId },
  });
}

// Fim do dia (horário de Brasília) daqui a `days` dias.
export const endOfDay = (isoDate) => new Date(`${isoDate}T23:59:59-03:00`);
