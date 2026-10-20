// Gera as senhas/segredos e cria os arquivos .env. Rode uma vez: node setup.mjs
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env') || existsSync('backend/.env')) {
  console.log('Os arquivos .env já existem. Nada foi alterado (apague-os se quiser gerar de novo).');
  process.exit(0);
}
writeFileSync('.env', `DB_PASSWORD=${randomBytes(18).toString('hex')}\n`);
const env = readFileSync('backend/.env.example', 'utf8')
  .replace('__JWT__', randomBytes(48).toString('hex'))
  .replace('__ENC__', randomBytes(32).toString('base64'));
writeFileSync('backend/.env', env);
console.log('Pronto: .env e backend/.env criados com segredos aleatórios.');
