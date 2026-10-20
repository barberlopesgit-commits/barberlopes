import { z } from 'zod';

// Guarda só dígitos com DDI (5511999998888). Retorna null se vazio e undefined se inválido.
export function normalizePhone(input) {
  const d = String(input ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return undefined;
}
export const nationalPhone = (p) => (p ? p.replace(/^55/, '') : '');

export const phoneSchema = z.string().trim().transform((v, ctx) => {
  const n = normalizePhone(v);
  if (n === undefined) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Celular inválido. Use DDD + número.' }); return z.NEVER; }
  return n;
});
