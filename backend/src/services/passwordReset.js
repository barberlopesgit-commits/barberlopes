import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { hashPassword } from '../lib/crypto.js';
import { signState, verifyState } from '../lib/jwt.js';
import { sendEmail } from './email.js';

export const CODE_TTL_MIN = 15;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SEC = 60;
export const MAX_CODES_PER_HOUR = 5;
const VERIFIED_TTL_MIN = 10; // depois de conferir o código, há 10 min para escolher a senha (mesmo prazo do token)

// HMAC com chave do servidor e amarrado ao usuário: o mesmo código não vale para outra conta,
// e um vazamento do banco não permite testar os 1.000.000 de códigos sem a chave.
const key = createHmac('sha256', config.JWT_SECRET).update('password-reset-code').digest();
const hashCode = (userId, code) => createHmac('sha256', key).update(`${userId}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Espera até 10 s por uma conexão livre do banco (o padrão de 2 s falha com o banco pequeno sob carga).
const TX = { maxWait: 10000 };
const INVALID = 'Código inválido ou expirado. Confira o e-mail ou peça um novo código.';

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function resetEmail(name, code) {
  const shop = escapeHtml(config.SHOP_NAME), first = escapeHtml(name.split(' ')[0]);
  return {
    subject: `${config.SHOP_NAME}: código para redefinir sua senha`,
    text: `Olá, ${name.split(' ')[0]}!\n\nSeu código para redefinir a senha é: ${code}\n\nEle vale por ${CODE_TTL_MIN} minutos e só pode ser usado uma vez.\nSe você não pediu, ignore este e-mail: sua senha continua a mesma.\n\n${config.SHOP_NAME}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#18181b">
  <h2 style="margin:0 0 16px">${shop}</h2>
  <p>Olá, ${first}!</p>
  <p>Use este código para redefinir sua senha:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:8px;background:#f4f4f5;padding:16px;text-align:center;border-radius:8px">${code}</p>
  <p>Ele vale por <strong>${CODE_TTL_MIN} minutos</strong> e só pode ser usado uma vez.</p>
  <p style="color:#71717a;font-size:13px">Se você não pediu, ignore este e-mail: sua senha continua a mesma. Nunca compartilhe este código.</p>
</div>`,
  };
}

// Passo 1. Sempre "dá certo" para quem chama (não revela se o e-mail existe); limites aplicados em silêncio.
export async function requestReset(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  const recent = await prisma.passwordReset.findMany({
    where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  if (recent.length >= MAX_CODES_PER_HOUR) return;
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_COOLDOWN_SEC * 1000) return;

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const reset = await prisma.$transaction(async (tx) => {
    await tx.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }); // só o último código vale
    return tx.passwordReset.create({ data: { userId: user.id, codeHash: hashCode(user.id, code), expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60 * 1000) } });
  }, TX);
  await sendEmail({ to: user.email, ...resetEmail(user.name, code), idempotencyKey: `pwd-reset-${reset.id}` });
}

// Passo 2. Confere o código e devolve um token curto que só serve para trocar a senha DESTE pedido.
export async function verifyCode(email, code) {
  const user = await prisma.user.findUnique({ where: { email } });
  const reset = user && await prisma.passwordReset.findFirst({
    where: { userId: user.id, usedAt: null, verifiedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: 'desc' },
  });
  if (!reset) throw new HttpError(400, INVALID);
  if (!sameHash(hashCode(user.id, code), reset.codeHash)) {
    await prisma.passwordReset.updateMany({ where: { id: reset.id, attempts: { lt: MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
    throw new HttpError(400, INVALID);
  }
  // Condicional: se duas requisições chegarem juntas com o código certo, só uma recebe o token.
  const claimed = await prisma.passwordReset.updateMany({ where: { id: reset.id, verifiedAt: null, usedAt: null }, data: { verifiedAt: new Date() } });
  if (!claimed.count) throw new HttpError(400, INVALID);
  return signState({ sub: user.id, rid: reset.id }, 'pwd-reset');
}

// Passo 3. Troca a senha (mesmo hash scrypt do cadastro), invalida o pedido e derruba as sessões antigas.
export async function resetPassword(resetToken, password) {
  let payload;
  try { payload = verifyState(resetToken, 'pwd-reset'); } catch { throw new HttpError(400, 'O prazo para escolher a nova senha acabou. Peça um novo código.'); }
  const passwordHash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    const used = await tx.passwordReset.updateMany({
      where: { id: payload.rid, userId: payload.sub, usedAt: null, verifiedAt: { gt: new Date(Date.now() - VERIFIED_TTL_MIN * 60 * 1000) } },
      data: { usedAt: new Date() },
    });
    if (!used.count) throw new HttpError(400, 'Este pedido de recuperação já foi usado ou expirou. Peça um novo código.');
    await tx.passwordReset.updateMany({ where: { userId: payload.sub, usedAt: null }, data: { usedAt: new Date() } });
    // Quem recebeu o código provou ser dono do e-mail.
    return tx.user.update({ where: { id: payload.sub }, data: { passwordHash, emailVerified: true, tokenVersion: { increment: 1 } }, include: { barber: true } });
  }, TX);
}
