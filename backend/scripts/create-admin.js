// Uso: npm run admin:create -- email@exemplo.com
// Transforma uma conta já cadastrada no site em administrador (perfil separado, sem agenda de barbeiro).
// Para remover: npm run admin:create -- email@exemplo.com --remove
// --bootstrap (usado pelo ADMIN_EMAIL na inicialização): só age se ainda não existir nenhum administrador.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const [email, flag] = process.argv.slice(2);
if (!email) { console.error('Uso: npm run admin:create -- <email> [--remove]'); process.exit(1); }

if (flag === '--bootstrap' && await prisma.user.count({ where: { role: 'ADMIN' } })) {
  console.log('ADMIN_EMAIL: já existe administrador; nada a fazer (os próximos são criados em Administração > Permissões).');
  process.exit(0);
}
const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { barber: true } });
if (!user) { console.error('Usuário não encontrado. Crie a conta pelo site primeiro.'); process.exit(1); }

if (flag === '--remove') {
  if (user.role !== 'ADMIN') { console.error(`${user.email} não é administrador.`); process.exit(1); }
  // tokenVersion++ derruba as sessões abertas com o acesso antigo.
  await prisma.user.update({ where: { id: user.id }, data: { role: 'CLIENT', tokenVersion: { increment: 1 } } });
  console.log(`${user.email} voltou a ser cliente.`);
} else {
  if (user.barber) { console.error(`${user.email} está vinculado ao barbeiro "${user.barber.name}". O administrador deve ser uma conta separada.`); process.exit(1); }
  await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
  console.log(`${user.email} agora é administrador. Saia e entre de novo no site.`);
}
await prisma.$disconnect();
