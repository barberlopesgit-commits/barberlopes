import { config } from '../config.js';
import { longDate } from '../lib/time.js';
import { notify } from './notify.js';
import { serviceNames } from '../lib/serialize.js';
import * as google from './google.js';

const first = (n) => n.split(' ')[0];
const label = (a) => `${serviceNames(a)} - ${longDate(a.date)} às ${a.time}`;
const log = (rs) => rs.forEach((r) => r.status === 'rejected' && console.error('[events]', r.reason?.message));

// Roda em segundo plano depois da resposta ao cliente (a, com user/barber/service incluídos).
export function afterCreate(a) {
  Promise.allSettled([
    notify({ barberId: a.barberId, phone: a.barber.whatsapp, message: `Novo agendamento: ${a.user.name} - ${label(a)}.` }),
    notify({ userId: a.userId, phone: a.user.phone, message: `Olá, ${first(a.user.name)}! Horário confirmado na ${config.SHOP_NAME}: ${label(a)} com ${a.barber.name}.${config.SHOP_ADDRESS ? ` ${config.SHOP_ADDRESS}` : ''}` }),
    google.syncCreate(a),
  ]).then(log);
}

export function afterCancel(a, by) {
  Promise.allSettled([
    by === 'client'
      ? notify({ barberId: a.barberId, phone: a.barber.whatsapp, message: `Agendamento cancelado: ${a.user.name} - ${label(a)}.` })
      : notify({ userId: a.userId, phone: a.user.phone, message: `Olá, ${first(a.user.name)}. Seu horário (${label(a)}) foi cancelado pela barbearia. Agende outro quando quiser.` }),
    google.syncDelete(a),
  ]).then(log);
}
