import { publicUrl } from '../services/storage.js';
import { nationalPhone } from './phone.js';
import { fromMin } from './time.js';

// Barbeiro no site (agendamento): a foto é a do perfil da conta ligada a ele (enviada no Perfil ou a do Google).
export const publicBarber = (b) => ({ id: b.id, name: b.name, role: b.specialty, kids: b.kids, photo: publicUrl(b.user?.avatarUrl) || null });

export const serializeUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), avatar: publicUrl(u.avatarUrl) || '',
  role: u.role.toLowerCase(), barberId: u.barber?.id,
  returnMessages: u.returnMessages, hasPassword: !!u.passwordHash,
  // desconto de retorno ainda válido (o site mostra o preço com desconto)
  returnDiscount: u.returnDiscountPct && u.returnDiscountUntil > new Date() ? { percent: u.returnDiscountPct, until: u.returnDiscountUntil } : null,
});

// "Corte de cabelo + Barba": usado em mensagens, Google Agenda e listas.
// Serviço infantil com várias crianças aparece como "2x Corte infantil".
export const lineName = (s) => (s.qty > 1 ? `${s.qty}x ${s.name}` : s.name);
export const serviceNames = (a) => a.services.map(lineName).join(' + ');

// Campos escolhidos a dedo: nunca vazar token do Google, hash de senha etc.
export const serializeAppointment = (a) => ({
  id: a.id, barberId: a.barberId, barberName: a.barber.name,
  services: a.services.map((s) => ({ id: s.serviceId, name: s.name, qty: s.qty, price: s.priceCents / 100, duration: s.duration, extra: s.extra })), // extra: entrou na comanda
  serviceId: a.services[0]?.serviceId, serviceName: serviceNames(a), // compatibilidade: telas que mostram um nome só
  date: a.date, time: a.time, endTime: fromMin(a.endMin), price: a.priceCents / 100, duration: a.duration, status: a.status.toLowerCase(),
  discountPct: a.discountPct ?? null,
  clientName: a.user?.name, clientPhone: nationalPhone(a.user?.phone), googleSynced: !!a.googleEventId,
  bookedBy: a.createdBy?.name ?? null, // marcado pela recepção (vazio = o próprio cliente, pelo site)
  coupon: a.couponCode ? { code: a.couponCode, discount: (a.couponDiscountCents ?? 0) / 100 } : null,
  // Itens vendidos na comanda (lançados à parte, na Loja)
  sale: a.sale ? { number: a.sale.number, total: a.sale.totalCents / 100, items: a.sale.items.map((i) => ({ description: i.description, qty: i.qty, total: i.totalCents / 100 })) } : null,
});
export const appointmentInclude = { user: { select: { name: true, phone: true } }, createdBy: { select: { name: true } }, barber: true, services: { orderBy: { sortOrder: 'asc' } }, sale: { include: { items: { orderBy: { sortOrder: 'asc' } } } } };

export const serializeBlock = (b) => ({ id: b.id, date: b.date, start: fromMin(b.startMin), end: fromMin(b.endMin), reason: b.reason });
