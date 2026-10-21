import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { testStorage } from '../src/services/storage.js';
import { createUser, resetDb } from './helpers.js';

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(100)]);
let admin, client;
beforeEach(async () => {
  await resetDb();
  testStorage().deleted.length = 0;
  [admin, client] = await Promise.all([createUser({ role: 'ADMIN' }), createUser()]);
});
const upload = async () => (await request(app).post('/api/admin/media').set(admin.auth).field('purpose', 'product').attach('image', png(), 'a.png').expect(201)).body;
const create = (body, u = admin) => request(app).post('/api/admin/products').set(u.auth).send({
  name: 'Camiseta Imperial', category: 'Camisetas', price: 89.9, status: 'active',
  variants: [{ size: 'M', color: 'Preta', stock: 5 }, { size: 'G', color: 'Preta', stock: 0 }], ...body,
});
const patch = (id, body) => request(app).patch(`/api/admin/products/${id}`).set(admin.auth).send(body);
const quote = (items) => request(app).post('/api/store/cart/quote').send({ items });
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('loja: produtos', () => {
  it('só o admin cadastra; o site mostra só ativos, sem revelar o estoque exato', async () => {
    await create({}, client).expect(403);
    const { body: p } = await create({ promoPrice: 69.9 }).expect(201);
    expect(p).toMatchObject({ price: 89.9, promoPrice: 69.9, status: 'active', totalStock: 5 });
    await create({ name: 'Boné rascunho', category: 'Bonés', status: 'inactive' }).expect(201);
    const { body } = await request(app).get('/api/store/products').expect(200);
    expect(body.products.map((x) => x.name)).toEqual(['Camiseta Imperial']);
    expect(body.products[0]).toMatchObject({ finalPrice: 69.9, inStock: true, sizes: ['M', 'G'], colors: ['Preta'] });
    expect(body.products[0].variants.find((v) => v.size === 'G')).toEqual(expect.objectContaining({ available: false }));
    expect(JSON.stringify(body)).not.toContain('"stock"');
    expect(body.facets.categories).toEqual(['Camisetas']);
    await request(app).get(`/api/store/products/${p.id}`).expect(200);
  });

  it('filtra por categoria, tamanho, cor e busca (sem acento)', async () => {
    await create({ name: 'Moletom Clássico', category: 'Moletons', variants: [{ size: 'GG', color: 'Cinza', stock: 2 }] }).expect(201);
    await create({}).expect(201);
    const names = async (q) => (await request(app).get('/api/store/products').query(q)).body.products.map((p) => p.name);
    expect(await names({ category: 'Moletons' })).toEqual(['Moletom Clássico']);
    expect(await names({ size: 'M' })).toEqual(['Camiseta Imperial']);
    expect(await names({ color: 'Cinza' })).toEqual(['Moletom Clássico']);
    expect(await names({ q: 'classico' })).toEqual(['Moletom Clássico']);
  });

  it('valida: preço promocional menor, variação repetida, ao menos uma variação, estoque não negativo', async () => {
    await create({ promoPrice: 100 }).expect(400);
    await create({ variants: [{ size: 'M', color: 'Preta', stock: 1 }, { size: 'm', color: 'preta', stock: 1 }] }).expect(400);
    await create({ variants: [] }).expect(400);
    await create({ variants: [{ size: 'M', color: 'Preta', stock: -1 }] }).expect(400);
    await create({ variants: [{ size: 'M', color: 'Preta', stock: 1, sku: 'CAM-01' }] }).expect(201);
    await create({ variants: [{ size: 'P', color: 'Branca', stock: 1, sku: 'CAM-01' }] }).expect(409);
    await expect(prisma.productVariant.updateMany({ data: { stock: -1 } })).rejects.toThrow(); // CHECK no banco
  });

  it('fotos: várias, em ordem; remover/trocar libera a imagem; excluir o produto apaga as fotos', async () => {
    const [a, b, c] = [await upload(), await upload(), await upload()];
    const { body: p } = await create({ imageIds: [a.id, b.id] }).expect(201);
    expect(p.images.map((i) => i.id)).toEqual([a.id, b.id]);
    const { body: p2 } = await patch(p.id, { imageIds: [c.id, a.id] }).expect(200); // tira b, põe c como principal
    expect(p2.images.map((i) => i.id)).toEqual([c.id, a.id]);
    await settle();
    expect(await prisma.mediaAsset.findUnique({ where: { id: b.id } })).toBeNull();
    const { body: other } = await create({ name: 'Outro' }).expect(201);
    await patch(other.id, { imageIds: [a.id] }).expect(409); // imagem já usada em outro produto
    await request(app).delete(`/api/admin/products/${p.id}`).set(admin.auth).expect(204);
    await settle();
    expect(testStorage().deleted).toHaveLength(3);
  });

  it('estoque: edição do admin não apaga uma venda feita enquanto ele editava', async () => {
    const { body: p } = await create({}).expect(201);
    const m = p.variants.find((v) => v.size === 'M'); // admin abriu a tela vendo 5
    await prisma.productVariant.update({ where: { id: m.id }, data: { stock: { decrement: 1 } } }); // venda: 4
    const variants = p.variants.map((v) => ({ ...v, baseStock: v.stock, ...(v.id === m.id && { stock: 10 }) }));
    const { body } = await patch(p.id, { variants }).expect(409);
    expect(body.message).toContain('mudou');
    // Mexendo só no nome (estoque igual ao que viu), a venda no meio não atrapalha.
    await patch(p.id, { name: 'Camiseta Imperial 2', variants: p.variants.map((v) => ({ ...v, baseStock: v.stock })) }).expect(200);
    expect((await prisma.productVariant.findUnique({ where: { id: m.id } })).stock).toBe(4);
    // Recarregou e ajustou: grava.
    await patch(p.id, { variants: p.variants.map((v) => ({ ...v, baseStock: v.id === m.id ? 4 : v.stock, ...(v.id === m.id && { stock: 10 }) })) }).expect(200);
    expect((await prisma.productVariant.findUnique({ where: { id: m.id } })).stock).toBe(10);
  });
});

describe('loja: carrinho', () => {
  it('recalcula preço no servidor e aponta esgotado, falta de estoque e produto indisponível', async () => {
    const { body: p } = await create({ promoPrice: 69.9 }).expect(201);
    const m = p.variants.find((v) => v.size === 'M'), g = p.variants.find((v) => v.size === 'G');
    let { body } = await quote([{ variantId: m.id, qty: 2, price: 0.01 }]).expect(200);
    expect(body).toMatchObject({ ok: true, total: 139.8 });
    expect(body.lines[0]).toMatchObject({ unitPrice: 69.9, lineTotal: 139.8, maxQty: 5, size: 'M', color: 'Preta' });
    ({ body } = await quote([{ variantId: m.id, qty: 6 }, { variantId: g.id, qty: 1 }]));
    expect(body.ok).toBe(false);
    expect(body.lines.map((l) => l.error)).toEqual([expect.stringContaining('Só temos 5'), 'Esgotado.']);
    await patch(p.id, { status: 'inactive' }).expect(200);
    ({ body } = await quote([{ variantId: m.id, qty: 1 }]));
    expect(body.lines[0].error).toContain('indisponível');
    await quote([{ variantId: m.id, qty: 11 }]).expect(400); // limite por item
    await quote([]).expect(400);
  });
});
