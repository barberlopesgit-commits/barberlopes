import { config } from '../config.js';

// Provedores: console (só log, padrão), zapi (Z-API clássica, via QR Code), omni (Z-API Omni, canal WhatsApp Web via QR Code),
// cloud (API oficial da Meta).
// `template` ({ name, params }, de waTemplates.js): a API oficial envia o modelo aprovado; os outros usam o texto.
export async function sendWhatsApp(phone, text, template) {
  const opts = (body, headers) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (config.WHATSAPP_PROVIDER === 'zapi') {
    const { ZAPI_INSTANCE_ID: id, ZAPI_TOKEN: token, ZAPI_CLIENT_TOKEN: client } = config;
    if (!id || !token) throw new Error('Z-API não configurada');
    const r = await fetch(`https://api.z-api.io/instances/${id}/token/${token}/send-text`, opts({ phone, message: text }, client ? { 'Client-Token': client } : {}));
    if (!r.ok) throw new Error(`Z-API respondeu ${r.status}: ${(await r.json().catch(() => ({}))).error ?? 'sem detalhes'}`);
  } else if (config.WHATSAPP_PROVIDER === 'omni') {
    // Canal WhatsApp Web da Omni: texto livre, sem modelo da Meta. A Secret Key só fica no servidor.
    const { OMNI_SECRET_KEY: key, OMNI_CHANNEL_ID: channel } = config;
    if (!key || !channel) throw new Error('Z-API Omni não configurada');
    const r = await fetch(`https://api.omni.z-api.io/v1/channels/${encodeURIComponent(channel)}/messages`,
      opts({ recipient: { identifier: phone }, content: { type: 'TEXT', body: { message: text } } }, { Authorization: `Bearer ${key}` }));
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      const detail = body?.error?.errors?.[0]?.description ?? body?.error?.subCode ?? body?.message ?? 'sem detalhes';
      throw new Error(`Z-API Omni respondeu ${r.status}: ${detail}`);
    }
  } else if (config.WHATSAPP_PROVIDER === 'cloud') {
    await sendCloud(phone, template
      ? { type: 'template', template: { name: template.name, language: { code: template.language ?? config.WA_TEMPLATE_LANG }, components: template.params?.length ? [{ type: 'body', parameters: template.params.map((t) => ({ type: 'text', text: t })) }] : [] } }
      // Texto livre: a Meta só entrega dentro de 24h depois de o cliente mandar mensagem para o número.
      : { type: 'text', text: { body: text } }, opts);
  } else {
    console.log(`[whatsapp:console] para ${phone}: ${text}${template ? ` (modelo ${template.name})` : ''}`);
  }
}

async function sendCloud(phone, payload, opts) {
  const { WA_CLOUD_TOKEN: token, WA_CLOUD_PHONE_ID: pid, WA_CLOUD_API_VERSION: version } = config;
  if (!token || !pid) throw new Error('WhatsApp Cloud API não configurada');
  const r = await fetch(`https://graph.facebook.com/${version}/${pid}/messages`, opts({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, ...payload }, { Authorization: `Bearer ${token}` }));
  if (r.ok) return r.json();
  // O erro da Meta diz o motivo (modelo inexistente, número fora da lista de teste, token vencido...). Nunca contém o token.
  const err = (await r.json().catch(() => ({}))).error ?? {};
  throw new Error(`Cloud API respondeu ${r.status}${err.code ? ` (código ${err.code})` : ''}: ${err.error_data?.details || err.message || 'sem detalhes'}`);
}
