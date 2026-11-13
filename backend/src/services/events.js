import { config } from '../config.js';
import { longDate } from '../lib/time.js';
import { notify } from './notify.js';
import { waMessage } from './waTemplates.js';
import { serviceNames } from '../lib/serialize.js';
import * as google from './google.js';
import { prisma } from '../db.js';
import { grantDiscount } from './discount.js';

const first = (n) => n.split(' ')[0];
const label = (a) => `${serviceNames(a)} - ${longDate(a.date)} às ${a.time}`;
const log = (rs) => rs.forEach((r) => r.status === 'rejected' && console.error('[events]', r.reason?.message));

// Roda em segundo plano depois da resposta ao cliente (a, com user/barber/service incluídos).
export function afterCreate(a) {
  Promise.allSettled([
    notify({ barberId: a.barberId, phone: a.barber.whatsapp, ...waMessage('barbeiro_novo_agendamento', a.user.name, label(a)) }),
    notify({ userId: a.userId, phone: a.user.phone, ...waMessage('agendamento_confirmado', first(a.user.name), config.SHOP_NAME, label(a), a.barber.name) }),
    google.syncCreate(a),
  ]).then(log);
}

// Reserva que usou um desconto e foi cancelada dentro da validade: o cliente recebe o desconto de volta
// (fica o melhor, se já tiver outro ativo).
async function restoreDiscount(a) {
  if (!a.discountPct || !(a.discountUntil > new Date())) return;
  await grantDiscount(prisma, a.userId, { pct: a.discountPct, until: a.discountUntil, campaignId: a.discountCampaignId });
}

export function afterCancel(a, by) {
  Promise.allSettled([
    restoreDiscount(a),
    by === 'client'
      ? notify({ barberId: a.barberId, phone: a.barber.whatsapp, ...waMessage('barbeiro_agendamento_cancelado', a.user.name, label(a)) })
      : notify({ userId: a.userId, phone: a.user.phone, ...waMessage('agendamento_cancelado', first(a.user.name), label(a)) }),
    google.syncDelete(a),
  ]).then(log);
}
