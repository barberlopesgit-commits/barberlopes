import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['tests/global-setup.js'],
    setupFiles: ['tests/setup.js'],
    fileParallelism: false, // todos os arquivos usam o mesmo banco de testes
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
