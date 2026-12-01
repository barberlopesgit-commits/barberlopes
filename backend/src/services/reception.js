import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { sendEmail } from './email.js';
import { sendWhatsApp } from './whatsapp.js';
import { waMessage } from './waTemplates.js';

// Recepção: o cliente é cadastrado no balcão e confirma o contato informando o código que chegou no WhatsApp e no e-mail dele.
export const CODE_TTL_MIN = 15;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SEC = 60;

// HMAC com chave do servidor e amarrado ao cliente (mesmo cuidado do código de senha, com outra chave).
const key = createHmac('sha256', config.JWT_SECRET).update('reception-contact-code').digest();
const hashCode = (userId, code) => createHmac('sha256', key).update(`${userId}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const INVALID = 'Código inválido ou expirado. Confira com o cliente ou envie um novo código.';

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function codeEmail(name, code) {
  const shop = escapeHtml(config.SHOP_NAME), first = escapeHtml(name.split(' ')[0]);
  return {
    subject: `${config.SHOP_NAME}: código de confirmação do cadastro`,
    text: `Olá, ${name.split(' ')[0]}!\n\nSeu código de confirmação é: ${code}\n\nInforme este código à recepção para validar seu cadastro. Ele vale por ${CODE_TTL_MIN} minutos.\nNão compartilhe com mais ninguém.\n\n${config.SHOP_NAME}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#18181b">
  <h2 style="margin:0 0 16px">${shop}</h2>
  <p>Olá, ${first}!</p>
  <p>Informe este código à recepção para validar seu cadastro:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:8px;background:#f4f4f5;padding:16px;text-align:center;border-radius:8px">${code}</p>
  <p>Ele vale por <strong>${CODE_TTL_MIN} minutos</strong>.</p>
  <p style="color:#71717a;font-size:13px">Não compartilhe este código com mais ninguém.</p>
</div>`,
  };
}

// Só contas de cliente ativas: a recepção nunca mexe em barbeiro, administrador ou conta excluída.
export async function findClient(id, db = prisma) {
  const u = await db.user.findUnique({ where: { id } });
  if (!u || u.role !== 'CLIENT' || u.deletedAt) throw new HttpError(404, 'Cliente não encontrado.');
  return u;
}

// Envia o mesmo código para o WhatsApp e o e-mail. O código não vai para o histórico de avisos (fica só o hash no banco).
export async function sendContactCode(userId) {
  const user = await findClient(userId);
  if (user.contactCodeSentAt && Date.now() - user.contactCodeSentAt.getTime() < RESEND_COOLDOWN_SEC * 1000) {
    throw new HttpError(429, `Aguarde ${RESEND_COOLDOWN_SEC} segundos para enviar outro código.`);
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.user.update({ where: { id: user.id }, data: { contactCodeHash: hashCode(user.id, code), contactCodeSentAt: new Date(), contactCodeAttempts: 0 } });
  const wa = waMessage('codigo_confirmacao', config.SHOP_NAME, code);
  const [whatsapp, email] = await Promise.allSettled([
    user.phone ? sendWhatsApp(user.phone, wa.message, wa.template) : Promise.reject(new Error('sem WhatsApp')),
    sendEmail({ to: user.email, ...codeEmail(user.name, code), idempotencyKey: `contact-code-${user.id}-${Date.now()}` }),
  ]);
  for (const [name, r] of [['whatsapp', whatsapp], ['email', email]]) {
    if (r.status === 'rejected' && r.reason?.message !== 'sem WhatsApp') console.error(`[reception] código por ${name}:`, r.reason?.message);
  }
  const sent = { whatsapp: whatsapp.status === 'fulfilled', email: email.status === 'fulfilled' };
  if (!sent.whatsapp && !sent.email) throw new HttpError(502, 'Não foi possível enviar o código agora. Confira o WhatsApp e o e-mail do cliente e tente de novo.');
  return { ...sent, expiresInMinutes: CODE_TTL_MIN, resendAfterSeconds: RESEND_COOLDOWN_SEC };
}

export async function verifyContactCode(userId, code) {
  const user = await findClient(userId);
  const valid = user.contactCodeHash && user.contactCodeSentAt > new Date(Date.now() - CODE_TTL_MIN * 60 * 1000) && user.contactCodeAttempts < MAX_ATTEMPTS;
  if (!valid) throw new HttpError(400, INVALID);
  if (!sameHash(hashCode(user.id, code), user.contactCodeHash)) {
    await prisma.user.updateMany({ where: { id: user.id, contactCodeAttempts: { lt: MAX_ATTEMPTS } }, data: { contactCodeAttempts: { increment: 1 } } });
    throw new HttpError(400, INVALID);
  }
  // Condicional: duas confirmações juntas com o código certo só gravam uma vez.
  await prisma.user.updateMany({ where: { id: user.id, contactCodeHash: user.contactCodeHash }, data: { contactVerifiedAt: new Date(), contactCodeHash: null, contactCodeAttempts: 0 } });
  return prisma.user.findUnique({ where: { id: user.id } });
}
