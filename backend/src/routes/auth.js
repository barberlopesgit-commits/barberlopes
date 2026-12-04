import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../lib/errors.js';
import { dummyVerify, hashPassword, verifyPassword } from '../lib/crypto.js';
import { signToken } from '../lib/jwt.js';
import { phoneSchema } from '../lib/phone.js';
import { serializeUser } from '../lib/serialize.js';
import { emailTypo, emailTypoMessage } from '../lib/emailTypo.js';

export const authRouter = Router();

const limiter = (limit, skipSuccessfulRequests = false) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, skipSuccessfulRequests, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Muitas tentativas. Aguarde alguns minutos.' },
});

const email = z.string().trim().toLowerCase().email('E-mail inválido').max(120);
// Cadastro: barra erro de digitação no domínio (ex.: @gmail.co). O login aceita o e-mail como foi cadastrado.
const newEmail = email.superRefine((v, ctx) => { const s = emailTypo(v); if (s) ctx.addIssue({ code: 'custom', message: emailTypoMessage(s) }); });
const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nome muito curto').max(80),
  email: newEmail,
  phone: phoneSchema.optional(),
  password: z.string().min(8, 'A senha precisa ter 8+ caracteres').max(128),
  acceptsPromos: z.boolean().optional(), // caixa no cadastro: convites e promoções por WhatsApp
});
const loginSchema = z.object({ email, password: z.string().min(1).max(128) });

authRouter.post('/register', limiter(100), validate(registerSchema), async (req, res) => {
  const { name, email, phone, password, acceptsPromos } = req.valid.body;
  if (await prisma.user.findUnique({ where: { email } })) throw new HttpError(409, 'Este e-mail já está cadastrado.');
  const user = await prisma.user.create({
    data: { name, email, phone: phone ?? null, passwordHash: await hashPassword(password), returnMessages: acceptsPromos === true },
    include: { barber: true },
  });
  res.status(201).json({ token: signToken(user), user: serializeUser(user) });
});

authRouter.post('/login', limiter(100, true), validate(loginSchema), async (req, res) => {
  const { email, password } = req.valid.body;
  const user = await prisma.user.findUnique({ where: { email }, include: { barber: true } });
  const ok = user?.passwordHash ? await verifyPassword(password, user.passwordHash) : (await dummyVerify(password), false);
  if (!ok) throw new HttpError(401, 'E-mail ou senha incorretos.');
  res.json({ token: signToken(user), user: serializeUser(user) });
});

// Encerra a sessão em todos os aparelhos (invalida todos os tokens emitidos).
authRouter.post('/logout-all', requireAuth, async (req, res) => {
  await prisma.user.update({ where: { id: req.user.id }, data: { tokenVersion: { increment: 1 } } });
  res.status(204).end();
});
