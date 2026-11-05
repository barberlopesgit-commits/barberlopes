import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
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
import { detectImage } from '../lib/images.js';
import { deleteImage, publicUrl, uploadImage } from '../services/storage.js';
import { deleteAccount } from '../services/account.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

usersRouter.get('/me', (req, res) => res.json(serializeUser(req.user)));

const updateSchema = z.object({
  name: z.string().trim().min(2, 'Nome muito curto').max(80).optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido').max(120).optional(),
  phone: phoneSchema.nullish(),
  password: z.string().min(8, 'A senha precisa ter 8+ caracteres').max(128).optional(),
  currentPassword: z.string().max(128).optional(),
  returnMessages: z.boolean().optional(),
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
  if (d.returnMessages !== undefined) data.returnMessages = d.returnMessages;
  if (d.password) { data.passwordHash = await hashPassword(d.password); data.tokenVersion = { increment: 1 }; }
  let updated;
  try { updated = await prisma.user.update({ where: { id: u.id }, data, include: { barber: true } }); }
  catch (e) { if (e.code === 'P2002') throw new HttpError(409, 'Este e-mail já está em uso.'); throw e; }
  // Trocou a senha: os tokens antigos morreram, devolvemos um novo para manter esta sessão.
  res.json({ ...serializeUser(updated), ...(d.password && { token: signToken(updated) }) });
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitos envios. Tente mais tarde.' } });

usersRouter.post('/me/avatar', uploadLimiter, upload.single('avatar'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Envie uma imagem.');
  const ext = detectImage(req.file.buffer); // confere o conteúdo real, não o nome/mime enviado
  if (!ext) throw new HttpError(400, 'Formato inválido. Use JPG, PNG ou WEBP.');
  const up = await uploadImage(req.file.buffer, { purpose: 'avatar', ext });
  const old = storedAvatarId(req.user.avatarUrl);
  await prisma.user.update({ where: { id: req.user.id }, data: { avatarUrl: up.url } });
  if (old) deleteImage(old).catch((e) => console.error('[avatar] foto antiga não apagada:', e.message));
  res.json({ avatar: publicUrl(up.url) });
});

const deleteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Muitas tentativas. Tente mais tarde.' } });
const deleteSchema = z.object({ confirm: z.literal('EXCLUIR', { errorMap: () => ({ message: 'Digite EXCLUIR para confirmar.' }) }), password: z.string().max(128).optional() });

// O próprio cliente exclui a conta. Barbeiro e administrador têm vínculos com a equipe: o dono precisa desfazer antes.
usersRouter.post('/me/delete', deleteLimiter, validate(deleteSchema), async (req, res) => {
  const u = req.user;
  if (u.role !== 'CLIENT') throw new HttpError(403, 'Conta de barbeiro ou administrador não pode ser excluída por aqui. Fale com o dono da barbearia.');
  if (u.passwordHash && (!req.valid.body.password || !(await verifyPassword(req.valid.body.password, u.passwordHash)))) throw new HttpError(400, 'Senha incorreta.');
  const { blocked, avatarUrl } = await deleteAccount(u.id);
  if (blocked) throw new HttpError(409, `Antes de excluir a conta: ${blocked.join('; ')}.`);
  const old = storedAvatarId(avatarUrl);
  if (old) deleteImage(old).catch((e) => console.error('[conta] foto não apagada:', e.message));
  res.json({ ok: true });
});

// Identificador da foto antiga, só se for uma foto de perfil nossa (a do login com Google não é apagada).
function storedAvatarId(url) {
  const disk = url?.match(/^\/uploads\/(media\/avatar\/[0-9a-f]+)\.webp$/);
  if (disk) return disk[1];
  const m = url?.match(/\/image\/upload\/(?:v\d+\/)?(.+)\.\w+$/);
  return m && m[1].startsWith(`${config.CLOUDINARY_FOLDER}/avatar/`) ? m[1] : null;
}
