import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, ImagePlus, Pencil, Trash2, X } from 'lucide-react';
import { adminGalleryApi, errorMessage } from '../../services/api';
import { saveWithImage } from '../../services/upload';
import { useContent } from '../../context/ContentContext';
import { useToast } from '../../context/ToastContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import ImageInput, { checkImage, IMAGE_TYPES, useFilePreview } from '../ui/ImageInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

// Dois tipos de foto: trabalhos (cortes) e o ambiente (seção "Nosso espaço" da página inicial).
const KINDS = [['work', 'Trabalhos', 'Trabalhos recentes', 'Ex.: Degradê com risco'], ['space', 'Nosso espaço', 'Nosso espaço', 'Ex.: Salão com as cadeiras e o teto de luzes']];
const kindInfo = (k) => KINDS.find(([id]) => id === k) ?? KINDS[0];

function PendingPhoto({ item, onChange, onRemove, disabled, placeholder }) {
  const preview = useFilePreview(item.file);
  return (
    <li className="flex gap-3 rounded-lg border border-zinc-800 p-3">
      <img src={preview} alt="" className="h-20 w-20 shrink-0 rounded object-cover" />
      <div className="flex-1 space-y-2">
        <label className="label !mb-0" htmlFor={`alt-${item.key}`}>Descrição da foto</label>
        <input id={`alt-${item.key}`} className="input !py-2" maxLength={120} value={item.alt} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange({ alt: e.target.value })} />
        {item.progress != null && <div className="h-1.5 rounded bg-zinc-800" role="progressbar" aria-valuenow={item.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Enviando ${item.file.name}`}><div className="h-1.5 rounded bg-gold transition-all" style={{ width: `${item.progress}%` }} /></div>}
        {item.error && <p role="alert" className="text-sm text-red-400">{item.error}</p>}
      </div>
      {!disabled && <button type="button" onClick={onRemove} aria-label="Tirar esta foto da lista" className="self-start text-zinc-500 hover:text-red-400"><X className="h-5 w-5" /></button>}
    </li>
  );
}

function AddPhotosModal({ open, onClose, onAdded, kind }) {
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
        const created = await saveWithImage({ file: it.file, purpose: 'gallery', onProgress: (p) => patch(it.key, { progress: p }), save: (assetId) => adminGalleryApi.create({ assetId, alt: it.alt.trim(), kind }) });
        ok++; onAdded(created);
        setItems((xs) => xs.filter((x) => x.key !== it.key)); // enviada: sai da lista
      } catch (err) { patch(it.key, { progress: null, error: errorMessage(err) }); }
    }
    setBusy(false);
    if (ok && ok === items.length) { setItems([]); onClose(ok); }
    else if (ok) setError(`${ok} foto(s) enviada(s). As que falharam continuam na lista para tentar de novo.`);
  };
  return (
    <Modal open={open} onClose={close} title={`Adicionar fotos em "${kindInfo(kind)[1]}"`} busy={busy} size="max-w-2xl"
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
        <ul className="space-y-2">{items.map((it) => <PendingPhoto key={it.key} item={it} disabled={busy} placeholder={kindInfo(kind)[3]} onChange={(p) => patch(it.key, p)} onRemove={() => setItems((xs) => xs.filter((x) => x.key !== it.key))} />)}</ul>
        {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
      </div>
    </Modal>
  );
}

function EditPhotoModal({ item, onClose, onSaved }) {
  const [alt, setAlt] = useState(item?.alt ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [kind, setKind] = useState(item?.kind ?? 'work');
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const data = { alt: alt.trim(), active, kind };
      const updated = await saveWithImage({ file, purpose: 'gallery', onProgress: setProgress, save: (assetId) => adminGalleryApi.update(item.id, { ...data, ...(assetId && { assetId }) }) });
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
        <div><label className="label" htmlFor="ep-kind">Seção</label><select id="ep-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Mostrar no site</label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function GalleryManager() {
  const toast = useToast();
  const { gallery: publicGallery } = useContent();
  const [items, setItems] = useState([]);
  const [state, setState] = useState('loading');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [moving, setMoving] = useState(false);
  const [kind, setKind] = useState('work');
  const shown = items.filter((g) => (g.kind ?? 'work') === kind);

  const load = useCallback(async () => {
    setState('loading');
    try { setItems(await adminGalleryApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (state === 'ready') publicGallery.reload(); }, [items]); // eslint-disable-line react-hooks/exhaustive-deps -- atualiza o site após cada mudança

  // Troca de lugar dentro da aba aberta, mantendo a lista completa (o servidor recebe a ordem de todas as fotos).
  const move = async (index, dir) => {
    if (moving) return;
    const [a, b] = [items.indexOf(shown[index]), items.indexOf(shown[index + dir])];
    const next = [...items];
    [next[a], next[b]] = [next[b], next[a]];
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
          <h2 className="text-xl font-semibold">Galeria</h2>
          <p className="mt-1 text-sm text-zinc-400">Fotos da página inicial, na ordem abaixo: <strong>Trabalhos recentes</strong> (cortes) e <strong>Nosso espaço</strong> (o ambiente). As mudanças valem na hora.</p>
        </div>
        <button className="btn-gold !py-2" onClick={() => setAdding(true)}><ImagePlus className="h-4 w-4" />Adicionar fotos</button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Seção da galeria">
        {KINDS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={kind === id} onClick={() => setKind(id)}
            className={`rounded-full border px-3 py-1.5 text-sm ${kind === id ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>
            {label} ({items.filter((g) => (g.kind ?? 'work') === id).length})
          </button>
        ))}
      </div>
      {!shown.length && <div className="panel mt-4 text-zinc-400">{kind === 'space' ? 'Nenhuma foto do ambiente cadastrada: o site mostra as fotos padrão do espaço. Ao adicionar a primeira, passam a valer só as suas.' : 'Nenhuma foto ainda. Enquanto estiver vazia, a seção "Trabalhos recentes" não aparece no site.'}</div>}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((g, i) => (
          <li key={g.id} className={`panel overflow-hidden !p-0 ${g.active ? '' : 'opacity-60'}`}>
            <img src={g.image.thumbUrl} alt={g.alt} loading="lazy" className="aspect-square w-full object-cover" />
            <div className="space-y-3 p-4">
              <p className="text-sm">{g.alt}{!g.active && <span className="ml-2 inline-flex items-center gap-1 text-xs text-zinc-500"><EyeOff className="h-3 w-3" />oculta</span>}</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={i === 0 || moving} onClick={() => move(i, -1)} aria-label={`Mover "${g.alt}" para antes`}><ArrowUp className="h-4 w-4" /></button>
                <button className="btn-outline !px-2 !py-1.5 text-sm" disabled={i === shown.length - 1 || moving} onClick={() => move(i, 1)} aria-label={`Mover "${g.alt}" para depois`}><ArrowDown className="h-4 w-4" /></button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setEditing(g)}><Pencil className="h-4 w-4" />Editar</button>
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setRemoving(g)}><Trash2 className="h-4 w-4" />Excluir</button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <AddPhotosModal kind={kind} open={adding} onClose={(n) => { setAdding(false); if (n) toast.success(`${n} foto(s) adicionada(s) à galeria.`); }} onAdded={(g) => setItems((xs) => [...xs, g])} />
      {editing && <EditPhotoModal key={editing.id} item={editing} onClose={() => setEditing(null)}
        onSaved={(g) => { setItems((xs) => xs.map((x) => (x.id === g.id ? g : x))); setEditing(null); toast.success('Foto atualizada.'); }} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Excluir foto?" confirmLabel="Excluir"
        message={removing ? `"${removing.alt}" sai do site e a imagem é apagada do armazenamento.` : ''}
        onConfirm={async () => { await adminGalleryApi.remove(removing.id); setItems((xs) => xs.filter((x) => x.id !== removing.id)); toast.success('Foto excluída.'); }} />
    </div>
  );
}
