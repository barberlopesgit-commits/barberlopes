import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { nowLocal } from '../lib/time.js';

// Comanda (só o administrador): no fechamento do atendimento entram serviços a mais e itens vendidos no balcão.
// - Serviço a mais: vira linha do próprio atendimento, pelo preço da tabela. A comissão sai pela regra do barbeiro,
//   como os outros serviços, e o plano VIP cobre se o serviço estiver no plano. Não mexe na agenda.
// - Item vendido (produto da loja ou avulso): fica numa venda ligada ao atendimento, com lançamento próprio no
//   financeiro (Loja), separado dos serviços. Produto baixa o estoque. Comissão de venda: % digitado pelo admin,
//   para o barbeiro que vendeu (zero = sem comissão).
// Tudo é gravado numa transação só, junto com a conclusão: ou a comanda inteira fecha, ou nada muda.

const id = z.string().min(1).max(40);
const money = z.number().min(0, 'Preço inválido.').max(100000).transform((v) => Math.round(v * 100));
const seller = {
  sellerBarberId: id.nullable().default(null),
  commissionPct: z.number().min(0, 'Comissão inválida.').max(100, 'Comissão de no máximo 100%.').default(0),
};
export const saleItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product'), variantId: id, qty: z.number().int().min(1).max(50).default(1), unitPrice: money.optional(), ...seller }),
  z.object({ kind: z.literal('custom'), description: z.string().trim().min(2, 'Descreva o item.').max(80), qty: z.number().int().min(1).max(50).default(1), unitPrice: money, ...seller }),
]).refine((i) => !i.commissionPct || i.sellerBarberId, { message: 'Escolha quem vendeu para dar a comissão.' });
export const comandaSchema = {
  extraServiceIds: z.array(id).max(5).default([]),
  items: z.array(saleItemSchema).max(30).default([]),
};

const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Serviços a mais no atendimento (dentro da transação). Devolve o valor somado ao atendimento.
async function addExtraServices(tx, a, serviceIds) {
  if (!serviceIds.length) return 0;
  const ids = [...new Set(serviceIds)];
  const repeated = a.services.find((s) => ids.includes(s.serviceId));
  if (repeated) throw new HttpError(409, `${repeated.name} já está na comanda.`);
  const found = await tx.service.findMany({ where: { id: { in: ids }, active: true } });
  if (found.length !== ids.length) throw new HttpError(404, 'Serviço não encontrado ou desativado.');
  if (found.some((s) => s.kids)) throw new HttpError(400, 'O corte infantil não entra como serviço a mais: agende para a criança.');
  const order = Math.max(-1, ...a.services.map((s) => s.sortOrder));
  await tx.appointmentService.createMany({
    data: ids.map((sid, i) => { const s = found.find((x) => x.id === sid); return { appointmentId: a.id, serviceId: s.id, name: s.name, priceCents: s.priceCents, duration: s.duration, qty: 1, sortOrder: order + 1 + i, extra: true }; }),
  });
  return found.reduce((t, s) => t + s.priceCents, 0);
}

// Linhas da venda com preço e descrição vindos do banco (produto) ou digitados (avulso). Baixa o estoque.
async function buildItems(tx, items) {
  const sellers = [...new Set(items.map((i) => i.sellerBarberId).filter(Boolean))];
  if (sellers.length && (await tx.barber.count({ where: { id: { in: sellers }, removedAt: null } })) !== sellers.length) throw new HttpError(404, 'Barbeiro (quem vendeu) não encontrado.');
  const out = [];
  for (const [i, it] of items.entries()) {
    let description = it.description, unit = it.unitPrice, variantId = null;
    if (it.kind === 'product') {
      const v = await tx.productVariant.findUnique({ where: { id: it.variantId }, include: { product: true } });
      if (!v || !v.active || v.product.status === 'ARCHIVED') throw new HttpError(404, 'Produto não encontrado ou fora de venda.');
      description = [v.product.name, v.size, v.color].filter(Boolean).join(' · ');
      unit ??= v.product.promoPriceCents ?? v.product.priceCents; // o admin pode mudar o preço na hora
      // Condicional: duas vendas ao mesmo tempo nunca deixam o estoque negativo.
      const r = await tx.productVariant.updateMany({ where: { id: v.id, stock: { gte: it.qty } }, data: { stock: { decrement: it.qty } } });
      if (!r.count) throw new HttpError(409, `Sem estoque de ${description} (restam ${v.stock}).`);
      variantId = v.id;
    }
    out.push({ kind: it.kind === 'product' ? 'PRODUCT' : 'CUSTOM', description, variantId, qty: it.qty, unitPriceCents: unit, totalCents: unit * it.qty,
      sellerBarberId: it.sellerBarberId, commissionBps: Math.round(it.commissionPct * 100), sortOrder: i });
  }
  return out;
}

export async function createSaleInTx(tx, { appointmentId = null, userId = null, customerName = null, method, items, createdById }) {
  const lines = await buildItems(tx, items);
  return tx.sale.create({
    data: { appointmentId, userId, customerName, method, totalCents: lines.reduce((t, l) => t + l.totalCents, 0), date: nowLocal().date, createdById, items: { create: lines } },
    include: { items: true },
  });
}

// Fecha a comanda de um atendimento confirmado: serviços a mais, itens vendidos e a conclusão, juntos.
// Duas pessoas fechando ao mesmo tempo: a segunda recebe 409 e nada dela é gravado.
export async function closeComanda(appointmentId, { extraServiceIds, items, method }, createdById) {
  if (items.length && !method) throw new HttpError(400, 'Escolha a forma de pagamento para fechar a comanda com itens vendidos.');
  return prisma.$transaction(async (tx) => {
    const a = await tx.appointment.findUnique({ where: { id: appointmentId }, include: { services: true } });
    if (!a) throw new HttpError(404, 'Agendamento não encontrado.');
    const extra = await addExtraServices(tx, a, extraServiceIds);
    const r = await tx.appointment.updateMany({ where: { id: a.id, status: 'CONFIRMED' }, data: { status: 'COMPLETED', priceCents: { increment: extra } } });
    if (!r.count) throw new HttpError(409, 'Esta comanda já foi fechada. Atualize a lista.');
    const sale = items.length ? await createSaleInTx(tx, { appointmentId: a.id, userId: a.userId, method, items, createdById }) : null;
    return { sale };
  }, { maxWait: 5000, timeout: 15000 });
}

// Lançamentos e comissões dos itens vendidos. Um lançamento por item (sourceType saleItem): nunca duplica.
export async function syncSaleEntries(saleId) {
  const sale = await prisma.sale.findUnique({ where: { id: saleId }, include: { items: { include: { seller: true } }, user: { select: { name: true } } } });
  if (!sale) return;
  const who = sale.user?.name ?? sale.customerName ?? 'Venda no balcão';
  for (const it of sale.items) {
    if (!['PRODUCT', 'CUSTOM'].includes(it.kind)) continue; // VIP e evento têm o próprio lançamento
    if (it.totalCents > 0) {
      const data = { type: 'INCOME', activity: 'STORE', category: 'Vendas no balcão', description: `${it.description}${it.qty > 1 ? ` (${it.qty}x)` : ''} - ${who} (venda #${sale.number})`,
        amountCents: it.totalCents, date: sale.date, settledOn: sale.date, status: 'SETTLED', method: sale.method, sourceType: 'saleItem', sourceId: it.id, createdById: sale.createdById };
      try { await prisma.financialEntry.create({ data }); } catch (e) { if (e.code !== 'P2002') throw e; }
    }
    if (it.sellerBarberId && it.commissionBps > 0 && it.totalCents > 0) {
      const pct = (it.commissionBps / 100).toLocaleString('pt-BR');
      const data = { saleItemId: it.id, barberId: it.sellerBarberId, date: sale.date, baseCents: it.totalCents, commissionCents: Math.round((it.totalCents * it.commissionBps) / 10000), rule: `Venda: ${pct}% de ${brl(it.totalCents)}` };
      try { await prisma.commission.create({ data }); } catch (e) { if (e.code !== 'P2002') throw e; }
    }
  }
}

export const serializeSale = (s) => s && ({
  id: s.id, number: s.number, method: s.method, total: s.totalCents / 100, date: s.date,
  items: s.items.sort((a, b) => a.sortOrder - b.sortOrder).map((i) => ({
    id: i.id, kind: i.kind.toLowerCase(), description: i.description, qty: i.qty, unitPrice: i.unitPriceCents / 100, total: i.totalCents / 100,
    sellerBarberId: i.sellerBarberId, commissionPct: i.commissionBps / 100,
  })),
});

// Catálogo da comanda: serviços ativos, produtos à venda (com estoque por tamanho e cor) e a equipe (quem vendeu).
export async function comandaCatalog() {
  const [services, products, barbers] = await Promise.all([
    prisma.service.findMany({ where: { active: true, kids: false }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.product.findMany({ where: { status: { not: 'ARCHIVED' } }, include: { variants: { where: { active: true }, orderBy: [{ size: 'asc' }, { color: 'asc' }] } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.barber.findMany({ where: { removedAt: null, active: true }, orderBy: { name: 'asc' } }),
  ]);
  return {
    services: services.map((s) => ({ id: s.id, name: s.name, price: s.priceCents / 100 })),
    products: products.filter((p) => p.variants.length).map((p) => ({
      id: p.id, name: p.name, category: p.category, price: (p.promoPriceCents ?? p.priceCents) / 100,
      variants: p.variants.map((v) => ({ id: v.id, size: v.size, color: v.color, stock: v.stock })),
    })),
    barbers: barbers.map((b) => ({ id: b.id, name: b.name })),
  };
}
