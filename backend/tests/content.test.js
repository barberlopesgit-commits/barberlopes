import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { addDays, nowLocal } from '../src/lib/time.js';
import { testStorage } from '../src/services/storage.js';
import { createUser, resetDb } from './helpers.js';

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(100)]);
let admin, client;
beforeEach(async () => {
  await resetDb();
  testStorage().deleted.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const as = (u) => ({
  get: (p) => request(app).get(`/api${p}`).set(u.auth),
  post: (p, b) => request(app).post(`/api${p}`).set(u.auth).send(b),
  patch: (p, b) => request(app).patch(`/api${p}`).set(u.auth).send(b),
  put: (p, b) => request(app).put(`/api${p}`).set(u.auth).send(b),
  del: (p) => request(app).delete(`/api${p}`).set(u.auth),
});
const uploadAs = async (purpose) => (await request(app).post('/api/admin/media').set(admin.auth).field('purpose', purpose).attach('image', png(), 'a.png').expect(201)).body;
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('cardápio', () => {
  it('só o admin gerencia; o público vê só o que está ativo, com preço calculado no servidor', async () => {
    await as(client).post('/admin/menu/categories', { name: 'Espetinhos' }).expect(403);
    const { body: cat } = await as(admin).post('/admin/menu/categories', { name: 'Espetinhos' }).expect(201);
    const { body: bebidas } = await as(admin).post('/admin/menu/categories', { name: 'Bebidas' }).expect(201);
    await as(admin).post('/admin/menu/categories', { name: 'Espetinhos' }).expect(409);
    const { body: carne } = await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Espetinho de carne', price: 12.5 }).expect(201);
    expect(carne).toMatchObject({ price: 12.5, available: true, active: true, image: null });
    expect((await prisma.menuItem.findUnique({ where: { id: carne.id } })).priceCents).toBe(1250);
    await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Kafta', price: 14, available: false }).expect(201);
    await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Rascunho', price: 9, active: false }).expect(201);
    await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Sem preço' }).expect(400);
    await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Negativo', price: -1 }).expect(400);

    let { body } = await request(app).get('/api/menu').expect(200);
    expect(body).toHaveLength(1); // "Bebidas" sem itens não aparece
    expect(body[0].items.map((i) => [i.name, i.available])).toEqual([['Espetinho de carne', true], ['Kafta', false]]);

    await as(admin).patch(`/admin/menu/items/${carne.id}`, { price: 13 }).expect(200);
    await as(admin).patch(`/admin/menu/categories/${bebidas.id}`, { active: false }).expect(200);
    await as(admin).put('/admin/menu/categories/order', { ids: [bebidas.id, cat.id] }).expect(204);
    ({ body } = await request(app).get('/api/menu'));
    expect(body[0].items[0].price).toBe(13); // atualizado sem republicar
  });

  it('categoria com itens não é apagada; item muda de categoria', async () => {
    const { body: a } = await as(admin).post('/admin/menu/categories', { name: 'Lanches' }).expect(201);
    const { body: b } = await as(admin).post('/admin/menu/categories', { name: 'Porções' }).expect(201);
    const { body: item } = await as(admin).post('/admin/menu/items', { categoryId: a.id, name: 'Batata', price: 20 }).expect(201);
    await as(admin).del(`/admin/menu/categories/${a.id}`).expect(409);
    await as(admin).patch(`/admin/menu/items/${item.id}`, { categoryId: b.id }).expect(200);
    await as(admin).del(`/admin/menu/categories/${a.id}`).expect(204);
    await as(admin).patch(`/admin/menu/items/${item.id}`, { categoryId: 'nao-existe' }).expect(400);
  });

  it('foto do item: adicionar, trocar (apaga a antiga), remover e excluir o item', async () => {
    const { body: cat } = await as(admin).post('/admin/menu/categories', { name: 'Bebidas' }).expect(201);
    const first = await uploadAs('menu');
    const { body: item } = await as(admin).post('/admin/menu/items', { categoryId: cat.id, name: 'Refrigerante', price: 6, imageId: first.id }).expect(201);
    expect(item.image.id).toBe(first.id);
    const gal = await uploadAs('gallery');
    await as(admin).patch(`/admin/menu/items/${item.id}`, { imageId: gal.id }).expect(400); // finalidade errada
    const second = await uploadAs('menu');
    await as(admin).patch(`/admin/menu/items/${item.id}`, { imageId: second.id }).expect(200);
    await settle();
    expect(await prisma.mediaAsset.findUnique({ where: { id: first.id } })).toBeNull();
    await as(admin).patch(`/admin/menu/items/${item.id}`, { imageId: null }).expect(200); // remove a foto
    await settle();
    expect(await prisma.mediaAsset.findUnique({ where: { id: second.id } })).toBeNull();
    const third = await uploadAs('menu');
    await as(admin).patch(`/admin/menu/items/${item.id}`, { imageId: third.id }).expect(200);
    await as(admin).del(`/admin/menu/items/${item.id}`).expect(204);
    await settle();
    expect(testStorage().deleted).toHaveLength(3);
  });
});

describe('eventos', () => {
  const today = () => nowLocal().date;
  const base = (over = {}) => ({ title: 'Batalha de rima', date: addDays(today(), 5), startTime: '19:00', location: 'Barbearia Imperial', ...over });

  it('rascunho não aparece; publicado aparece em próximos ou anteriores conforme a data', async () => {
    await as(client).post('/admin/events', base()).expect(403);
    const { body: draft } = await as(admin).post('/admin/events', base({ lineup: ['MC A', 'MC B'], priceInfo: 'Entrada franca' })).expect(201);
    expect(draft.status).toBe('draft');
    let { body } = await request(app).get('/api/events').expect(200);
    expect(body).toEqual({ upcoming: [], past: [] });

    await as(admin).patch(`/admin/events/${draft.id}`, { status: 'published' }).expect(200);
    await as(admin).post('/admin/events', base({ title: 'Show de hoje', date: today(), status: 'published' })).expect(201);
    await as(admin).post('/admin/events', base({ title: 'Edição passada', date: addDays(today(), -10), status: 'published' })).expect(201);
    await as(admin).post('/admin/events', base({ title: 'Arquivado', date: addDays(today(), -20), status: 'archived' })).expect(201);
    ({ body } = await request(app).get('/api/events'));
    expect(body.upcoming.map((e) => e.title)).toEqual(['Show de hoje', 'Batalha de rima']);
    expect(body.past.map((e) => e.title)).toEqual(['Edição passada']); // arquivado fica só no histórico do admin
    expect(body.upcoming[1]).toMatchObject({ lineup: ['MC A', 'MC B'], priceInfo: 'Entrada franca' });
    expect(body.upcoming[1]).not.toHaveProperty('status');

    await as(admin).patch(`/admin/events/${draft.id}`, { status: 'draft' }).expect(200); // despublicar
    ({ body } = await request(app).get('/api/events'));
    expect(body.upcoming.map((e) => e.title)).toEqual(['Show de hoje']);
    const { body: all } = await as(admin).get('/admin/events').expect(200);
    expect(all).toHaveLength(4);
  });

  it('valida os dados e só exclui rascunhos (o resto é arquivado)', async () => {
    await as(admin).post('/admin/events', base({ date: '2026-02-30' })).expect(400);
    await as(admin).post('/admin/events', base({ startTime: '25:00' })).expect(400);
    await as(admin).post('/admin/events', base({ title: 'x' })).expect(400);
    const { body: pub } = await as(admin).post('/admin/events', base({ status: 'published' })).expect(201);
    await as(admin).del(`/admin/events/${pub.id}`).expect(409);
    await as(admin).patch(`/admin/events/${pub.id}`, { status: 'archived' }).expect(200);
    const { body: draft } = await as(admin).post('/admin/events', base()).expect(201);
    await as(admin).del(`/admin/events/${draft.id}`).expect(204);
  });

  it('cartaz: enviar, trocar (apaga o antigo) e editar sem mexer no cartaz', async () => {
    const p1 = await uploadAs('event');
    const { body: ev } = await as(admin).post('/admin/events', base({ posterId: p1.id, status: 'published' })).expect(201);
    expect(ev.poster.id).toBe(p1.id);
    await as(admin).patch(`/admin/events/${ev.id}`, { title: 'Batalha de rima – 2ª edição' }).expect(200);
    expect((await prisma.event.findUnique({ where: { id: ev.id } })).posterId).toBe(p1.id); // edição sem posterId mantém
    const p2 = await uploadAs('event');
    await as(admin).patch(`/admin/events/${ev.id}`, { posterId: p2.id }).expect(200);
    await settle();
    expect(await prisma.mediaAsset.findUnique({ where: { id: p1.id } })).toBeNull();
    const { body } = await request(app).get('/api/events');
    expect(body.upcoming[0].poster.id).toBe(p2.id);
  });
});
