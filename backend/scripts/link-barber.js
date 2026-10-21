// Uso: npm run barber:link -- email@exemplo.com rafael 11999998888
// Transforma uma conta já cadastrada em barbeiro e define o WhatsApp que recebe os avisos.
import { PrismaClient } from '@prisma/client';
import { normalizePhone } from '../src/lib/phone.js';

const prisma = new PrismaClient();
const [email, barberId, phoneArg] = process.argv.slice(2);
if (!email || !barberId) { console.error('Uso: npm run barber:link -- <email> <barberId> [whatsapp]'); process.exit(1); }

const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
const barber = await prisma.barber.findUnique({ where: { id: barberId } });
if (!user) { console.error('Usuário não encontrado. Peça para ele criar a conta no site primeiro.'); process.exit(1); }
if (user.role === 'ADMIN') { console.error('Esta conta é de administrador. Use outra conta para o barbeiro.'); process.exit(1); }
if (!barber) { console.error(`Barbeiro "${barberId}" não existe. Opções: rafael, bruno, diego`); process.exit(1); }

const whatsapp = phoneArg ? normalizePhone(phoneArg) : undefined;
if (phoneArg && !whatsapp) { console.error('WhatsApp inválido.'); process.exit(1); }

await prisma.$transaction([
  prisma.barber.updateMany({ where: { userId: user.id }, data: { userId: null } }),
  prisma.barber.update({ where: { id: barberId }, data: { userId: user.id, ...(whatsapp && { whatsapp }) } }),
  prisma.user.update({ where: { id: user.id }, data: { role: 'BARBER' } }),
]);
console.log(`${user.email} agora é o barbeiro "${barber.name}"${whatsapp ? ` (avisos em ${whatsapp})` : ''}.`);
await prisma.$disconnect();
