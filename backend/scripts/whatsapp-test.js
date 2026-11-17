// Uso: npm run whatsapp:test -- 5511999998888                (envia o modelo hello_world, que já vem aprovado)
//      npm run whatsapp:test -- 5511999998888 lembrete_agendamento   (envia um modelo da barbearia com valores de exemplo)
// Confere o provedor do .env (zapi, omni ou cloud) sem precisar fazer um agendamento. Com console, testa a API oficial da Meta.
// No Docker: docker compose exec api npm run whatsapp:test -- <número>
import { config } from '../src/config.js';
import { sendWhatsApp } from '../src/services/whatsapp.js';
import { TEMPLATES, waMessage } from '../src/services/waTemplates.js';

const [phone, name = 'hello_world'] = process.argv.slice(2);
if (!/^\d{12,13}$/.test(phone ?? '')) { console.error('Uso: npm run whatsapp:test -- <número com DDI, só dígitos> [modelo]'); process.exit(1); }
const SAMPLES = {
  agendamento_confirmado: ['Ana', config.SHOP_NAME, 'Corte de cabelo - sábado, 25/10 às 10:00', 'Rafael'],
  lembrete_agendamento: ['10:00', 'Corte de cabelo', 'Rafael', config.SHOP_NAME],
  agendamento_cancelado: ['Ana', 'Corte de cabelo - sábado, 25/10 às 10:00'],
  barbeiro_novo_agendamento: ['Ana Souza', 'Corte de cabelo - sábado, 25/10 às 10:00'],
  barbeiro_agendamento_cancelado: ['Ana Souza', 'Corte de cabelo - sábado, 25/10 às 10:00'],
  aviso_cliente: [config.SHOP_NAME, 'Seu pedido nº 12 está pronto para retirar.'],
  retorno_cliente: ['Ana', config.SHOP_NAME, `${config.FRONTEND_URL}/agendar`],
  retorno_cliente_desconto: ['Ana', config.SHOP_NAME, '15/11', 10, `${config.FRONTEND_URL}/agendar`],
};
if (name !== 'hello_world' && !TEMPLATES[name]) { console.error(`Modelo desconhecido. Use hello_world ou: ${Object.keys(TEMPLATES).join(', ')}`); process.exit(1); }

if (config.WHATSAPP_PROVIDER === 'console') config.WHATSAPP_PROVIDER = 'cloud'; // testa a API oficial antes de trocar o provedor no .env
const msg = name === 'hello_world' && ['zapi', 'omni'].includes(config.WHATSAPP_PROVIDER)
  ? waMessage('aviso_cliente', config.SHOP_NAME, 'Teste de envio pela Z-API.')
  : name === 'hello_world'
  ? { message: 'hello_world', template: { name: 'hello_world', language: 'en_US', params: [] } }
  : waMessage(name, ...SAMPLES[name]);
try {
  await sendWhatsApp(phone, msg.message, msg.template);
  console.log(`Enviado (${config.WHATSAPP_PROVIDER}): ${name} para ${phone.slice(0, 4)}...${phone.slice(-2)}. Confira no celular.`);
} catch (e) {
  console.error(`Falhou: ${e.message}`);
  process.exit(1);
}
