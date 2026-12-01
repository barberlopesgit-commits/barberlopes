import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';
import { CODE_RE, normalizeCode, usesOf } from '../services/coupons.js';

// Cupons de desconto (administração). O uso acontece no agendamento do site e da recepção.
export const adminCouponsRouter = Router();
adminCouponsRouter.use('/coupons', requireAuth, requireAdmin);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const serialize = (c, uses = 0) => ({
  id: c.id, code: c.code, kind: c.kind === 'PERCENT' ? 'percent' : 'amount', value: c.kind === 'PERCENT' ? c.value : c.value / 100,
  active: c.active, validUntil: c.validUntil, maxUses: c.maxUses, uses, expired: !!c.validUntil && c.validUntil < nowLocal().date, createdAt: c.createdAt,
});

adminCouponsRouter.get('/coupons', async (req, res) => {
  const list = await prisma.coupon.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] });
  const uses = await usesOf(prisma, list.map((c) => c.id));
  res.json(list.map((c) => serialize(c, uses.find((u) => u.couponId === c.id)?._count ?? 0)));
});

const createSchema = z.object({
  code: z.string().transform(normalizeCode).pipe(z.string().regex(CODE_RE, 'Código com 3 a 30 letras, números, hífen ou sublinhado, sem espaços.')),
  kind: z.enum(['percent', 'amount']),
  value: z.coerce.number().positive('Informe o desconto.'),
  validUntil: date.nullish(),
  maxUses: z.coerce.number().int().min(1, 'Limite mínimo: 1 uso.').max(100000).nullish(),
}).superRefine((b, ctx) => {
  if (b.kind === 'percent' && (!Number.isInteger(b.value) || b.value > 100)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentual inteiro de 1 a 100.' });
  if (b.kind === 'amount' && b.value > 10000) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Valor máximo: R$ 10.000.' });
  if (b.validUntil && b.validUntil < nowLocal().date) ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'A validade não pode ser no passado.' });
});

adminCouponsRouter.post('/coupons', validate(createSchema), async (req, res) => {
  const b = req.valid.body;
  if (await prisma.coupon.findUnique({ where: { code: b.code } })) throw new HttpError(409, 'Já existe um cupom com este código.');
  const c = await prisma.coupon.create({ data: {
    code: b.code, kind: b.kind === 'percent' ? 'PERCENT' : 'AMOUNT', value: b.kind === 'percent' ? b.value : Math.round(b.value * 100),
    validUntil: b.validUntil ?? null, maxUses: b.maxUses ?? null,
  } });
  res.status(201).json(serialize(c));
});

// Ativar/desativar, validade e limite. Código e desconto não mudam depois de criado: para outro valor, crie outro cupom.
const patchSchema = z.object({
  active: z.boolean().optional(),
  validUntil: date.nullable().optional(),
  maxUses: z.coerce.number().int().min(1, 'Limite mínimo: 1 uso.').max(100000).nullable().optional(),
});
adminCouponsRouter.patch('/coupons/:id', validate(patchSchema), async (req, res) => {
  const found = await prisma.coupon.findUnique({ where: { id: req.params.id } });
  if (!found) throw new HttpError(404, 'Cupom não encontrado.');
  const c = await prisma.coupon.update({ where: { id: found.id }, data: req.valid.body });
  const uses = await usesOf(prisma, [c.id]);
  res.json(serialize(c, uses[0]?._count ?? 0));
});

// Apagar só cupom nunca usado (o histórico dos agendamentos guarda o código). Já usado: desative.
adminCouponsRouter.delete('/coupons/:id', async (req, res) => {
  const found = await prisma.coupon.findUnique({ where: { id: req.params.id } });
  if (!found) throw new HttpError(404, 'Cupom não encontrado.');
  if (await prisma.appointment.count({ where: { couponId: found.id } })) throw new HttpError(409, 'Este cupom já foi usado. Desative em vez de apagar.');
  await prisma.coupon.delete({ where: { id: found.id } });
  res.status(204).end();
});
