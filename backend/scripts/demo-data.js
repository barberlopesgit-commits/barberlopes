// Uso: npm run demo:data            (cria exemplos no cardápio, na loja e nos eventos)
//      npm run demo:data -- --remove (apaga os exemplos; o que já tem pedido/inscrição é arquivado)
//      npm run demo:data -- --if-empty (só cria se cardápio, loja e eventos estiverem vazios; usado pelo DEMO_DATA)
// Serve para ver como o site fica antes de cadastrar os itens reais. Tudo é marcado como exemplo:
// ids começam com "demo-" (o site mostra o selo "Exemplo") e nomes/descrições dizem que é demonstração.
// Recusa rodar com o Asaas em produção: produto ou evento de exemplo nunca pode gerar cobrança real.
import { PrismaClient } from '@prisma/client';
import { config } from '../src/config.js';
import { storageConfigured } from '../src/services/storage.js';
import { purgeIfUnused, storeUpload } from '../src/services/media.js';
import { addDays, nowLocal } from '../src/lib/time.js';

const prisma = new PrismaClient();
const remove = process.argv.includes('--remove');
if (!remove && config.ASAAS_ENV === 'production') {
  console.error('ASAAS_ENV=production: dados de exemplo não são criados com pagamentos reais ligados.');
  process.exit(1);
}

// Fotos públicas do Unsplash (conferidas). Se o download falhar ou não houver armazenamento, o item fica sem foto
// e o site mostra a imagem padrão.
const photo = (id) => `https://images.unsplash.com/photo-${id}?w=1200&q=80&fm=jpg`;
async function image(url, purpose) {
  if (!url || !storageConfigured()) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const asset = await storeUpload({ buffer: Buffer.from(await r.arrayBuffer()) }, purpose, null);
    return asset.id;
  } catch (e) { console.warn(`  sem foto (${e.message})`); return null; }
}
const DEMO = 'Item de demonstração: cadastre os reais em Administração.';

const menu = [
  ['demo-cat-espetinhos', 'Espetinhos (exemplo)', [
    ['demo-menu-carne', 'Espetinho de carne', 'Alcatra temperada na brasa.', 1200, '1603360946369-dc9bb6258143'],
    ['demo-menu-frango', 'Espetinho de frango', 'Coxa e sobrecoxa com tempero da casa.', 1000, '1555939594-58d7cb561ad1'],
    ['demo-menu-linguica', 'Espetinho de linguiça', 'Linguiça toscana na brasa.', 1000, null],
  ]],
  ['demo-cat-lanches', 'Lanches (exemplo)', [
    ['demo-menu-burger', 'Hambúrguer artesanal', 'Pão brioche, blend 160 g, queijo e salada.', 2800, '1568901346375-23c9450c58cd'],
    ['demo-menu-combo', 'Combo lanche + refrigerante', 'Hambúrguer artesanal com refrigerante lata.', 3400, '1550547660-d9450f859349'],
    ['demo-menu-porcao', 'Porção de fritas com carne', 'Para dividir (2 pessoas).', 3600, '1600891964092-4316c288032e'],
  ]],
  ['demo-cat-bebidas', 'Bebidas (exemplo)', [
    ['demo-menu-coca', 'Coca-Cola lata', '350 ml, gelada.', 700, '1554866585-cd94860890b7'],
    ['demo-menu-refri', 'Refrigerante lata', 'Outros sabores, 350 ml.', 600, '1625772299848-391b6a87d7b3'],
    ['demo-menu-agua', 'Água mineral', 'Com ou sem gás, 500 ml.', 400, null, false], // exemplo de "indisponível no momento"
  ]],
];
const products = [
  ['demo-prod-camiseta-preta', 'Camiseta Lopes preta', 'Camisetas', 7990, null, ['P', 'M', 'G', 'GG'], 'Preto', '1583743814966-8936f5b7be1a'],
  ['demo-prod-camiseta-branca', 'Camiseta básica branca', 'Camisetas', 5990, 4990, ['P', 'M', 'G'], 'Branco', '1521572163474-6864f9cf17ab'],
  ['demo-prod-camisa', 'Camisa jeans', 'Camisas', 14990, null, ['M', 'G'], 'Azul', '1596755094514-f87e34085b2c'],
  ['demo-prod-calca', 'Calça jeans', 'Calças', 15990, null, ['38', '40', '42', '44'], 'Azul', '1542272604-787c3835535d'],
  ['demo-prod-bone', 'Boné trucker', 'Bonés', 6990, null, ['Único'], 'Branco', '1588850561407-ed78c282e89b'],
  ['demo-prod-moletom', 'Moletom com capuz', 'Moletons', 18990, null, ['M', 'G', 'GG'], 'Cinza', '1556821840-3a63f95609a7'],
  ['demo-prod-tenis', 'Tênis casual', 'Tênis', 24990, null, ['39', '40', '41', '42'], 'Preto', null, 0], // exemplo de esgotado
];
const events = [
  ['demo-evento-batalha', 'Batalha de Rima (exemplo)', 'Exemplo de demonstração: não é uma edição confirmada. Mostra como fica a divulgação e a inscrição paga de MCs.', ['MCs inscritos', 'DJ residente'], 14, '19:00', '23:00', 1000, 16, '1516280440614-37939bbacd81'],
  ['demo-evento-roda', 'Roda cultural aberta (exemplo)', 'Exemplo de demonstração: não é um evento confirmado. Mostra uma inscrição gratuita com vagas limitadas.', ['Roda de rima livre'], 21, '18:00', '21:00', 0, 30, '1493225457124-a3eb161ffa5f'],
];

async function create() {
  let n = 0;
  for (const [cid, cname, items] of menu) {
    await prisma.menuCategory.upsert({ where: { id: cid }, update: {}, create: { id: cid, name: cname, sortOrder: n++ } });
    for (const [id, name, description, priceCents, img, available = true] of items) {
      if (await prisma.menuItem.findUnique({ where: { id } })) continue;
      console.log(`cardápio: ${name}`);
      await prisma.menuItem.create({ data: { id, categoryId: cid, name, description: `${description} ${DEMO}`, priceCents, available, imageId: await image(img && photo(img), 'menu') } });
    }
  }
  for (const [sortOrder, [id, name, category, priceCents, promoPriceCents, sizes, color, img, stock = 5]] of products.entries()) {
    if (await prisma.product.findUnique({ where: { id } })) continue;
    console.log(`loja: ${name}`);
    const assetId = await image(img && photo(img), 'product');
    await prisma.product.create({
      data: {
        id, name: `${name} (exemplo)`, category, priceCents, promoPriceCents, status: 'ACTIVE', sortOrder, // na ordem da lista (esgotado por último) description: `Produto de demonstração para visualizar a loja. ${DEMO}`,
        variants: { create: sizes.map((size) => ({ size, color, stock })) },
        ...(assetId && { images: { create: [{ assetId, sortOrder: 0 }] } }),
      },
    });
  }
  const today = nowLocal().date;
  for (const [id, title, description, lineup, inDays, startTime, endTime, feeCents, capacity, img] of events) {
    if (await prisma.event.findUnique({ where: { id } })) continue;
    console.log(`evento: ${title}`);
    await prisma.event.create({
      data: {
        id, title, description, lineup, date: addDays(today, inDays), startTime, endTime, location: config.SHOP_ADDRESS || 'Na barbearia',
        priceInfo: feeCents ? 'Inscrição de MC paga pelo site (exemplo)' : 'Gratuito, com inscrição (exemplo)',
        status: 'PUBLISHED', registrationOpen: true, feeCents: feeCents || null, capacity, posterId: await image(photo(img), 'event'),
      },
    });
  }
}

async function removeAll() {
  const demo = { id: { startsWith: 'demo-' } };
  const items = await prisma.menuItem.findMany({ where: demo });
  await prisma.menuItem.deleteMany({ where: demo });
  await prisma.menuCategory.deleteMany({ where: { ...demo, items: { none: {} } } });
  for (const p of await prisma.product.findMany({ where: demo, include: { images: true, variants: { include: { _count: { select: { orderItems: true } } } } } })) {
    if (p.variants.some((v) => v._count.orderItems)) { await prisma.product.update({ where: { id: p.id }, data: { status: 'ARCHIVED' } }); console.log(`loja: ${p.name} arquivado (tem pedidos)`); continue; }
    await prisma.product.delete({ where: { id: p.id } });
    for (const i of p.images) await purgeIfUnused(i.assetId).catch(() => {});
  }
  for (const e of await prisma.event.findMany({ where: demo, include: { _count: { select: { registrations: true } } } })) {
    if (e._count.registrations) { await prisma.event.update({ where: { id: e.id }, data: { status: 'ARCHIVED', registrationOpen: false } }); console.log(`evento: ${e.title} arquivado (tem inscrições)`); continue; }
    await prisma.event.delete({ where: { id: e.id } });
    if (e.posterId) await purgeIfUnused(e.posterId).catch(() => {});
  }
  for (const i of items) if (i.imageId) await purgeIfUnused(i.imageId).catch(() => {});
  console.log('Exemplos removidos.');
}

// --if-empty: roda a cada inicialização (DEMO_DATA=true) sem recriar o que o admin já apagou ou cadastrou.
const filled = process.argv.includes('--if-empty') && (await prisma.menuItem.count() + await prisma.product.count() + await prisma.event.count()) > 0;
if (filled) console.log('DEMO_DATA: cardápio, loja ou eventos já têm itens; exemplos não recriados.');
else await (remove ? removeAll() : create());
await prisma.$disconnect();
if (!remove && !filled) console.log('Pronto. Para apagar depois: npm run demo:data -- --remove');
