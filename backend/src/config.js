import 'dotenv/config';
import { z } from 'zod';

const opt = z.string().optional().transform((v) => v || undefined);
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3333),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET precisa ter 32+ caracteres (rode: node setup.mjs)'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY deve ter 32 bytes em base64 (rode: node setup.mjs)'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  API_PUBLIC_URL: z.string().url().default('http://localhost:3333'),
  TRUST_PROXY: z.coerce.number().default(0),
  SHOP_NAME: z.string().default('Barbearia Lopes'),
  SHOP_ADDRESS: z.string().default(''),
  SHOP_WHATSAPP: z.string().regex(/^\d{12,13}$/, 'SHOP_WHATSAPP: só dígitos com DDI, ex.: 5511999999999').optional().or(z.literal('').transform(() => undefined)),
  OPEN_HOUR: z.coerce.number().int().min(0).max(23).default(9),
  CLOSE_HOUR: z.coerce.number().int().min(1).max(24).default(20),
  BOOKING_WINDOW_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  // Precisão dos inícios no relógio (09:00, 09:10...). Não limita a disponibilidade: o fim de cada atendimento,
  // bloqueio ou almoço também vira início possível (ex.: 11:10), assim como o último encaixe antes do próximo compromisso.
  SLOT_STEP_MINUTES: z.coerce.number().int().refine((v) => [5, 10, 15, 20, 30, 60].includes(v), 'SLOT_STEP_MINUTES deve ser 5, 10, 15, 20, 30 ou 60').default(10),
  // Margem de preparação entre dois atendimentos do mesmo barbeiro (0 = um começa no minuto em que o outro termina).
  BOOKING_BUFFER_MINUTES: z.coerce.number().int().min(0).max(60).default(0),
  TZ_SHOP: z.string().default('America/Sao_Paulo'),
  GOOGLE_CLIENT_ID: opt, GOOGLE_CLIENT_SECRET: opt,
  WHATSAPP_PROVIDER: z.enum(['console', 'zapi', 'omni', 'cloud']).default('console'),
  OMNI_SECRET_KEY: opt, OMNI_CHANNEL_ID: opt, // Z-API Omni (painel novo da Z-API, canal WhatsApp Web)
  ZAPI_INSTANCE_ID: opt, ZAPI_TOKEN: opt, ZAPI_CLIENT_TOKEN: opt,
  WA_CLOUD_TOKEN: opt, WA_CLOUD_PHONE_ID: opt,
  // Versão da Graph API (cada uma vale ~2 anos; a v25.0 vale até 07/2028) e idioma dos modelos aprovados.
  WA_CLOUD_API_VERSION: z.preprocess((v) => v || undefined, z.string().regex(/^v\d+\.\d+$/, 'WA_CLOUD_API_VERSION: use o formato v25.0').default('v25.0')),
  WA_TEMPLATE_LANG: z.preprocess((v) => v || undefined, z.string().default('pt_BR')),
  // E-mail (recuperação de senha). console: não envia nada (só registra que haveria um e-mail, sem o conteúdo).
  // memory: só para os testes automatizados.
  EMAIL_PROVIDER: z.enum(['console', 'resend', 'memory']).default('console'),
  RESEND_API_KEY: opt,
  EMAIL_FROM: opt, // ex.: "Barbearia Lopes <nao-responda@seudominio.com.br>" (domínio verificado no Resend)
  // Imagens (galeria, cardápio, loja, eventos, perfil). disk: no disco do servidor, em MEDIA_DIR (em produção, disco
  // persistente do Render). cloudinary: para servidor sem disco persistente, como o plano grátis do Render.
  // memory: só para os testes automatizados.
  MEDIA_PROVIDER: z.enum(['disk', 'cloudinary', 'memory']).default('disk'),
  MEDIA_DIR: z.string().default('uploads'),
  CLOUDINARY_CLOUD_NAME: opt, CLOUDINARY_API_KEY: opt, CLOUDINARY_API_SECRET: opt,
  CLOUDINARY_FOLDER: z.string().regex(/^[\w-]+$/, 'CLOUDINARY_FOLDER: só letras, números, - e _').default('barbearia'),
  // Pagamentos (loja e, depois, plano VIP). sandbox: testes gratuitos; production: dinheiro real.
  // memory: provedor falso, só para os testes automatizados.
  PAYMENT_PROVIDER: z.enum(['asaas', 'memory']).default('asaas'),
  ASAAS_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  ASAAS_API_KEY: opt,
  ASAAS_WEBHOOK_TOKEN: z.string().min(32, 'ASAAS_WEBHOOK_TOKEN precisa ter 32+ caracteres').optional().or(z.literal('').transform(() => undefined)),
  STORE_RESERVATION_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30), // prazo para pagar antes de devolver o estoque
  REMINDERS_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // O cliente cancela pelo site até X minutos antes do horário (padrão 2 h). Depois disso, só falando com a barbearia.
  CLIENT_CANCEL_MIN_MINUTES: z.coerce.number().int().min(0).max(7 * 24 * 60).default(120),
});

const parsed = schema
  .refine((c) => c.EMAIL_PROVIDER !== 'memory' || c.NODE_ENV === 'test', { path: ['EMAIL_PROVIDER'], message: 'memory só pode ser usado nos testes' })
  .refine((c) => c.PAYMENT_PROVIDER !== 'memory' || c.NODE_ENV === 'test', { path: ['PAYMENT_PROVIDER'], message: 'memory só pode ser usado nos testes' })
  .refine((c) => c.MEDIA_PROVIDER !== 'memory' || c.NODE_ENV === 'test', { path: ['MEDIA_PROVIDER'], message: 'memory só pode ser usado nos testes' })
  .refine((c) => c.EMAIL_PROVIDER !== 'resend' || (c.RESEND_API_KEY && c.EMAIL_FROM), { path: ['EMAIL_PROVIDER'], message: 'resend exige RESEND_API_KEY e EMAIL_FROM' })
  // Chave de um ambiente com o outro ligado (ex.: production com chave de sandbox) não sobe: evita cobrança no lugar errado.
  .refine((c) => !c.ASAAS_API_KEY || !/^\$aact_(prod|hmlg)_/.test(c.ASAAS_API_KEY) || c.ASAAS_API_KEY.startsWith(c.ASAAS_ENV === 'production' ? '$aact_prod_' : '$aact_hmlg_'),
    { path: ['ASAAS_API_KEY'], message: 'a chave não é do ambiente em ASAAS_ENV (produção começa com $aact_prod_, sandbox com $aact_hmlg_)' })
  .safeParse(process.env);
if (!parsed.success) {
  console.error('Configuração inválida:');
  for (const i of parsed.error.issues) console.error(` - ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}
export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
