import { prisma } from '../db.js';

// Configurações editáveis pelo dono no painel (chave -> valor em texto).
export const RETURN_DISCOUNT = 'return_discount_pct'; // % de desconto da mensagem de retorno (0 = só o convite)
export const RETURN_DISCOUNT_DAYS = 7; // validade do desconto a partir da mensagem

export async function getNumberSetting(key, fallback = 0) {
  const s = await prisma.setting.findUnique({ where: { key } });
  const n = Number(s?.value);
  return Number.isFinite(n) ? n : fallback;
}
export const setSetting = (key, value) => prisma.setting.upsert({ where: { key }, update: { value: String(value) }, create: { key, value: String(value) } });

