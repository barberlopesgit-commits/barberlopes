import { execSync } from 'node:child_process';
import { applyTestEnv } from './env.js';

// Recria o banco de testes do zero aplicando as mesmas migrations da produção.
export default function setup() {
  applyTestEnv();
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', { stdio: 'pipe', env: process.env });
}
