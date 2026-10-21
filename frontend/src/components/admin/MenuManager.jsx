import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, Pencil, Plus, Trash2, UtensilsCrossed } from 'lucide-react';
import { adminMenuApi, errorMessage } from '../../services/api';
import { saveWithImage } from '../../services/upload';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useContent } from '../../context/ContentContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import ImageInput from '../ui/ImageInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

// "12,50", "12.50" ou "1.234,50" -> número (o backend converte para centavos e valida de novo).
// Com vírgula, o ponto é separador de milhar; sem vírgula, o ponto é o decimal.
export const parsePrice = (s) => {
  const t = String(s).trim().replace(/^R\$\s*/, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(t)) return NaN;
  const thousands = t.includes(',') || /\.\d{3}(\.|$)/.test(t); // "1.234" é mil duzentos e trinta e quatro, não 1,234
  return Number(thousands ? t.replace(/\./g, '').replace(',', '.') : t);
};
export const formatPrice = (n) => n.toFixed(2).replace('.', ',');

function ItemModal({ item, categories, defaultCategory, onClose, onSaved }) {
  const editing = !!item?.id;
  const [form, setForm] = useState({
    name: item?.name ?? '', description: item?.description ?? '', price: item ? formatPrice(item.price) : '',
    categoryId: item?.categoryId ?? defaultCategory, available: item?.available ?? true, active: item?.active ?? true,
  });
  const [file, setFile] = useState(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    const price = parsePrice(form.price);
    if (!Number.isFinite(price) || price < 0) { setError('Informe um preço válido, ex.: 12,50.'); return; }
    setBusy(true); setError('');
    try {
      const data = { ...form, name: form.name.trim(), description: form.description.trim(), price };
      const saved = await saveWithImage({
        file, purpose: 'menu', onProgress: setProgress,
        save: (imageId) => {
          const img = imageId ? { imageId } : removeImage ? { imageId: null } : {};
          return editing ? adminMenuApi.updateItem(item.id, { ...data, ...img }) : adminMenuApi.createItem({ ...data, ...img });
        },
      });
      onSaved(saved, editing);
    } catch (err) { setError(errorMessage(err)); setProgress(null); }
    finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar item do cardápio' : 'Novo item do cardápio'} busy={busy} size="max-w-xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="menu-item" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />{progress != null && progress < 100 ? `Enviando ${progress}%` : 'Salvando...'}</> : 'Salvar'}</button>
      </>}>
      <form id="menu-item" onSubmit={save} className="space-y-4">
        <ImageInput label="Foto (opcional)" current={removeImage ? null : item?.image} file={file} onFileChange={(f) => { setFile(f); if (f) setRemoveImage(false); }} progress={progress} disabled={busy} onError={setError} />
        {item?.image && !file && (
          <label className="flex items-center gap-2 text-sm text-zinc-400"><input type="checkbox" checked={removeImage} onChange={(e) => setRemoveImage(e.target.checked)} disabled={busy} />Remover a foto atual</label>
        )}
        <div><label className="label" htmlFor="mi-name">Nome</label><input id="mi-name" className="input" required minLength={2} maxLength={80} value={form.name} onChange={set('name')} placeholder="Ex.: Espetinho de carne" /></div>
        <div><label className="label" htmlFor="mi-desc">Descrição (opcional)</label><textarea id="mi-desc" className="input" rows={2} maxLength={300} value={form.description} onChange={set('description')} /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="mi-price">Preço (R$)</label><input id="mi-price" className="input" inputMode="decimal" required value={form.price} onChange={set('price')} placeholder="12,50" /></div>
          <div><label className="label" htmlFor="mi-cat">Categoria</label>
            <select id="mi-cat" className="input" value={form.categoryId} onChange={set('categoryId')}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.available} onChange={set('available')} />Disponível (desmarcado: aparece como “indisponível no momento”)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.active} onChange={set('active')} />Mostrar no site</label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

function CategoryModal({ category, onClose, onSaved }) {
  const [name, setName] = useState(category?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { onSaved(category?.id ? await adminMenuApi.updateCategory(category.id, { name: name.trim() }) : await adminMenuApi.createCategory(name.trim()), !!category?.id); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={category?.id ? 'Renomear categoria' : 'Nova categoria'} busy={busy} size="max-w-md"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="menu-cat" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Salvar'}</button>
      </>}>
      <form id="menu-cat" onSubmit={save} className="space-y-3">
        <div><label className="label" htmlFor="mc-name">Nome da categoria</label><input id="mc-name" className="input" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Espetinhos, Bebidas" autoFocus /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function MenuManager() {
  const toast = useToast();
  const { menu: publicMenu } = useContent();
  const [cats, setCats] = useState([]);
  const [state, setState] = useState('loading');
  const [itemModal, setItemModal] = useState(null); // { item?, categoryId }
  const [catModal, setCatModal] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind: 'item'|'category', target }
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setCats(await adminMenuApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Depois de cada mudança: recarrega daqui e atualiza o site (cabeçalho e página inicial).
  const refresh = async () => { await load(); publicMenu.reload(); };
  const run = async (fn, ok) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await refresh(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setBusy(false); }
  };
  const swap = (list, i, dir) => { const next = list.map((x) => x.id); [next[i], next[i + dir]] = [next[i + dir], next[i]]; return next; };

  if (state === 'loading') return <LoadingBlock label="Carregando cardápio..." lines={4} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar o cardápio." onRetry={load} />;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Cardápio</h2>
          <p className="mt-1 text-sm text-zinc-400">Categorias e itens aparecem no site na ordem abaixo. Categoria sem itens visíveis não aparece.</p>
        </div>
        <button className="btn-gold !py-2" onClick={() => setCatModal({})}><Plus className="h-4 w-4" />Nova categoria</button>
      </div>
      {!cats.length && <div className="panel mt-4 text-zinc-400">Comece criando uma categoria (ex.: Espetinhos, Bebidas) e depois adicione os itens.</div>}

      <div className="mt-4 space-y-6">
        {cats.map((c, ci) => (
          <section key={c.id} className="panel" aria-label={`Categoria ${c.name}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 text-lg font-semibold">{c.name}{!c.active && <span className="inline-flex items-center gap-1 text-xs font-normal text-zinc-500"><EyeOff className="h-3 w-3" />oculta</span>}</h3>
              <div className="flex flex-wrap gap-2">
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={ci === 0 || busy} onClick={() => run(() => adminMenuApi.orderCategories(swap(cats, ci, -1)))} aria-label={`Subir categoria ${c.name}`}><ArrowUp className="h-4 w-4" /></button>
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={ci === cats.length - 1 || busy} onClick={() => run(() => adminMenuApi.orderCategories(swap(cats, ci, 1)))} aria-label={`Descer categoria ${c.name}`}><ArrowDown className="h-4 w-4" /></button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={busy} onClick={() => run(() => adminMenuApi.updateCategory(c.id, { active: !c.active }), c.active ? 'Categoria oculta no site.' : 'Categoria visível no site.')}>{c.active ? 'Ocultar' : 'Mostrar'}</button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setCatModal(c)}><Pencil className="h-4 w-4" />Renomear</button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setConfirm({ kind: 'category', target: c })}><Trash2 className="h-4 w-4" />Excluir</button>
              </div>
            </div>
            <ul className="mt-4 divide-y divide-zinc-800">
              {c.items.map((i, ii) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                  {i.image ? <img src={i.image.thumbUrl} alt="" className="h-14 w-14 rounded object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded bg-zinc-900"><UtensilsCrossed className="h-5 w-5 text-zinc-700" /></div>}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{i.name} <span className="ml-2 text-gold">{brl(i.price)}</span></p>
                    <p className="text-xs text-zinc-500">{[!i.available && 'Indisponível', !i.active && 'Oculto no site'].filter(Boolean).join(' · ') || 'No site'}</p>
                  </div>
                  <label className="flex items-center gap-1 text-sm text-zinc-400"><input type="checkbox" checked={i.available} disabled={busy} onChange={() => run(() => adminMenuApi.updateItem(i.id, { available: !i.available }), i.available ? `${i.name}: indisponível.` : `${i.name}: disponível.`)} />Disponível</label>
                  <div className="flex gap-2">
                    <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={ii === 0 || busy} onClick={() => run(() => adminMenuApi.orderItems(c.id, swap(c.items, ii, -1)))} aria-label={`Subir ${i.name}`}><ArrowUp className="h-4 w-4" /></button>
                    <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={ii === c.items.length - 1 || busy} onClick={() => run(() => adminMenuApi.orderItems(c.id, swap(c.items, ii, 1)))} aria-label={`Descer ${i.name}`}><ArrowDown className="h-4 w-4" /></button>
                    <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setItemModal({ item: i })}><Pencil className="h-4 w-4" />Editar</button>
                    <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setConfirm({ kind: 'item', target: i })} aria-label={`Excluir ${i.name}`}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </li>
              ))}
            </ul>
            <button className="mt-2 flex items-center gap-1 text-sm text-gold hover:underline" onClick={() => setItemModal({ categoryId: c.id })}><Plus className="h-4 w-4" />Adicionar item em {c.name}</button>
          </section>
        ))}
      </div>

      {itemModal && <ItemModal item={itemModal.item} defaultCategory={itemModal.categoryId} categories={cats} onClose={() => setItemModal(null)}
        onSaved={(_, editing) => { setItemModal(null); toast.success(editing ? 'Item atualizado.' : 'Item adicionado.'); refresh(); }} />}
      {catModal && <CategoryModal category={catModal} onClose={() => setCatModal(null)}
        onSaved={(_, editing) => { setCatModal(null); toast.success(editing ? 'Categoria renomeada.' : 'Categoria criada.'); refresh(); }} />}
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} danger confirmLabel="Excluir"
        title={confirm?.kind === 'category' ? 'Excluir categoria?' : 'Excluir item?'}
        message={confirm?.kind === 'category'
          ? (confirm.target.items.length ? `"${confirm.target.name}" ainda tem ${confirm.target.items.length} item(ns). Mova ou exclua os itens antes.` : `A categoria "${confirm.target.name}" será apagada.`)
          : confirm ? `"${confirm.target.name}" sai do cardápio e a foto é apagada do armazenamento.` : ''}
        onConfirm={async () => {
          if (confirm.kind === 'category') await adminMenuApi.removeCategory(confirm.target.id);
          else await adminMenuApi.removeItem(confirm.target.id);
          toast.success(confirm.kind === 'category' ? 'Categoria excluída.' : 'Item excluído.');
          await refresh();
        }} />
    </div>
  );
}
