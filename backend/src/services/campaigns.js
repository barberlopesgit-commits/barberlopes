import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { addDays, nowLocal } from '../lib/time.js';
import { notify } from './notify.js';
import { TEMPLATES, waMessage } from './waTemplates.js';
import { getNumberSetting, setSetting } from './settings.js';
import { canReceive, SEGMENTS, segmentMembers } from './crm.js';
import { endOfDay, grantDiscount } from './discount.js';

// Campanhas pelo WhatsApp: a lista de quem recebe é tirada do público na criação, e o envio sai aos poucos
// (das 9h às 20h, poucas por minuto e com limite por dia) para não parecer disparo em massa.
export const DAILY_LIMIT = 'crm_daily_limit';
export const DEFAULT_DAILY_LIMIT = 50;
export const MAX_TEXT = 300;
export const RESULT_DAYS = 30; // janela para contar quem voltou depois da mensagem (ou a validade do desconto, se maior)
const PER_TICK = 5;
const SEND_FROM = 9 * 60, SEND_UNTIL = 20 * 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const dailyLimit = () => getNumberSetting(DAILY_LIMIT, DEFAULT_DAILY_LIMIT);
export const saveDailyLimit = (n) => setSetting(DAILY_LIMIT, n);
export const bookingLink = () => `${config.FRONTEND_URL}/agendar`;
export const campaignTemplate = () => TEMPLATES.campanha_cliente;

const brDay = (iso) => iso.split('-').reverse().slice(0, 2).join('/');
// Texto que entra na mensagem: o do dono e, se houver desconto, a frase com o percentual e a validade.
export function campaignText(c, today = nowLocal().date) {
  if (!c.discountPct) return c.message;
  return `${c.message} Você ganhou ${c.discountPct}% de desconto no próximo agendamento até ${brDay(addDays(today, c.discountDays))}, aplicado sozinho no site.`;
}

export async function createCampaign({ name, segment, days, message, discountPct, discountDays }, adminId) {
  if (!SEGMENTS[segment]) throw new HttpError(400, 'Público inválido.');
  const { members } = await segmentMembers(segment, days);
  const to = members.filter((m) => m.reachable);
  if (!to.length) throw new HttpError(400, 'Ninguém deste público pode receber agora (sem celular ou sem aceitar promoções).');
  return prisma.campaign.create({
    data: {
      name, segment, segmentDays: segment === 'inactive' ? days : null, message,
      discountPct: discountPct || null, discountDays: discountPct ? discountDays : null, createdById: adminId,
      recipients: { createMany: { data: to.map((m) => ({ userId: m.id })) } },
    },
  });
}

// Uma rodada de envio. Confere de novo, na hora de enviar, se a pessoa ainda pode receber.
export async function processCampaigns(now = nowLocal(), { gapMs = 3000 } = {}) {
  if (now.min < SEND_FROM || now.min >= SEND_UNTIL) return { sent: 0 };
  const sentToday = await prisma.campaignRecipient.count({ where: { sentOn: now.date, status: { in: ['SENT', 'FAILED'] } } });
  const room = Math.min(PER_TICK, (await dailyLimit()) - sentToday);
  let sent = 0;
  if (room > 0) {
    const batch = await prisma.campaignRecipient.findMany({
      where: { status: 'PENDING', campaign: { status: 'SENDING' } },
      include: { campaign: true }, orderBy: [{ campaign: { createdAt: 'asc' } }, { id: 'asc' }], take: room,
    });
    for (const r of batch) {
      const claimed = await prisma.campaignRecipient.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'SENDING' } });
      if (!claimed.count) continue;
      const user = await prisma.user.findUnique({ where: { id: r.userId } });
      if (!user || !canReceive(user)) {
        await prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: 'SKIPPED', error: 'não recebe mais promoções' } });
        continue;
      }
      if (sent && gapMs) await sleep(gapMs);
      const c = r.campaign;
      if (c.discountPct) await grantDiscount(prisma, user.id, { pct: c.discountPct, until: endOfDay(addDays(now.date, c.discountDays)), campaignId: c.id });
      const result = await notify({ userId: user.id, phone: user.phone, ...waMessage('campanha_cliente', user.name.split(' ')[0], campaignText(c, now.date), bookingLink()) });
      await prisma.campaignRecipient.update({
        where: { id: r.id },
        data: { status: result.status === 'SENT' ? 'SENT' : 'FAILED', error: result.error, sentAt: new Date(), sentOn: now.date },
      });
      sent++;
    }
  }
  // Terminou quem não tem mais ninguém na fila.
  const open = await prisma.campaign.findMany({ where: { status: 'SENDING' }, select: { id: true, _count: { select: { recipients: { where: { status: { in: ['PENDING', 'SENDING'] } } } } } } });
  const done = open.filter((c) => !c._count.recipients).map((c) => c.id);
  if (done.length) await prisma.campaign.updateMany({ where: { id: { in: done } }, data: { status: 'DONE', finishedAt: new Date() } });
  return { sent };
}

export async function setCampaignStatus(id, action) {
  const from = { pause: 'SENDING', resume: 'PAUSED', cancel: undefined }[action];
  const to = { pause: 'PAUSED', resume: 'SENDING', cancel: 'CANCELLED' }[action];
  const r = await prisma.campaign.updateMany({ where: { id, status: from ?? { in: ['SENDING', 'PAUSED'] } }, data: { status: to, ...(action === 'cancel' && { finishedAt: new Date() }) } });
  if (!r.count) throw new HttpError(409, 'Não é possível fazer isso com esta campanha agora.');
  if (action === 'cancel') await prisma.campaignRecipient.updateMany({ where: { campaignId: id, status: 'PENDING' }, data: { status: 'SKIPPED', error: 'campanha cancelada' } });
}

// Lista com o resultado de cada campanha: envios, quem voltou a agendar depois da mensagem, faturamento e uso do desconto.
export async function listCampaigns() {
  const campaigns = await prisma.campaign.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
  return Promise.all(campaigns.map(async (c) => {
    const [byStatus, sentRows, discountUsed] = await Promise.all([
      prisma.campaignRecipient.groupBy({ by: ['status'], where: { campaignId: c.id }, _count: true }),
      prisma.campaignRecipient.findMany({ where: { campaignId: c.id, status: 'SENT' }, select: { userId: true, sentAt: true } }),
      prisma.appointment.count({ where: { discountCampaignId: c.id, status: { not: 'CANCELLED' } } }),
    ]);
    const count = (s) => byStatus.find((x) => x.status === s)?._count ?? 0;
    const windowMs = Math.max(RESULT_DAYS, c.discountDays ?? 0) * 86400000;
    const first = sentRows.reduce((m, r) => (r.sentAt < m ? r.sentAt : m), new Date());
    const appts = sentRows.length ? await prisma.appointment.findMany({
      where: { userId: { in: sentRows.map((r) => r.userId) }, createdAt: { gte: first }, status: { not: 'CANCELLED' } },
      select: { userId: true, createdAt: true, status: true, priceCents: true },
    }) : [];
    const sentAtOf = new Map(sentRows.map((r) => [r.userId, r.sentAt]));
    const after = appts.filter((a) => a.createdAt >= sentAtOf.get(a.userId) && a.createdAt - sentAtOf.get(a.userId) <= windowMs);
    return {
      id: c.id, name: c.name, segment: c.segment, segmentLabel: SEGMENTS[c.segment]?.label ?? c.segment, segmentDays: c.segmentDays,
      message: c.message, discountPct: c.discountPct, discountDays: c.discountDays, status: c.status.toLowerCase(),
      createdAt: c.createdAt, finishedAt: c.finishedAt,
      total: byStatus.reduce((t, x) => t + x._count, 0), pending: count('PENDING') + count('SENDING'), sent: count('SENT'), failed: count('FAILED'), skipped: count('SKIPPED'),
      returned: new Set(after.map((a) => a.userId)).size,
      revenue: after.filter((a) => a.status === 'COMPLETED').reduce((t, a) => t + a.priceCents, 0) / 100,
      discountUsed, resultDays: windowMs / 86400000,
    };
  }));
}

export function startCampaignJobs() {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await processCampaigns(); } catch (e) { console.error('[campanhas]', e.message); } finally { running = false; }
  }, 60 * 1000).unref();
}
