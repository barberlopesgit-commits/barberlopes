import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { DEFAULT_INACTIVE_DAYS, SEGMENTS, segmentCsv, segmentMembers, segmentSummary } from '../services/crm.js';
import { bookingLink, campaignTemplate, createCampaign, dailyLimit, listCampaigns, MAX_TEXT, saveDailyLimit, setCampaignStatus } from '../services/campaigns.js';
import { nowLocal } from '../lib/time.js';

// CRM: públicos (quem são, quantos podem receber) e planilha para baixar.
export const crmRouter = Router();
crmRouter.use('/crm', requireAuth, requireAdmin);

const daysQuery = z.object({ days: z.coerce.number().int().min(7, 'Mínimo de 7 dias.').max(730, 'Máximo de 730 dias.').default(DEFAULT_INACTIVE_DAYS) });
const segmentParam = z.object({ id: z.enum(Object.keys(SEGMENTS)) });

crmRouter.get('/crm/segments', validate(daysQuery, 'query'), async (req, res) => res.json(await segmentSummary(req.valid.query.days)));
crmRouter.get('/crm/segments/:id', validate(segmentParam, 'params'), validate(daysQuery, 'query'), async (req, res) => {
  res.json(await segmentMembers(req.valid.params.id, req.valid.query.days));
});
crmRouter.get('/crm/segments/:id/export', validate(segmentParam, 'params'), validate(daysQuery, 'query'), async (req, res) => {
  const seg = await segmentMembers(req.valid.params.id, req.valid.query.days);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="publico-${seg.id}-${nowLocal().date}.csv"`);
  res.send(segmentCsv(seg));
});

/* ---------- Campanhas ---------- */

const settingsView = async () => ({ dailyLimit: await dailyLimit(), maxText: MAX_TEXT, template: campaignTemplate(), link: bookingLink() });
crmRouter.get('/crm/settings', async (req, res) => res.json(await settingsView()));
crmRouter.put('/crm/settings', validate(z.object({ dailyLimit: z.number().int('Use um número inteiro.').min(1, 'Mínimo de 1.').max(500, 'No máximo 500 por dia.') })), async (req, res) => {
  await saveDailyLimit(req.valid.body.dailyLimit);
  res.json(await settingsView());
});

const campaignSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome à campanha.').max(80),
  segment: z.enum(Object.keys(SEGMENTS)),
  days: z.number().int().min(7).max(730).default(DEFAULT_INACTIVE_DAYS),
  message: z.string().trim().min(5, 'Escreva a mensagem.').max(MAX_TEXT, `No máximo ${MAX_TEXT} caracteres.`),
  discountPct: z.number().int().min(0).max(50, 'No máximo 50%.').default(0),
  discountDays: z.number().int().min(1).max(30, 'O desconto vale no máximo 30 dias.').default(7),
});
crmRouter.get('/crm/campaigns', async (req, res) => res.json(await listCampaigns()));
crmRouter.post('/crm/campaigns', validate(campaignSchema), async (req, res) => res.status(201).json(await createCampaign(req.valid.body, req.user.id)));
crmRouter.post('/crm/campaigns/:id/:action', validate(z.object({ id: z.string().max(40), action: z.enum(['pause', 'resume', 'cancel']) }), 'params'), async (req, res) => {
  await setCampaignStatus(req.valid.params.id, req.valid.params.action);
  res.status(204).end();
});
