import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';

// Código do cupom: letras, números, hífen e sublinhado, sempre gravado e comparado em maiúsculas.
export const CODE_RE = /^[A-Z0-9_-]{3,30}$/;
export const normalizeCode = (code) => String(code ?? '').trim().toUpperCase();

// Usos = agendamentos não cancelados com o cupom (cancelar devolve o uso, sem contador para dessincronizar).
const activeUses = (db, where) => db.appointment.count({ where: { ...where, status: { not: 'CANCELLED' } } });
export const usesOf = (db, couponIds) => db.appointment.groupBy({ by: ['couponId'], where: { couponId: { in: couponIds }, status: { not: 'CANCELLED' } }, _count: true });

// Cupom válido para este cliente agora. byStaff: a mensagem fala do cliente (recepção), não de "você".
// Roda dentro da transação da reserva (Serializable): dois clientes não passam juntos do limite de usos.
export async function resolveCoupon(db, code, userId, { byStaff = false } = {}) {
  const c = normalizeCode(code);
  const coupon = CODE_RE.test(c) ? await db.coupon.findUnique({ where: { code: c } }) : null;
  if (!coupon) throw new HttpError(400, 'Cupom não encontrado. Confira o código.');
  if (!coupon.active) throw new HttpError(400, 'Este cupom não está mais ativo.');
  if (coupon.validUntil && coupon.validUntil < nowLocal().date) throw new HttpError(400, 'Este cupom expirou.');
  if (await activeUses(db, { couponId: coupon.id, userId })) throw new HttpError(400, byStaff ? 'O cliente já usou este cupom.' : 'Você já usou este cupom.');
  if (coupon.maxUses != null && (await activeUses(db, { couponId: coupon.id })) >= coupon.maxUses) throw new HttpError(400, 'Este cupom já atingiu o limite de usos.');
  return coupon;
}

// Desconto nas linhas (cada linha já é o total do serviço). Percentual: mesmo arredondamento do desconto de retorno.
// Valor fixo: dividido entre as linhas na proporção do preço, sem passar do total (nunca fica negativo).
export function applyCoupon(coupon, lines) {
  const total = lines.reduce((t, x) => t + x.priceCents, 0);
  let priced;
  if (coupon.kind === 'PERCENT') {
    priced = lines.map((x) => ({ ...x, priceCents: Math.round((x.priceCents * (100 - coupon.value)) / 100) }));
  } else {
    const off = Math.min(coupon.value, total);
    let left = off;
    priced = lines.map((x, i) => {
      const share = i === lines.length - 1 ? left : Math.min(left, total ? Math.round((off * x.priceCents) / total) : 0);
      left -= share;
      return { ...x, priceCents: x.priceCents - share };
    });
  }
  return { lines: priced, discountCents: total - priced.reduce((t, x) => t + x.priceCents, 0) };
}

export const describeCoupon = (c) => (c.kind === 'PERCENT' ? `${c.value}%` : (c.value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

// Prévia para a tela: quanto fica com o cupom e se o desconto de retorno do cliente vale mais (não acumulam).
export async function previewCoupon(code, services, user, { byStaff = false } = {}) {
  const coupon = await resolveCoupon(prisma, code, user.id, { byStaff });
  const { discountCents } = applyCoupon(coupon, services.list);
  const returnPct = user.returnDiscountPct && user.returnDiscountUntil > new Date() ? user.returnDiscountPct : 0;
  const returnCents = services.list.reduce((t, x) => t + x.priceCents - Math.round((x.priceCents * (100 - returnPct)) / 100), 0);
  const useCoupon = discountCents > returnCents;
  return {
    code: coupon.code, label: describeCoupon(coupon),
    subtotal: services.priceCents / 100, discount: discountCents / 100, total: (services.priceCents - discountCents) / 100,
    applies: useCoupon,
    ...(!useCoupon && { message: `${byStaff ? 'O cliente tem' : 'Você tem'} um desconto de retorno de ${returnPct}%, que é maior. Ele será usado no lugar do cupom.` }),
  };
}
