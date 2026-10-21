import { nationalPhone } from './phone.js';
import { fromMin } from './time.js';

export const serializeUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), avatar: u.avatarUrl || '',
  role: u.role.toLowerCase(), barberId: u.barber?.id,
});

// "Corte de cabelo + Barba": usado em mensagens, Google Agenda e listas.
export const serviceNames = (a) => a.services.map((s) => s.name).join(' + ');

// Campos escolhidos a dedo: nunca vazar token do Google, hash de senha etc.
export const serializeAppointment = (a) => ({
  id: a.id, barberId: a.barberId, barberName: a.barber.name,
  services: a.services.map((s) => ({ id: s.serviceId, name: s.name, price: s.priceCents / 100, duration: s.duration })),
  serviceId: a.services[0]?.serviceId, serviceName: serviceNames(a), // compatibilidade: telas que mostram um nome só
  date: a.date, time: a.time, endTime: fromMin(a.endMin), price: a.priceCents / 100, duration: a.duration, status: a.status.toLowerCase(),
  clientName: a.user?.name, clientPhone: nationalPhone(a.user?.phone), googleSynced: !!a.googleEventId,
});
export const appointmentInclude = { user: { select: { name: true, phone: true } }, barber: true, services: { orderBy: { sortOrder: 'asc' } } };

export const serializeBlock = (b) => ({ id: b.id, date: b.date, start: fromMin(b.startMin), end: fromMin(b.endMin), reason: b.reason });
