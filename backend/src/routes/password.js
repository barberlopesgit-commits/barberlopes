import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { signToken } from '../lib/jwt.js';
import { serializeUser } from '../lib/serialize.js';
import { CODE_TTL_MIN, RESEND_COOLDOWN_SEC, requestReset, resetPassword, verifyCode } from '../services/passwordReset.js';

export const passwordRouter = Router();

const limiter = (limit) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' },
});
const email = z.string().trim().toLowerCase().email('E-mail inválido').max(120);

// Resposta idêntica (e imediata) exista ou não a conta: o envio acontece em segundo plano,
// então nem o conteúdo nem o tempo de resposta revelam quais e-mails estão cadastrados.
passwordRouter.post('/forgot', limiter(5), validate(z.object({ email })), (req, res) => {
  requestReset(req.valid.body.email).catch((e) => console.error('[password-reset]', e.message)); // a mensagem de erro nunca contém o código
  res.status(202).json({
    message: 'Se houver uma conta com este e-mail, enviamos um código de verificação. Confira a caixa de entrada e o spam.',
    expiresInMinutes: CODE_TTL_MIN, resendAfterSeconds: RESEND_COOLDOWN_SEC,
  });
});

passwordRouter.post('/verify', limiter(15), validate(z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'O código tem 6 números.') })), async (req, res) => {
  res.json({ resetToken: await verifyCode(req.valid.body.email, req.valid.body.code) });
});

const resetSchema = z.object({
  resetToken: z.string().min(10).max(2000),
  password: z.string().min(8, 'A senha precisa ter 8+ caracteres').max(128),
  confirmPassword: z.string().max(128),
}).refine((b) => b.password === b.confirmPassword, { message: 'As senhas não conferem.', path: ['confirmPassword'] });

// Já devolve uma sessão nova: as antigas (em qualquer aparelho) foram invalidadas pelo tokenVersion.
passwordRouter.post('/reset', limiter(10), validate(resetSchema), async (req, res) => {
  const user = await resetPassword(req.valid.body.resetToken, req.valid.body.password);
  res.json({ token: signToken(user), user: serializeUser(user) });
});
