import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, ImagePlus, Pencil, Trash2, X } from 'lucide-react';
import { adminGalleryApi, errorMessage, mediaApi } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import ImageInput, { checkImage, IMAGE_TYPES, useFilePreview } from '../ui/ImageInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

// Envia a imagem e cria/atualiza o item. Se a gravação do item falhar, a imagem recém-enviada é apagada
// (e, se nem isso der, a rotina de órfãos do servidor remove depois de 1h).
async function uploadThen(file, onProgress, save) {
  const asset = await mediaApi.upload(file, 'gallery', onProgress);
  try { return await save(asset); }
  catch (err) { mediaApi.remove(asset.id).catch(() => {}); throw err; }
}

function PendingPhoto({ item, onChange, onRemove, disabled }) {
  const preview = useFilePreview(item.file);
  return (
    <li className="flex gap-3 rounded-lg border border-zinc-800 p-3">
      <img src={preview} alt="" className="h-20 w-20 shrink-0 rounded object-cover" />
      <div className="flex-1 space-y-2">
        <label className="label !mb-0" htmlFor={`alt-${item.key}`}>Descrição da foto</label>
        <input id={`alt-${item.key}`} className="input !py-2" maxLength={120} value={item.alt} disabled={disabled} placeholder="Ex.: Degradê com risco" onChange={(e) => onChange({ alt: e.target.value })} />
        {item.progress != null && <div className="h-1.5 rounded bg-zinc-800" role="progressbar" aria-valuenow={item.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Enviando ${item.file.name}`}><div className="h-1.5 rounded bg-gold transition-all" style={{ width: `${item.progress}%` }} /></div>}
        {item.error && <p role="alert" className="text-sm text-red-400">{item.error}</p>}
      </div>
      {!disabled && <button type="button" onClick={onRemove} aria-label="Tirar esta foto da lista" className="self-start text-zinc-500 hover:text-red-400"><X className="h-5 w-5" /></button>}
    </li>
  );
}

function AddPhotosModal({ open, onClose, onAdded }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busy) { setItems([]); setError(''); onClose(); } };
  const pick = (e) => {
    const files = [...(e.target.files || [])]; e.target.value = '';
    const bad = files.map((f) => [f, checkImage(f)]).filter(([, err]) => err);
    setError(bad.length ? `${bad.length} arquivo(s) ignorado(s): ${bad[0][1]}` : '');
    setItems((xs) => [...xs, ...files.filter((f) => !checkImage(f)).map((file) => ({ key: `${file.name}-${file.lastModified}-${Math.random()}`, file, alt: '', progress: null, error: '' }))]);
  };
  const patch = (key, p) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const send = async () => {
    if (busy) return;
    const missing = items.filter((x) => x.alt.trim().length < 2);
    if (missing.length) { setError('Escreva uma descrição curta para cada foto (ajuda quem usa leitor de tela).'); return; }
    setBusy(true); setError('');
    let ok = 0;
    for (const it of items) {
      try {
        patch(it.key, { progress: 0, error: '' });
        const created = await uploadThen(it.file, (p) => patch(it.key, { progress: p }), (asset) => adminGalleryApi.create({ assetId: asset.id, alt: it.alt.trim() }));
        ok++; onAdded(created);
        setItems((xs) => xs.filter((x) => x.key !== it.key)); // enviada: sai da lista
      } catch (err) { patch(it.key, { progress: null, error: errorMessage(err) }); }
    }
    setBusy(false);
    if (ok && ok === items.length) { setItems([]); onClose(ok); }
    else if (ok) setError(`${ok} foto(s) enviada(s). As que falharam continuam na lista para tentar de novo.`);
  };
  return (
    <Modal open={open} onClose={close} title="Adicionar fotos à galeria" busy={busy} size="max-w-2xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={close} disabled={busy}>Voltar</button>
        <button type="button" className="btn-gold !py-2" onClick={send} disabled={busy || !items.length}>{busy ? <><Spinner />Enviando...</> : `Enviar ${items.length || ''} foto(s)`}</button>
      </>}>
      <div className="space-y-4">
        <label className={`btn-outline cursor-pointer !py-2 ${busy ? 'pointer-events-none opacity-40' : ''}`}>
          <ImagePlus className="h-4 w-4" />Escolher fotos do computador ou celular
          <input type="file" multiple accept={IMAGE_TYPES.join(',')} className="sr-only" onChange={pick} disabled={busy} />
        </label>
        {!items.length && <p className="text-sm text-zinc-500">Nenhuma foto escolhida. JPG, PNG ou WEBP até 5 MB cada.</p>}
        <ul className="space-y-2">{items.map((it) => <PendingPhoto key={it.key} item={it} disabled={busy} onChange={(p) => patch(it.key, p)} onRemove={() => setItems((xs) => xs.filter((x) => x.key !== it.key))} />)}</ul>
        {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
      </div>
    </Modal>
  );
}

function EditPhotoModal({ item, onClose, onSaved }) {
  const [alt, setAlt] = useState(item?.alt ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const data = { alt: alt.trim(), active };
      const updated = file
        ? await uploadThen(file, setProgress, (asset) => adminGalleryApi.update(item.id, { ...data, assetId: asset.id }))
        : await adminGalleryApi.update(item.id, data);
      onSaved(updated);
    } catch (err) { setError(errorMessage(err)); setProgress(null); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={!!item} onClose={onClose} title="Editar foto" busy={busy}
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="edit-photo" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />{progress != null && progress < 100 ? `Enviando ${progress}%` : 'Salvando...'}</> : 'Salvar'}</button>
      </>}>
      <form id="edit-photo" onSubmit={save} className="space-y-4">
        <ImageInput current={item?.image} file={file} onFileChange={setFile} progress={progress} disabled={busy} onError={setError} />
        <div><label className="label" htmlFor="ep-alt">Descrição da foto</label><input id="ep-alt" className="input" required minLength={2} maxLength={120} value={alt} onChange={(e) => setAlt(e.target.value)} /></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Mostrar no site</label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function GalleryManager() {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [state, setState] = useState('loading');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [moving, setMoving] = useState(false);

  const load = useCallback(async () => {
    setState('loading');
    try { setItems(await adminGalleryApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const move = async (index, dir) => {
    if (moving) return;
    const next = [...items];
    [next[index], next[index + dir]] = [next[index + dir], next[index]];
    setMoving(true);
    try { await adminGalleryApi.reorder(next.map((x) => x.id)); setItems(next); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setMoving(false); }
  };

  if (state === 'loading') return <LoadingBlock label="Carregando galeria..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar a galeria." onRetry={load} />;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Galeria “Trabalhos recentes”</h2>
          <p className="mt-1 text-sm text-zinc-400">Aparece na página inicial, na ordem abaixo. As mudanças valem na hora, sem republicar o site.</p>
        </div>
        <button className="btn-gold !py-2" onClick={() => setAdding(true)}><ImagePlus className="h-4 w-4" />Adicionar fotos</button>
      </div>

      {!items.length && <div className="panel mt-4 text-zinc-400">Nenhuma foto ainda. Enquanto a galeria estiver vazia, a seção não aparece no site.</div>}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((g, i) => (
          <li key={g.id} className={`panel overflow-hidden !p-0 ${g.active ? '' : 'opacity-60'}`}>
            <img src={g.image.thumbUrl} alt={g.alt} loading="lazy" className="aspect-square w-full object-cover" />
            <div className="space-y-3 p-4">
              <p className="text-sm">{g.alt}{!g.active && <span className="ml-2 inline-flex items-center gap-1 text-xs text-zinc-500"><EyeOff className="h-3 w-3" />oculta</span>}</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={i === 0 || moving} onClick={() => move(i, -1)} aria-label={`Mover "${g.alt}" para antes`}><ArrowUp className="h-4 w-4" /></button>
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={i === items.length - 1 || moving} onClick={() => move(i, 1)} aria-label={`Mover "${g.alt}" para depois`}><ArrowDown className="h-4 w-4" /></button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setEditing(g)}><Pencil className="h-4 w-4" />Editar</button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setRemoving(g)}><Trash2 className="h-4 w-4" />Excluir</button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <AddPhotosModal open={adding} onClose={(n) => { setAdding(false); if (n) toast.success(`${n} foto(s) adicionada(s) à galeria.`); }} onAdded={(g) => setItems((xs) => [...xs, g])} />
      {editing && <EditPhotoModal key={editing.id} item={editing} onClose={() => setEditing(null)}
        onSaved={(g) => { setItems((xs) => xs.map((x) => (x.id === g.id ? g : x))); setEditing(null); toast.success('Foto atualizada.'); }} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Excluir foto?" confirmLabel="Excluir"
        message={removing ? `"${removing.alt}" sai do site e a imagem é apagada do armazenamento.` : ''}
        onConfirm={async () => { await adminGalleryApi.remove(removing.id); setItems((xs) => xs.filter((x) => x.id !== removing.id)); toast.success('Foto excluída.'); }} />
    </div>
  );
}
