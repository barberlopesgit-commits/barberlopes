import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode }) => {
  // Na Netlify (NETLIFY=true), sem VITE_API_URL o site sairia apontando para localhost: melhor falhar o build.
  if (command === 'build' && process.env.NETLIFY === 'true') {
    const api = loadEnv(mode, process.cwd(), '').VITE_API_URL;
    if (!api || !/^https:\/\//.test(api)) throw new Error('Defina VITE_API_URL na Netlify com o endereço https da API, ex.: https://api.seudominio.com.br/api');
  }
  return { plugins: [react()], server: { port: 5173 } };
});
