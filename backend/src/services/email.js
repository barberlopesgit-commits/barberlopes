import { config } from '../config.js';

// Provedores: console (não envia; registra só destinatário mascarado e assunto), resend (API HTTP), memory (testes).
// O corpo do e-mail nunca vai para o log: ele pode conter códigos de segurança.
const outbox = [];
export const testOutbox = () => outbox;

export const maskEmail = (e) => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => `${a}${'*'.repeat(Math.min(b.length, 6))}${c}`);

export async function sendEmail({ to, subject, html, text, idempotencyKey }) {
  if (config.EMAIL_PROVIDER === 'memory') { outbox.push({ to, subject, html, text }); return; }
  if (config.EMAIL_PROVIDER === 'resend') {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.RESEND_API_KEY}`, 'Content-Type': 'application/json',
        ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }), // evita e-mail duplicado em nova tentativa
      },
      body: JSON.stringify({ from: config.EMAIL_FROM, to: [to], subject, html, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) {
      const detail = await r.json().catch(() => ({}));
      throw new Error(`Resend respondeu ${r.status}${detail.message ? `: ${String(detail.message).slice(0, 160)}` : ''}`);
    }
    return;
  }
  console.log(`[email:console] "${subject}" para ${maskEmail(to)} não foi enviado (configure EMAIL_PROVIDER=resend). Conteúdo omitido.`);
}
