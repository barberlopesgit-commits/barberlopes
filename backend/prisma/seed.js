import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

const services = [
  { id: 'cabelo', name: 'Corte de cabelo', description: 'Corte clássico ou moderno, com lavagem e finalização.', priceCents: 5000, duration: 45, sortOrder: 1 },
  { id: 'barba', name: 'Barba', description: 'Modelagem com toalha quente, navalha e hidratação.', priceCents: 4000, duration: 30, sortOrder: 2 },
  { id: 'combo', name: 'Cabelo e barba', description: 'O pacote completo com desconto.', priceCents: 8000, duration: 75, sortOrder: 3 },
  { id: 'acabamento', name: 'Acabamento', description: 'Pezinho, contorno e alinhamento rápido.', priceCents: 2500, duration: 20, sortOrder: 4 },
  { id: 'sobrancelha', name: 'Sobrancelha', description: 'Design na navalha ou pinça.', priceCents: 2000, duration: 15, sortOrder: 5 },
];
const barbers = [
  { id: 'rafael', name: 'Rafael', specialty: 'Degradês e cortes clássicos' },
  { id: 'bruno', name: 'Bruno', specialty: 'Barba e navalha' },
  { id: 'diego', name: 'Diego', specialty: 'Cortes modernos' },
];

// Idempotente: não sobrescreve o que você já editou (preços, whatsapp, vínculo com usuário).
for (const s of services) await prisma.service.upsert({ where: { id: s.id }, update: {}, create: s });
for (const b of barbers) await prisma.barber.upsert({ where: { id: b.id }, update: {}, create: b });

// Horário inicial (seg a sáb, OPEN_HOUR às CLOSE_HOUR; domingo fechado). Só cria o que falta: depois o admin edita pelo painel.
const openMin = Number(process.env.OPEN_HOUR || 9) * 60, closeMin = Number(process.env.CLOSE_HOUR || 20) * 60;
await prisma.businessHours.createMany({
  data: Array.from({ length: 7 }, (_, weekday) => ({ weekday, open: weekday !== 0, openMin, closeMin })),
  skipDuplicates: true,
});
console.log('Seed ok');
await prisma.$disconnect();
