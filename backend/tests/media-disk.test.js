import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { cleanupOrphans, moveImagesToDisk, ORPHAN_GRACE_MS } from '../src/services/media.js';
import { UPLOAD_DIR } from '../src/services/storage.js';
import { createUser, resetDb } from './helpers.js';

// Imagens no disco do servidor: otimizadas no envio, servidas pela API, apagadas junto com o registro.
const saved = { ...config };
let admin, client;
beforeEach(async () => {
  await resetDb();
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
  config.MEDIA_PROVIDER = 'disk';
});
afterEach(() => { Object.assign(config, saved); vi.unstubAllGlobals(); });

const photo = (width = 2400, height = 1200, meta = {}) => sharp({ create: { width, height, channels: 3, background: '#a33' } }).withMetadata(meta).jpeg().toBuffer();
const upload = async (u = admin, buf, purpose = 'gallery') => request(app).post('/api/admin/media').set(u.auth).field('purpose', purpose).attach('image', buf ?? await photo(), 'foto.jpg');
const fileOf = (url) => path.join(UPLOAD_DIR, new URL(url).pathname.replace('/uploads/', ''));

describe('imagens no disco', () => {
  it('grava em webp, na largura principal e na miniatura, sem os metadados da câmera', async () => {
    const { body } = await upload();
    expect(body.url).toMatch(/^http:\/\/localhost:3333\/uploads\/media\/gallery\/[0-9a-f]+\.webp$/);
    expect(body.thumbUrl).toBe(body.url.replace('.webp', '-600.webp'));
    expect(body).toMatchObject({ width: 1600, height: 800 });
    const main = await sharp(fileOf(body.url)).metadata();
    const thumb = await sharp(fileOf(body.thumbUrl)).metadata();
    expect(main).toMatchObject({ format: 'webp', width: 1600 });
    expect(thumb).toMatchObject({ format: 'webp', width: 600 });
    expect(main.exif).toBeUndefined();
    const row = await prisma.mediaAsset.findUnique({ where: { id: body.id } });
    expect(row.url.startsWith('/uploads/')).toBe(true); // caminho relativo no banco
  });

  it('respeita a orientação da foto e não amplia imagem pequena', async () => {
    const { body } = await upload(admin, await photo(1000, 500, { orientation: 6 }));
    expect(body).toMatchObject({ width: 500, height: 1000 }); // foto de celular "em pé"
  });

  it('serve a imagem para o site de outra origem, com cache longo; fora da pasta não', async () => {
    const { body } = await upload();
    const r = await request(app).get(new URL(body.url).pathname).expect(200);
    expect(r.headers['content-type']).toBe('image/webp');
    expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(r.headers['cross-origin-resource-policy']).toBe('cross-origin');
    for (const p of ['/uploads/..%2f..%2fpackage.json', '/uploads/%2e%2e/package.json', '/uploads/.env']) {
      const res = await request(app).get(p);
      expect(res.status).not.toBe(200);
    }
  });

  it('recusa arquivo com cabeçalho de imagem e conteúdo inválido; só o admin envia', async () => {
    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
    expect((await upload(admin, fake)).body.message).toContain('Não foi possível ler');
    expect((await upload(admin, fake)).status).toBe(400);
    expect((await upload(client)).status).toBe(403);
    expect(await prisma.mediaAsset.count()).toBe(0);
  });

  it('apagar e a limpeza de imagens sem uso removem os dois arquivos; imagem em uso fica', async () => {
    const { body: a } = await upload();
    expect(existsSync(fileOf(a.url))).toBe(true);
    await request(app).delete(`/api/admin/media/${a.id}`).set(admin.auth).expect(204);
    expect(existsSync(fileOf(a.url))).toBe(false);
    expect(existsSync(fileOf(a.thumbUrl))).toBe(false);

    const { body: orphan } = await upload();
    const { body: used } = await upload();
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: used.id, alt: 'Corte degradê' }).expect(201);
    await prisma.mediaAsset.updateMany({ data: { createdAt: new Date(Date.now() - ORPHAN_GRACE_MS - 1000) } });
    expect(await cleanupOrphans()).toBe(1);
    expect(existsSync(fileOf(orphan.url))).toBe(false);
    expect(existsSync(fileOf(used.url))).toBe(true);
    const { body: list } = await request(app).get('/api/gallery').expect(200);
    expect(list[0].url).toBe(used.url);
  });

  it('o endereço das imagens acompanha o API_PUBLIC_URL (trocar de domínio não quebra as fotos)', async () => {
    const { body: a } = await upload();
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: a.id, alt: 'Corte degradê' }).expect(201);
    config.API_PUBLIC_URL = 'https://api.barbearialopes.com.br';
    const { body: list } = await request(app).get('/api/gallery').expect(200);
    expect(list[0].url).toBe(`https://api.barbearialopes.com.br${new URL(a.url).pathname}`);
  });
});

describe('foto de perfil no disco', () => {
  const send = async (u, buf) => request(app).post('/api/users/me/avatar').set(u.auth).attach('avatar', buf ?? await photo(), 'foto.jpg');

  it('troca apaga a anterior; o perfil devolve o endereço completo; foto do Google não é apagada', async () => {
    const { body: a } = await send(client);
    expect(a.avatar).toMatch(/^http:\/\/localhost:3333\/uploads\/media\/avatar\/[0-9a-f]+\.webp$/);
    expect((await sharp(fileOf(a.avatar)).metadata()).width).toBe(512);
    expect((await request(app).get('/api/users/me').set(client.auth).expect(200)).body.avatar).toBe(a.avatar);
    const { body: b } = await send(client);
    await expect.poll(() => existsSync(fileOf(a.avatar))).toBe(false);
    expect(existsSync(fileOf(b.avatar))).toBe(true);

    await prisma.user.update({ where: { id: client.user.id }, data: { avatarUrl: 'https://lh3.googleusercontent.com/a/foto.jpg' } });
    expect((await request(app).get('/api/users/me').set(client.auth).expect(200)).body.avatar).toBe('https://lh3.googleusercontent.com/a/foto.jpg');
  });
});

describe('mover do Cloudinary para o disco', () => {
  it('copia imagens e fotos de perfil, atualiza os registros, pula o que já está no disco e continua se uma falhar', async () => {
    const { body: local } = await upload();
    const base = 'https://res.cloudinary.com/x/image/upload/v1/barbearia';
    const mk = (id, url) => prisma.mediaAsset.create({ data: { id, publicId: id, url, width: 10, height: 10, bytes: 1, format: 'jpg', purpose: 'product' } });
    await mk('remota', `${base}/product/a.jpg`);
    await mk('quebrada', `${base}/product/erro.jpg`);
    await prisma.user.update({ where: { id: client.user.id }, data: { avatarUrl: `${base}/avatar/c.jpg` } });
    const image = await photo();
    const f = vi.fn(async (url) => (url.includes('erro') ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => image }));
    vi.stubGlobal('fetch', f);
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});

    expect(await moveImagesToDisk()).toEqual({ moved: 1, avatars: 1, failed: 1 });
    expect(f).not.toHaveBeenCalledWith(expect.stringContaining(new URL(local.url).pathname), expect.anything());
    const moved = await prisma.mediaAsset.findUnique({ where: { id: 'remota' } });
    expect(moved).toMatchObject({ format: 'webp', width: 1600 });
    expect(existsSync(path.join(UPLOAD_DIR, moved.url.replace('/uploads/', '')))).toBe(true);
    expect((await prisma.mediaAsset.findUnique({ where: { id: 'quebrada' } })).url).toContain('res.cloudinary.com'); // falhou: fica como estava
    expect((await prisma.user.findUnique({ where: { id: client.user.id } })).avatarUrl).toMatch(/^\/uploads\/media\/avatar\//);
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await moveImagesToDisk()).toEqual({ moved: 0, avatars: 0, failed: 1 }); // de novo: só tenta a que falhou
  });
});
