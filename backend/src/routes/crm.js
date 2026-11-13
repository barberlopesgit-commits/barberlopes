import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { DEFAULT_INACTIVE_DAYS, SEGMENTS, segmentCsv, segmentMembers, segmentSummary } from '../services/crm.js';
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
