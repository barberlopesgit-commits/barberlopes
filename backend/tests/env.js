import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

// Banco exclusivo de testes (é apagado e recriado a cada execução). Nunca aponta para o banco principal.
export function testDatabaseUrl() {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const rootEnv = new URL('../../.env', import.meta.url);
    const pwd = existsSync(rootEnv) && readFileSync(rootEnv, 'utf8').match(/^DB_PASSWORD=(.+)$/m)?.[1].trim();
    if (!pwd) throw new Error('Defina TEST_DATABASE_URL ou rode `node setup.mjs` na raiz.');
    url = `postgresql://barbearia:${pwd}@localhost:5432/barbearia_test?schema=public`;
  }
  if (!/\/[\w-]+_test(\?|$)/.test(url)) throw new Error('TEST_DATABASE_URL precisa apontar para um banco cujo nome termina em _test.');
  return url;
}

export function applyTestEnv() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    JWT_SECRET: 'test-secret-'.padEnd(64, 'x'),
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    FRONTEND_URL: 'http://localhost:5173',
    API_PUBLIC_URL: 'http://localhost:3333',
    SHOP_NAME: 'Barbearia Teste', SHOP_ADDRESS: 'Rua Teste, 1', SHOP_WHATSAPP: '5511999999999',
    OPEN_HOUR: '9', CLOSE_HOUR: '20', BOOKING_WINDOW_DAYS: '30', SLOT_STEP_MINUTES: '10', BOOKING_BUFFER_MINUTES: '0', TZ_SHOP: 'America/Sao_Paulo',
    WHATSAPP_PROVIDER: 'console', REMINDERS_ENABLED: 'false', EMAIL_PROVIDER: 'memory', RESEND_API_KEY: '', EMAIL_FROM: '',
    MEDIA_PROVIDER: 'memory', MEDIA_DIR: path.join(tmpdir(), `barbearia-teste-${process.pid}`), PAYMENT_PROVIDER: 'memory', ASAAS_API_KEY: '', ASAAS_ENV: 'sandbox',
    ASAAS_WEBHOOK_TOKEN: 'webhook-token-de-teste-'.padEnd(48, 'w'), STORE_RESERVATION_MINUTES: '30', CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '',
    // Vazios de propósito: impedem que as chaves reais do backend/.env sejam usadas nos testes.
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '',
    FACEBOOK_CLIENT_ID: '', FACEBOOK_CLIENT_SECRET: '',
  });
}
