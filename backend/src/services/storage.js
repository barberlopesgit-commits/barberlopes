import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

// Armazenamento de imagens. disk: otimiza com o sharp e grava no disco do servidor (padrão). Cloudinary: API REST
// assinada, sem SDK, para servidor sem disco persistente. "memory" só nos testes.
// Cada upload ganha um nome novo e aleatório: trocar uma imagem nunca sobrescreve a antiga, então a URL muda
// e não há cache velho.

export const UPLOAD_DIR = path.resolve(config.MEDIA_DIR);
export const storageConfigured = () => ['memory', 'disk'].includes(config.MEDIA_PROVIDER)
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

/* ---------- Disco do servidor ---------- */

// Larguras gravadas: a principal e a miniatura. O original (até 5 MB) não é guardado.
const WIDTHS = { avatar: [512], default: [1600, 600] };
const MAX_INPUT_PIXELS = 50_000_000; // protege a memória do servidor contra imagem gigante
sharp.cache(false);
sharp.concurrency(1);
const fileName = (id, width, widths) => (width === widths[0] ? `${id}.webp` : `${id}-${width}.webp`);

// Respeita a orientação da câmera, tira os metadados (ex.: GPS da foto) e converte para webp.
async function optimize(buffer, width) {
  try {
    return await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  } catch { throw new HttpError(400, 'Não foi possível ler esta imagem. Envie outra foto em JPG, PNG ou WEBP.'); }
}

async function saveToDisk(buffer, purpose) {
  const id = randomBytes(12).toString('hex');
  const widths = WIDTHS[purpose] ?? WIDTHS.default;
  const versions = [];
  for (const width of widths) versions.push({ width, ...(await optimize(buffer, width)) });
  const dir = path.join(UPLOAD_DIR, 'media', purpose);
  try {
    await mkdir(dir, { recursive: true });
    for (const v of versions) await writeFile(path.join(dir, fileName(id, v.width, widths)), v.data);
  } catch (e) {
    await removeFromDisk(`media/${purpose}/${id}`);
    if (e.code === 'ENOSPC') throw new HttpError(507, 'O disco de imagens do servidor está cheio. Aumente o disco ou apague fotos sem uso.');
    throw e;
  }
  const main = versions[0].info;
  return { publicId: `media/${purpose}/${id}`, url: `/uploads/media/${purpose}/${id}.webp`, width: main.width, height: main.height, bytes: main.size, format: 'webp' };
}

async function removeFromDisk(publicId) {
  const m = /^media\/([\w-]+)\/([0-9a-f]+)$/.exec(publicId);
  if (!m) throw new Error('Identificador de imagem inválido');
  const widths = WIDTHS[m[1]] ?? WIDTHS.default;
  await Promise.all(widths.map((w) => rm(path.join(UPLOAD_DIR, 'media', m[1], fileName(m[2], w, widths)), { force: true })));
}

// Avisa no log, ao iniciar, se o disco de imagens não aceita gravação (ex.: permissão errada no disco montado).
export async function checkStorage() {
  if (config.MEDIA_PROVIDER !== 'disk') return;
  const probe = path.join(UPLOAD_DIR, `.teste-${randomBytes(4).toString('hex')}`);
  try { await mkdir(UPLOAD_DIR, { recursive: true }); await writeFile(probe, ''); await rm(probe); }
  catch (e) { console.error(`[media] O disco de imagens em ${UPLOAD_DIR} não aceita gravação: ${e.message}`); }
}

const memory = { uploads: [], deleted: [] };
export const testStorage = () => memory;

export async function uploadImage(buffer, { purpose, ext }) {
  if (!storageConfigured()) throw new HttpError(503, 'O armazenamento de imagens ainda não foi configurado no servidor (Cloudinary).');
  if (config.MEDIA_PROVIDER === 'disk') return saveToDisk(buffer, purpose);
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

// Decide pelo identificador, não pelo provedor atual: imagem antiga do Cloudinary continua podendo ser apagada.
// invalidate=true também limpa as cópias em cache da CDN.
export async function deleteImage(publicId) {
  if (config.MEDIA_PROVIDER === 'memory') { memory.deleted.push(publicId); return; }
  if (publicId.startsWith('media/')) { await removeFromDisk(publicId); return; }
  if (!config.CLOUDINARY_API_SECRET) return; // imagem antiga, sem as chaves do Cloudinary: fica lá
  const r = await post('destroy', signed({ public_id: publicId, invalidate: 'true' }));
  if (r.result !== 'ok' && r.result !== 'not found') throw new Error(`Cloudinary destroy: ${r.result}`);
}

// Imagens do disco ficam no banco com caminho relativo: mudar o endereço da API não quebra nenhuma foto.
export const publicUrl = (url) => (url?.startsWith('/uploads/') ? `${config.API_PUBLIC_URL}${url}` : url);

// URL otimizada para exibição: a miniatura (até 600 px) ou a principal. No Cloudinary, formato e qualidade automáticos.
export function deliveryUrl(url, width) {
  if (url.startsWith('/uploads/')) return publicUrl(width <= 600 ? url.replace(/\.webp$/, '-600.webp') : url);
  if (!url.includes('/image/upload/')) return url;
  return url.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);
}
