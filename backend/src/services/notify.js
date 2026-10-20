import { prisma } from '../db.js';
import { sendWhatsApp } from './whatsapp.js';

// Envia e registra. Nunca derruba o fluxo principal: falha de WhatsApp não cancela agendamento.
export async function notify({ barberId = null, userId = null, phone, message }) {
  let status = 'SENT', error = null;
  if (!phone) { status = 'SKIPPED'; error = 'sem telefone cadastrado'; }
  else {
    try { await sendWhatsApp(phone, message); }
    catch (e) { status = 'FAILED'; error = String(e.message).slice(0, 200); console.error('[notify]', error); }
  }
  await prisma.notification.create({ data: { barberId, userId, toPhone: phone || '', message, status, error } });
}
