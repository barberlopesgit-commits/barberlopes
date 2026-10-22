import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

// Armazenamento de imagens. Cloudinary pela API REST assinada (sem SDK); "memory" só nos testes.
// As credenciais ficam só aqui no backend. Cada upload ganha um public_id novo e aleatório:
// trocar uma imagem nunca sobrescreve a antiga, então a URL muda e não há cache velho na CDN.

export const storageConfigured = () => config.MEDIA_PROVIDER === 'memory'
  || !!(config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET);

// https://cloudinary.com/documentation/authentication_signatures: parâmetros em ordem alfabética,
// "nome=valor" unidos por &, o secret colado no fim e SHA-1 em hex. file/api_key/cloud_name ficam de fora.
export function signParams(params, secret) {
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return createHash('sha1').update(toSign + secret).digest('hex');
}

const api = (action) => `https://api.cloudinary.com/v1_1/${config.CLOUDINARY_CLOUD_NAME}/image/${action}`;
const signed = (params) => {
  const all = { ...params, timestamp: Math.floor(Date.now() / 1000) };
  return { ...all, api_key: config.CLOUDINARY_API_KEY, signature: signParams(all, config.CLOUDINARY_API_SECRET) };
};
async function post(action, fields, file) {
  const form = new FormData();
  if (file) form.append('file', new Blob([file.buffer], { type: file.mime }), file.name);
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  const r = await fetch(api(action), { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Cloudinary ${action} respondeu ${r.status}${data.error?.message ? `: ${data.error.message.slice(0, 160)}` : ''}`);
  return data;
}

const memory = { uploads: [], deleted: [] };
export const testStorage = () => memory;

export async function uploadImage(buffer, { purpose, ext }) {
  if (!storageConfigured()) throw new HttpError(503, 'O armazenamento de imagens ainda não foi configurado no servidor (Cloudinary).');
  const publicId = `${config.CLOUDINARY_FOLDER}/${purpose}/${randomBytes(12).toString('hex')}`;
  if (config.MEDIA_PROVIDER === 'memory') {
    // URL no mesmo formato do Cloudinary (.../image/upload/v1/<public_id>.<ext>)
    const asset = { publicId, url: `https://media.test/image/upload/v1/${publicId}.${ext}`, width: 800, height: 600, bytes: buffer.length, format: ext };
    memory.uploads.push(asset);
    return asset;
  }
  const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext];
  const r = await post('upload', signed({ public_id: publicId, overwrite: 'false' }), { buffer, mime, name: `upload.${ext}` });
  return { publicId: r.public_id, url: r.secure_url, width: r.width, height: r.height, bytes: r.bytes, format: r.format };
}

// invalidate=true também limpa as cópias em cache da CDN.
export async function deleteImage(publicId) {
  if (config.MEDIA_PROVIDER === 'memory') { memory.deleted.push(publicId); return; }
  const r = await post('destroy', signed({ public_id: publicId, invalidate: 'true' }));
  if (r.result !== 'ok' && r.result !== 'not found') throw new Error(`Cloudinary destroy: ${r.result}`);
}

// URL otimizada para exibição: formato e qualidade automáticos e largura máxima (o original continua guardado).
export function deliveryUrl(url, width) {
  if (!url.includes('/image/upload/')) return url;
  return url.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);
}
