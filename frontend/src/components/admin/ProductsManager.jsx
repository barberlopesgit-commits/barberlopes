import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, Pencil, Plus, Shirt, Trash2, X } from 'lucide-react';
import { adminProductsApi, errorMessage } from '../../services/api';
import { saveWithImages } from '../../services/upload';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useContent } from '../../context/ContentContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { checkImage, IMAGE_TYPES, useFilePreview } from '../ui/ImageInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import { formatPrice, parsePrice } from './MenuManager';

const STATUS = { active: ['À venda', 'border-green-600/60 text-green-400'], inactive: ['Fora do site', 'border-zinc-600 text-zinc-400'], archived: ['Arquivado', 'border-zinc-700 text-zinc-500'] };
const MAX_IMAGES = 8;
let seq = 0;
const key = () => `k${++seq}`;

function Thumb({ img }) {
  const preview = useFilePreview(img.file);
  return <img src={preview || img.thumbUrl} alt="" className="h-24 w-24 rounded object-cover" />;
}

function ProductModal({ product, categories, onClose, onSaved }) {
  const editing = !!product?.id;
  const [form, setForm] = useState({
    name: product?.name ?? '', category: product?.category ?? '', description: product?.description ?? '',
    price: product ? formatPrice(product.price) : '', promoPrice: product?.promoPrice != null ? formatPrice(product.promoPrice) : '',
    status: product?.status ?? 'inactive',
  });
  const [images, setImages] = useState(() => (product?.images ?? []).map((i) => ({ ...i, key: key() })));
  const [rows, setRows] = useState(() => (product?.variants ?? [{ size: '', color: '', sku: '', stock: 0, active: true }])
    .map((v) => ({ ...v, sku: v.sku ?? '', baseStock: v.id ? v.stock : undefined, key: key() })));
  const [grid, setGrid] = useState({ sizes: '', colors: '' });
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setRow = (k, p) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...p } : r)));

  const addFiles = (e) => {
    const files = [...(e.target.files || [])]; e.target.value = '';
    const ok = files.filter((f) => !checkImage(f));
    if (ok.length < files.length) setError(checkImage(files.find((f) => checkImage(f))));
    setImages((xs) => [...xs, ...ok.map((file) => ({ file, key: key() }))].slice(0, MAX_IMAGES));
    if (images.length + ok.length > MAX_IMAGES) setError(`No máximo ${MAX_IMAGES} fotos por produto.`);
  };
  const moveImg = (i, d) => setImages((xs) => { const n = [...xs]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  // Gera as combinações de tamanhos x cores que ainda não existem na lista.
  const generate = () => {
    const sizes = grid.sizes.split(',').map((s) => s.trim()).filter(Boolean);
    const colors = grid.colors.split(',').map((s) => s.trim()).filter(Boolean);
    if (!sizes.length || !colors.length) { setError('Informe tamanhos e cores separados por vírgula.'); return; }
    const exists = (s, c) => rows.some((r) => r.size.toLowerCase() === s.toLowerCase() && r.color.toLowerCase() === c.toLowerCase());
    const fresh = sizes.flatMap((s) => colors.filter((c) => !exists(s, c)).map((c) => ({ size: s, color: c, sku: '', stock: 0, active: true, key: key() })));
    setRows((rs) => [...rs.filter((r) => r.id || r.size || r.color), ...fresh]);
    setGrid({ sizes: '', colors: '' }); setError('');
  };

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    const price = parsePrice(form.price);
    const promo = form.promoPrice.trim() ? parsePrice(form.promoPrice) : null;
    if (!Number.isFinite(price)) { setError('Informe um preço válido, ex.: 89,90.'); return; }
    if (promo != null && !(Number.isFinite(promo) && promo < price)) { setError('O preço promocional precisa ser menor que o preço normal.'); return; }
    if (rows.some((r) => !r.size.trim() || !r.color.trim())) { setError('Preencha tamanho e cor em todas as variações (ou remova as linhas vazias).'); return; }
    setBusy(true); setError('');
    try {
      const data = {
        name: form.name.trim(), category: form.category.trim(), description: form.description.trim(), price, promoPrice: promo, status: form.status,
        variants: rows.map(({ id, size, color, sku, stock, baseStock, active }) => ({ ...(id && { id, baseStock }), size: size.trim(), color: color.trim(), sku: sku.trim() || null, stock: Number(stock) || 0, active })),
      };
      const saved = await saveWithImages({
        images, purpose: 'product',
        onProgress: (done, total, p) => setProgress(`Enviando foto ${done + 1} de ${total} (${p}%)`),
        save: (imageIds) => { setProgress('Salvando...'); return editing ? adminProductsApi.update(product.id, { ...data, imageIds }) : adminProductsApi.create({ ...data, imageIds }); },
      });
      onSaved(saved, editing);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); setProgress(''); }
  };

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar produto' : 'Novo produto'} busy={busy} size="max-w-3xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="product-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />{progress || 'Salvando...'}</> : 'Salvar produto'}</button>
      </>}>
      <form id="product-form" onSubmit={save} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="p-name">Nome</label><input id="p-name" className="input" required minLength={2} maxLength={100} value={form.name} onChange={set('name')} /></div>
          <div><label className="label" htmlFor="p-cat">Categoria</label><input id="p-cat" className="input" required minLength={2} maxLength={60} list="p-cats" value={form.category} onChange={set('category')} placeholder="Ex.: Camisetas" />
            <datalist id="p-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></div>
          <div><label className="label" htmlFor="p-price">Preço (R$)</label><input id="p-price" className="input" inputMode="decimal" required value={form.price} onChange={set('price')} placeholder="89,90" /></div>
          <div><label className="label" htmlFor="p-promo">Preço promocional (opcional)</label><input id="p-promo" className="input" inputMode="decimal" value={form.promoPrice} onChange={set('promoPrice')} placeholder="Ex.: 69,90" /></div>
        </div>
        <div><label className="label" htmlFor="p-desc">Descrição</label><textarea id="p-desc" className="input" rows={3} maxLength={3000} value={form.description} onChange={set('description')} /></div>
        <div><label className="label" htmlFor="p-status">Situação</label>
          <select id="p-status" className="input" value={form.status} onChange={set('status')}>
            <option value="active">À venda no site</option><option value="inactive">Fora do site (rascunho ou pausado)</option><option value="archived">Arquivado</option>
          </select></div>

        <fieldset>
          <legend className="label">Fotos ({images.length}/{MAX_IMAGES}) — a primeira é a principal</legend>
          <ul className="flex flex-wrap gap-3">
            {images.map((img, i) => (
              <li key={img.key} className="relative">
                <Thumb img={img} />
                {i === 0 && <span className="absolute left-1 top-1 rounded bg-gold px-1 text-[10px] font-bold text-zinc-950">PRINCIPAL</span>}
                <div className="mt-1 flex justify-between">
                  <button type="button" disabled={i === 0 || busy} onClick={() => moveImg(i, -1)} aria-label="Mover foto para a esquerda" className="text-zinc-400 hover:text-gold disabled:opacity-30"><ArrowLeft className="h-4 w-4" /></button>
                  <button type="button" disabled={busy} onClick={() => setImages((xs) => xs.filter((x) => x.key !== img.key))} aria-label="Remover foto" className="text-zinc-400 hover:text-red-400"><X className="h-4 w-4" /></button>
                  <button type="button" disabled={i === images.length - 1 || busy} onClick={() => moveImg(i, 1)} aria-label="Mover foto para a direita" className="text-zinc-400 hover:text-gold disabled:opacity-30"><ArrowRight className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
            {images.length < MAX_IMAGES && (
              <li><label className={`flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded border border-dashed border-zinc-600 text-xs text-zinc-400 hover:border-gold ${busy ? 'pointer-events-none opacity-40' : ''}`}>
                <ImagePlus className="h-6 w-6" />Adicionar<input type="file" multiple accept={IMAGE_TYPES.join(',')} className="sr-only" onChange={addFiles} disabled={busy} /></label></li>
            )}
          </ul>
          <p className="mt-1 text-xs text-zinc-500">Fotos novas e removidas só valem quando você salvar.</p>
        </fieldset>

        <fieldset>
          <legend className="label">Variações e estoque</legend>
          <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-zinc-800 p-3 text-sm">
            <div><label className="label" htmlFor="g-sizes">Tamanhos</label><input id="g-sizes" className="input !py-1.5" value={grid.sizes} onChange={(e) => setGrid({ ...grid, sizes: e.target.value })} placeholder="P, M, G, GG" /></div>
            <div><label className="label" htmlFor="g-colors">Cores</label><input id="g-colors" className="input !py-1.5" value={grid.colors} onChange={(e) => setGrid({ ...grid, colors: e.target.value })} placeholder="Preta, Branca" /></div>
            <button type="button" className="btn-outline !py-1.5 text-sm" onClick={generate}>Gerar combinações</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="text-left text-zinc-400"><th className="pb-2 font-normal">Tamanho</th><th className="pb-2 font-normal">Cor</th><th className="pb-2 font-normal">SKU (opcional)</th><th className="pb-2 font-normal">Estoque</th><th className="pb-2 font-normal">Ativa</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className="py-1 pr-2"><input aria-label="Tamanho" className="input !py-1.5" maxLength={20} value={r.size} onChange={(e) => setRow(r.key, { size: e.target.value })} /></td>
                    <td className="py-1 pr-2"><input aria-label="Cor" className="input !py-1.5" maxLength={30} value={r.color} onChange={(e) => setRow(r.key, { color: e.target.value })} /></td>
                    <td className="py-1 pr-2"><input aria-label="SKU" className="input !py-1.5" maxLength={40} value={r.sku} onChange={(e) => setRow(r.key, { sku: e.target.value })} /></td>
                    <td className="py-1 pr-2"><input aria-label="Estoque" type="number" min={0} max={100000} className="input !w-24 !py-1.5" value={r.stock} onChange={(e) => setRow(r.key, { stock: e.target.value === '' ? '' : Math.max(0, Math.floor(Number(e.target.value))) })} /></td>
                    <td className="py-1 pr-2 text-center"><input aria-label="Variação ativa" type="checkbox" checked={r.active} onChange={(e) => setRow(r.key, { active: e.target.checked })} /></td>
                    <td className="py-1"><button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} disabled={rows.length === 1} aria-label="Remover variação" className="text-zinc-500 hover:text-red-400 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="mt-2 flex items-center gap-1 text-sm text-gold hover:underline" onClick={() => setRows((rs) => [...rs, { size: '', color: '', sku: '', stock: 0, active: true, key: key() }])}><Plus className="h-4 w-4" />Adicionar variação</button>
          <p className="mt-1 text-xs text-zinc-500">Variação que já foi vendida não é apagada ao remover: ela é desativada, para manter o histórico dos pedidos.</p>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function ProductsManager() {
  const toast = useToast();
  const { store: publicStore } = useContent();
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [showArchived, setShowArchived] = useState(false);
  const [modal, setModal] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    try { setList(await adminProductsApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const refresh = async () => { await load(); publicStore.reload(); };
  const categories = useMemo(() => [...new Set(list.map((p) => p.category))].sort(), [list]);
  const shown = list.filter((p) => showArchived || p.status !== 'archived');

  if (state === 'loading') return <LoadingBlock label="Carregando produtos..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os produtos." onRetry={load} />;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Loja de roupas</h2>
          <p className="mt-1 text-sm text-zinc-400">Produtos “à venda” com alguma variação ativa aparecem no site. Fotos e preços mudam na hora.</p>
        </div>
        <button className="btn-gold !py-2" onClick={() => setModal({})}><Plus className="h-4 w-4" />Novo produto</button>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-zinc-400"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Mostrar arquivados</label>
      {!shown.length && <div className="panel mt-4 text-zinc-400">Nenhum produto cadastrado.</div>}
      <ul className="mt-4 space-y-3">
        {shown.map((p) => (
          <li key={p.id} className="panel flex flex-wrap items-center gap-4 !py-3">
            {p.images[0] ? <img src={p.images[0].thumbUrl} alt="" className="h-16 w-16 rounded object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded bg-zinc-900"><Shirt className="h-6 w-6 text-zinc-700" /></div>}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{p.name} <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span></p>
              <p className="text-sm text-zinc-400">{p.category} · {p.promoPrice != null ? <><s>{brl(p.price)}</s> {brl(p.promoPrice)}</> : brl(p.price)} · {p.variants.filter((v) => v.active).length} variação(ões) · estoque {p.totalStock}{p.totalStock === 0 && <span className="ml-1 text-red-400">(esgotado)</span>}</p>
            </div>
            <div className="flex gap-2">
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setModal(p)}><Pencil className="h-4 w-4" />Editar</button>
              <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setRemoving(p)} aria-label={`Excluir ${p.name}`}><Trash2 className="h-4 w-4" /></button>
            </div>
          </li>
        ))}
      </ul>
      {modal && <ProductModal key={modal.id ?? 'novo'} product={modal.id ? modal : null} categories={categories} onClose={() => setModal(null)}
        onSaved={(_, editing) => { setModal(null); toast.success(editing ? 'Produto atualizado.' : 'Produto criado.'); refresh(); }} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Excluir produto?" confirmLabel="Excluir"
        message={removing ? `"${removing.name}" e as fotos dele serão apagados. Se já foi vendido, arquive em vez de excluir.` : ''}
        onConfirm={async () => { await adminProductsApi.remove(removing.id); toast.success('Produto excluído.'); await refresh(); }} />
    </div>
  );
}
