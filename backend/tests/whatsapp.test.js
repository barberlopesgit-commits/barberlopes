import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { sendWhatsApp } from '../src/services/whatsapp.js';
import { TEMPLATES, waMessage } from '../src/services/waTemplates.js';

// API oficial da Meta: aviso iniciado pela barbearia sai como modelo aprovado, com os valores nas variáveis.
const saved = { ...config };
afterEach(() => { Object.assign(config, saved); vi.unstubAllGlobals(); });
const cloud = () => Object.assign(config, { WHATSAPP_PROVIDER: 'cloud', WA_CLOUD_TOKEN: 'token-de-teste', WA_CLOUD_PHONE_ID: '123456', WA_CLOUD_API_VERSION: 'v25.0', WA_TEMPLATE_LANG: 'pt_BR' });
const stubFetch = (status, body) => { const f = vi.fn(async () => ({ ok: status < 300, status, json: async () => body })); vi.stubGlobal('fetch', f); return f; };

describe('Z-API Omni', () => {
  const omni = () => Object.assign(config, { WHATSAPP_PROVIDER: 'omni', OMNI_SECRET_KEY: 'chave-de-teste', OMNI_CHANNEL_ID: 'canal 1' });
  it('envia o texto pelo canal, com a Secret Key no cabeçalho', async () => {
    omni();
    const f = stubFetch(200, { messageId: 'm1' });
    await sendWhatsApp('5511999998888', 'Olá, Ana!');
    const [url, opts] = f.mock.calls[0];
    expect(url).toBe('https://api.omni.z-api.io/v1/channels/canal%201/messages');
    expect(opts.headers.Authorization).toBe('Bearer chave-de-teste');
    expect(JSON.parse(opts.body)).toEqual({ recipient: { identifier: '5511999998888' }, content: { type: 'TEXT', body: { message: 'Olá, Ana!' } } });
  });
  it('erro da Omni vira mensagem clara (ex.: canal desconectado), sem a chave', async () => {
    omni();
    stubFetch(422, { error: { subCode: 'CHANNEL_DISCONNECTED', errors: [{ description: 'Canal desconectado' }] } });
    await expect(sendWhatsApp('5511999998888', 'x')).rejects.toThrow('Z-API Omni respondeu 422: Canal desconectado');
    await expect(sendWhatsApp('5511999998888', 'x')).rejects.not.toThrow(/chave-de-teste/);
  });
  it('sem chave ou canal, avisa que não está configurada', async () => {
    Object.assign(config, { WHATSAPP_PROVIDER: 'omni', OMNI_SECRET_KEY: '', OMNI_CHANNEL_ID: '' });
    await expect(sendWhatsApp('5511999998888', 'x')).rejects.toThrow('Z-API Omni não configurada');
  });
});

describe('modelos do WhatsApp', () => {
  it('waMessage monta o texto completo e as variáveis limpas', () => {
    const m = waMessage('lembrete_agendamento', '10:00', 'Corte\nde cabelo', 'Rafael', 'Barbearia Lopes');
    expect(m.message).toBe('Lembrete: hoje às 10:00 você tem Corte de cabelo com Rafael na Barbearia Lopes. Te esperamos!');
    expect(m.template).toEqual({ name: 'lembrete_agendamento', params: ['10:00', 'Corte de cabelo', 'Rafael', 'Barbearia Lopes'] });
    expect(waMessage('agendamento_cancelado', '', 'x').template.params[0]).toBe('-'); // a Meta recusa variável vazia
  });

  it('todos os modelos seguem as regras da Meta: variáveis em ordem e nunca no começo ou no fim', () => {
    for (const [name, body] of Object.entries(TEMPLATES)) {
      expect(name).toMatch(/^[a-z0-9_]+$/);
      const vars = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((x) => Number(x[1]));
      expect(vars).toEqual(vars.map((_, i) => i + 1));
      expect(body).not.toMatch(/^\{\{|\}\}$/);
    }
  });

  it('cloud envia o modelo com idioma e parâmetros para a versão configurada da Graph API', async () => {
    cloud();
    const f = stubFetch(200, { messages: [{ id: 'wamid.1' }] });
    const m = waMessage('agendamento_confirmado', 'Ana', 'Barbearia Lopes', 'Corte - sábado às 10:00', 'Rafael');
    await sendWhatsApp('5511999998888', m.message, m.template);
    const [url, opts] = f.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v25.0/123456/messages');
    expect(opts.headers.Authorization).toBe('Bearer token-de-teste');
    expect(JSON.parse(opts.body)).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '5511999998888', type: 'template',
      template: { name: 'agendamento_confirmado', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: ['Ana', 'Barbearia Lopes', 'Corte - sábado às 10:00', 'Rafael'].map((text) => ({ type: 'text', text })) }] },
    });
  });

  it('erro da Meta vira mensagem legível (sem o token)', async () => {
    cloud();
    stubFetch(400, { error: { message: '(#132001) Template name does not exist in the translation', code: 132001, error_data: { details: 'template name (lembrete_agendamento) does not exist in pt_BR' } } });
    const m = waMessage('lembrete_agendamento', '10:00', 'Corte', 'Rafael', 'Barbearia Lopes');
    const err = await sendWhatsApp('5511999998888', m.message, m.template).catch((e) => e);
    expect(err.message).toBe('Cloud API respondeu 400 (código 132001): template name (lembrete_agendamento) does not exist in pt_BR');
    expect(err.message).not.toContain('token-de-teste');
  });

  it('sem modelo (resposta dentro das 24 h) manda texto livre; console só registra', async () => {
    cloud();
    const f = stubFetch(200, {});
    await sendWhatsApp('5511999998888', 'Oi!');
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ type: 'text', text: { body: 'Oi!' } });
    config.WHATSAPP_PROVIDER = 'console';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await sendWhatsApp('5511999998888', 'Oi!', { name: 'x', params: [] });
    expect(f).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('(modelo x)');
    log.mockRestore();
  });
});
