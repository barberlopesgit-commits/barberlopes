// Uso: npm run media:to-disk
// Copia para o disco do servidor as imagens que ainda estão em outro lugar (Cloudinary): as da galeria, cardápio,
// loja e eventos e as fotos de perfil. Pode rodar mais de uma vez: o que já está no disco é pulado.
// As imagens originais não são apagadas no Cloudinary.
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { moveImagesToDisk } from '../src/services/media.js';

// No Shell do servidor o comando entra como root: grava como node, o mesmo usuário da API.
if (process.getuid?.() === 0) { process.setgid('node'); process.setuid('node'); }
config.MEDIA_PROVIDER = 'disk';
const r = await moveImagesToDisk();
console.log(`Imagens movidas: ${r.moved}. Fotos de perfil movidas: ${r.avatars}. Falhas: ${r.failed}.`);
await prisma.$disconnect();
process.exit(r.failed ? 1 : 0);
