import { config } from '../config.js';

// Provedores: console (só log, padrão), zapi (usa seu WhatsApp via QR Code), cloud (API oficial da Meta).
export async function sendWhatsApp(phone, text) {
  const opts = (body, headers) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (config.WHATSAPP_PROVIDER === 'zapi') {
    const { ZAPI_INSTANCE_ID: id, ZAPI_TOKEN: token, ZAPI_CLIENT_TOKEN: client } = config;
    if (!id || !token) throw new Error('Z-API não configurada');
    const r = await fetch(`https://api.z-api.io/instances/${id}/token/${token}/send-text`, opts({ phone, message: text }, client ? { 'Client-Token': client } : {}));
    if (!r.ok) throw new Error(`Z-API respondeu ${r.status}`);
  } else if (config.WHATSAPP_PROVIDER === 'cloud') {
    const { WA_CLOUD_TOKEN: token, WA_CLOUD_PHONE_ID: pid } = config;
    if (!token || !pid) throw new Error('WhatsApp Cloud API não configurada');
    // Texto livre só funciona dentro da janela de 24h ou para números de teste. Fora disso a Meta exige template aprovado.
    const r = await fetch(`https://graph.facebook.com/v20.0/${pid}/messages`, opts({ messaging_product: 'whatsapp', to: phone, type: 'text', text: { body: text } }, { Authorization: `Bearer ${token}` }));
    if (!r.ok) throw new Error(`Cloud API respondeu ${r.status}`);
  } else {
    console.log(`[whatsapp:console] para ${phone}: ${text}`);
  }
}
