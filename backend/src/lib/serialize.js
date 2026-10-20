import { nationalPhone } from './phone.js';

export const serializeUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: nationalPhone(u.phone), avatar: u.avatarUrl || '',
  role: u.role.toLowerCase(), barberId: u.barber?.id,
});

// Campos escolhidos a dedo: nunca vazar token do Google, hash de senha etc.
export const serializeAppointment = (a) => ({
  id: a.id, serviceId: a.serviceId, serviceName: a.service.name, barberId: a.barberId, barberName: a.barber.name,
  date: a.date, time: a.time, price: a.priceCents / 100, duration: a.duration, status: a.status.toLowerCase(),
  clientName: a.user?.name, clientPhone: nationalPhone(a.user?.phone), googleSynced: !!a.googleEventId,
});
export const appointmentInclude = { user: { select: { name: true, phone: true } }, barber: true, service: true };
