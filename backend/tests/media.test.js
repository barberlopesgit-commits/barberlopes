import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { deliveryUrl, signParams, testStorage } from '../src/services/storage.js';
import { cleanupOrphans } from '../src/services/media.js';
import { createUser, resetDb } from './helpers.js';

const png = (size = 200) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size)]);
let admin, client;
beforeEach(async () => {
  await resetDb();
  testStorage().uploads.length = 0; testStorage().deleted.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const upload = (u, buf = png(), purpose = 'gallery', name = 'foto.png') =>
  request(app).post('/api/admin/media').set(u.auth).field('purpose', purpose).attach('image', buf, name);
const addPhoto = async (altText = 'Corte degradê') => {
  const { body: img } = await upload(admin).expect(201);
  const { body } = await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: img.id, alt: altText }).expect(201);
  return body;
};

describe('assinatura do Cloudinary', () => {
  it('bate com o exemplo da documentação oficial', () => {
    expect(signParams({ timestamp: 1315060510 }, 'abcd')).toBe('a21ad0f63beb4de2e5575204b79ab90bffb02c10');
    expect(signParams({ timestamp: 1, public_id: 'b', overwrite: 'false' }, 's'))
      .toBe(signParams({ overwrite: 'false', public_id: 'b', timestamp: 1 }, 's')); // ordem alfabética
  });
  it('URL de exibição otimizada mantém a versão', () => {
    expect(deliveryUrl('https://res.cloudinary.com/x/image/upload/v17/barbearia/gallery/a.jpg', 600))
      .toBe('https://res.cloudinary.com/x/image/upload/f_auto,q_auto,c_limit,w_600/v17/barbearia/gallery/a.jpg');
  });
});

describe('upload de imagens', () => {
  it('só o admin envia; cliente e anônimo não', async () => {
    await request(app).post('/api/admin/media').field('purpose', 'gallery').attach('image', png(), 'a.png').expect(401);
    await upload(client).expect(403);
    const { body } = await upload(admin).expect(201);
    expect(body).toMatchObject({ id: expect.any(String), width: 800, height: 600 });
    const row = await prisma.mediaAsset.findUnique({ where: { id: body.id } });
    expect(row.publicId).toMatch(/^barbearia\/gallery\/[0-9a-f]{24}$/); // id aleatório: trocar a foto muda a URL
    expect(Object.keys(row)).not.toContain('data'); // só metadados no banco
  });

  it('confere o conteúdo real, o tamanho e a finalidade', async () => {
    await upload(admin, Buffer.from('<svg onload=alert(1)>'), 'gallery', 'x.png').expect(400); // nome .png, conteúdo não é imagem
    await upload(admin, png(6 * 1024 * 1024)).expect(400); // > 5 MB
    await upload(admin, png(), 'qualquer').expect(400);
    await request(app).post('/api/admin/media').set(admin.auth).field('purpose', 'gallery').expect(400); // sem arquivo
    expect(testStorage().uploads).toHaveLength(0); // nada chegou ao provedor
  });
});

describe('galeria administrável', () => {
  it('cria, edita, ordena e a página pública reflete na hora (só as ativas)', async () => {
    const a = await addPhoto('Primeira');
    const b = await addPhoto('Segunda');
    await request(app).patch(`/api/admin/gallery/${a.id}`).set(client.auth).send({ alt: 'hack' }).expect(403);
    await request(app).patch(`/api/admin/gallery/${a.id}`).set(admin.auth).send({ alt: 'Primeira foto' }).expect(200);
    await request(app).put('/api/admin/gallery/order').set(admin.auth).send({ ids: [b.id, a.id] }).expect(204);
    let { body } = await request(app).get('/api/gallery').expect(200);
    expect(body.map((g) => g.alt)).toEqual(['Segunda', 'Primeira foto']);
    expect(body.map((g) => g.id)).toEqual([b.id, a.id]); // id do item (não o da imagem)
    await request(app).patch(`/api/admin/gallery/${b.id}`).set(admin.auth).send({ active: false }).expect(200);
    ({ body } = await request(app).get('/api/gallery'));
    expect(body.map((g) => g.alt)).toEqual(['Primeira foto']);
    expect(body[0]).toMatchObject({ url: expect.stringContaining('https://'), thumbUrl: expect.any(String) });
  });

  it('trocar a foto gera URL nova e apaga a antiga do armazenamento', async () => {
    const item = await addPhoto();
    const oldAsset = await prisma.mediaAsset.findUnique({ where: { id: item.image.id } });
    const { body: img } = await upload(admin).expect(201);
    const { body } = await request(app).patch(`/api/admin/gallery/${item.id}`).set(admin.auth).send({ assetId: img.id }).expect(200);
    expect(body.image.url).not.toBe(item.image.url);
    await new Promise((r) => setTimeout(r, 50)); // limpeza roda depois da resposta
    expect(testStorage().deleted).toEqual([oldAsset.publicId]);
    expect(await prisma.mediaAsset.findUnique({ where: { id: oldAsset.id } })).toBeNull();
  });

  it('não apaga imagem em uso nem reaproveita a mesma imagem em dois itens', async () => {
    const item = await addPhoto();
    await request(app).delete(`/api/admin/media/${item.image.id}`).set(admin.auth).expect(409);
    await expect(prisma.mediaAsset.delete({ where: { id: item.image.id } })).rejects.toThrow(); // FK Restrict no banco
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: item.image.id, alt: 'Duplicada' }).expect(409);
    expect(testStorage().deleted).toHaveLength(0);
  });

  it('excluir o item apaga a imagem; imagem enviada e não usada é removida pela rotina de órfãos', async () => {
    const item = await addPhoto();
    await request(app).delete(`/api/admin/gallery/${item.id}`).set(admin.auth).expect(204);
    await new Promise((r) => setTimeout(r, 50));
    expect(testStorage().deleted).toHaveLength(1);

    const { body: abandoned } = await upload(admin).expect(201); // formulário não foi salvo
    const { body: recent } = await upload(admin).expect(201);
    await prisma.mediaAsset.update({ where: { id: abandoned.id }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    expect(await cleanupOrphans()).toBe(1);
    expect(await prisma.mediaAsset.findUnique({ where: { id: abandoned.id } })).toBeNull();
    expect(await prisma.mediaAsset.findUnique({ where: { id: recent.id } })).not.toBeNull(); // ainda dentro do prazo
  });

  it('valida os dados do item', async () => {
    const { body: img } = await upload(admin).expect(201);
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: img.id, alt: '' }).expect(400);
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: 'nao-existe', alt: 'Foto' }).expect(400);
    const { body: menuImg } = await upload(admin, png(), 'menu').expect(201);
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: menuImg.id, alt: 'Foto' }).expect(400); // finalidade errada
    await request(app).put('/api/admin/gallery/order').set(admin.auth).send({ ids: ['x'] }).expect(400);
  });
});

describe('galeria: trabalhos x ambiente', () => {
  it('padrão é "work"; o admin marca "space" (Nosso espaço) e o site recebe o tipo', async () => {
    const work = await addPhoto('Degradê navalhado');
    expect(work.kind).toBe('work');
    const { body: img } = await upload(admin).expect(201);
    const { body: space } = await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: img.id, alt: 'Salão com as cadeiras', kind: 'space' }).expect(201);
    expect(space.kind).toBe('space');
    await request(app).post('/api/admin/gallery').set(admin.auth).send({ assetId: img.id, alt: 'x x', kind: 'outro' }).expect(400);
    const { body: changed } = await request(app).patch(`/api/admin/gallery/${work.id}`).set(admin.auth).send({ kind: 'space' }).expect(200);
    expect(changed.kind).toBe('space');
    const { body: pub } = await request(app).get('/api/gallery').expect(200);
    expect(pub.map((g) => g.kind).sort()).toEqual(['space', 'space']);
  });
});
