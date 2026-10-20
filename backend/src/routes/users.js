import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { randomBytes } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { HttpError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { signToken } from '../lib/jwt.js';
import { phoneSchema } from '../lib/phone.js';
import { serializeUser } from '../lib/serialize.js';

export const usersRouter = Router();
export const UPLOAD_DIR = path.resolve('uploads');
usersRouter.use(requireAuth);

usersRouter.get('/me', (req, res) => res.json(serializeUser(req.user)));

const updateSchema = z.object({
  name: z.string().trim().min(2, 'Nome muito curto').max(80).optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido').max(120).optional(),
  phone: phoneSchema.nullish(),
  password: z.string().min(8, 'A senha precisa ter 8+ caracteres').max(128).optional(),
  currentPassword: z.string().max(128).optional(),
});

usersRouter.put('/me', validate(updateSchema), async (req, res) => {
  const u = req.user, d = req.valid.body;
  const emailChanged = d.email && d.email !== u.email;
  // Trocar senha ou e-mail exige a senha atual (quem só tem login social não tem senha a confirmar).
  if (u.passwordHash && (d.password || emailChanged)) {
    if (!d.currentPassword || !(await verifyPassword(d.currentPassword, u.passwordHash))) throw new HttpError(400, 'Senha atual incorreta.');
  }
  const data = {};
  if (d.name) data.name = d.name;
  if (emailChanged) { data.email = d.email; data.emailVerified = false; }
  if (d.phone !== undefined) data.phone = d.phone;
  if (d.password) { data.passwordHash = await hashPassword(d.password); data.tokenVersion = { increment: 1 }; }
  let updated;
  try { updated = await prisma.user.update({ where: { id: u.id }, data, include: { barber: true } }); }
  catch (e) { if (e.code === 'P2002') throw new HttpError(409, 'Este e-mail já está em uso.'); throw e; }
  // Trocou a senha: os tokens antigos morreram, devolvemos um novo para manter esta sessão.
  res.json({ ...serializeUser(updated), ...(d.password && { token: signToken(updated) }) });
});

const MAGIC = [
  { ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'webp', test: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitos envios. Tente mais tarde.' } });

usersRouter.post('/me/avatar', uploadLimiter, upload.single('avatar'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Envie uma imagem.');
  const kind = MAGIC.find((m) => m.test(req.file.buffer)); // confere o conteúdo real, não o nome/mime enviado
  if (!kind) throw new HttpError(400, 'Formato inválido. Use JPG, PNG ou WEBP.');
  await mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${req.user.id}-${randomBytes(8).toString('hex')}.${kind.ext}`;
  await writeFile(path.join(UPLOAD_DIR, name), req.file.buffer);
  const prefix = `${config.API_PUBLIC_URL}/uploads/`;
  if (req.user.avatarUrl?.startsWith(prefix)) await unlink(path.join(UPLOAD_DIR, path.basename(req.user.avatarUrl))).catch(() => {});
  const avatar = `${prefix}${name}`;
  await prisma.user.update({ where: { id: req.user.id }, data: { avatarUrl: avatar } });
  res.json({ avatar });
});
