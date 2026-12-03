import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, CalendarDays, Eye, EyeOff, Mic2, Pencil, Plus, RotateCcw, Ticket, Trash2, UserPlus, Users } from 'lucide-react';
import { adminEventsApi, errorMessage } from '../../services/api';
import { saveWithImage } from '../../services/upload';
import { brl, formatDateBR, toISODate } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useContent } from '../../context/ContentContext';
import { useShop } from '../../context/ShopContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import ImageInput from '../ui/ImageInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import { formatPrice, parsePrice } from './MenuManager';
import EventRegistrations, { CounterRegistrationModal } from './EventRegistrations';

const STATUS = { draft: ['Rascunho', 'border-zinc-600 text-zinc-400'], published: ['Publicado', 'border-green-600/60 text-green-400'], archived: ['Arquivado', 'border-zinc-700 text-zinc-500'] };
const FILTERS = [
  ['upcoming', 'Próximos', (e, today) => e.date >= today && e.status !== 'archived'],
  ['past', 'Realizados', (e, today) => e.date < today && e.status !== 'archived'],
  ['archived', 'Arquivados', (e) => e.status === 'archived'],
  ['all', 'Todos', () => true],
];

function EventModal({ event, defaultLocation, onClose, onSaved }) {
  const editing = !!event?.id;
  const [form, setForm] = useState({
    title: event?.title ?? '', date: event?.date ?? '', startTime: event?.startTime ?? '20:00', endTime: event?.endTime ?? '',
    location: event?.location ?? defaultLocation ?? '', priceInfo: event?.priceInfo ?? '', lineup: (event?.lineup ?? []).join('\n'),
    description: event?.description ?? '', status: event?.status === 'published' ? 'published' : 'draft',
    registrationOpen: event?.registrationOpen ?? false, fee: event?.fee ? formatPrice(event.fee) : '', capacity: event?.capacity ?? '',
  });
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    const fee = form.fee.trim() ? parsePrice(form.fee) : 0;
    if (!Number.isFinite(fee) || fee < 0) { setError('Informe um valor de inscrição válido, ex.: 20,00 (ou deixe vazio para gratuita).'); return; }
    if (fee > 0 && fee < 5) { setError('Inscrição paga precisa ser de pelo menos R$ 5,00 (mínimo do meio de pagamento). Deixe vazio para gratuita.'); return; }
    setBusy(true); setError('');
    try {
      const data = {
        registrationOpen: form.registrationOpen, fee, capacity: form.capacity === '' ? null : Number(form.capacity),
        title: form.title.trim(), date: form.date, startTime: form.startTime, endTime: form.endTime || null,
        location: form.location.trim(), priceInfo: form.priceInfo.trim() || null, description: form.description.trim(),
        lineup: form.lineup.split('\n').map((l) => l.trim()).filter(Boolean),
        ...(event?.status !== 'archived' && { status: form.status }),
      };
      const saved = await saveWithImage({
        file, purpose: 'event', onProgress: setProgress,
        save: (posterId) => (editing ? adminEventsApi.update(event.id, { ...data, ...(posterId && { posterId }) }) : adminEventsApi.create({ ...data, ...(posterId && { posterId }) })),
      });
      onSaved(saved, editing);
    } catch (err) { setError(errorMessage(err)); setProgress(null); }
    finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar evento' : 'Novo evento'} busy={busy} size="max-w-2xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="event-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />{progress != null && progress < 100 ? `Enviando ${progress}%` : 'Salvando...'}</> : 'Salvar'}</button>
      </>}>
      <form id="event-form" onSubmit={save} className="space-y-4">
        <ImageInput label="Cartaz (opcional)" current={event?.poster} file={file} onFileChange={setFile} progress={progress} disabled={busy} onError={setError} />
        <div><label className="label" htmlFor="ev-title">Título</label><input id="ev-title" className="input" required minLength={3} maxLength={100} value={form.title} onChange={set('title')} placeholder="Ex.: Batalha de Rima Imperial – 3ª edição" /></div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><label className="label" htmlFor="ev-date">Data</label><input id="ev-date" type="date" className="input" required value={form.date} onChange={set('date')} /></div>
          <div><label className="label" htmlFor="ev-start">Início</label><input id="ev-start" type="time" className="input" required value={form.startTime} onChange={set('startTime')} /></div>
          <div><label className="label" htmlFor="ev-end">Término (opcional)</label><input id="ev-end" type="time" className="input" value={form.endTime} onChange={set('endTime')} /></div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="ev-loc">Local</label><input id="ev-loc" className="input" required minLength={2} maxLength={120} value={form.location} onChange={set('location')} /></div>
          <div><label className="label" htmlFor="ev-price">Entrada (opcional)</label><input id="ev-price" className="input" maxLength={80} value={form.priceInfo} onChange={set('priceInfo')} placeholder="Ex.: Entrada franca" /></div>
        </div>
        <div><label className="label" htmlFor="ev-lineup">Atrações (uma por linha)</label><textarea id="ev-lineup" className="input" rows={3} value={form.lineup} onChange={set('lineup')} placeholder={'MC Fulano\nDJ Ciclano'} /></div>
        <fieldset className="space-y-3 rounded-lg border border-zinc-800 p-4">
          <legend className="label !mb-0 px-1">Inscrições pelo site</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.registrationOpen} onChange={(e) => setForm({ ...form, registrationOpen: e.target.checked })} />Aceitar inscrições (ex.: MCs na batalha, vagas limitadas)</label>
          {form.registrationOpen && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label" htmlFor="ev-fee">Valor da inscrição (R$)</label><input id="ev-fee" className="input" inputMode="decimal" value={form.fee} onChange={set('fee')} placeholder="Vazio = gratuita" aria-describedby="ev-fee-hint" />
                <p id="ev-fee-hint" className="mt-1 text-xs text-zinc-500">Pago pelo site por Pix. Mínimo R$ 5,00.</p></div>
              <div><label className="label" htmlFor="ev-cap">Vagas</label><input id="ev-cap" type="number" min={Math.max(1, event?.seatsTaken ?? 1)} className="input" value={form.capacity} onChange={set('capacity')} placeholder="Vazio = sem limite" />
                {event?.seatsTaken > 0 && <p className="mt-1 text-xs text-zinc-500">{event.seatsTaken} já ocupada(s).</p>}</div>
            </div>
          )}
          <p className="text-xs text-zinc-500">O campo “Entrada” acima é só um texto informativo (ex.: entrada franca para o público). A inscrição tem valor e vagas controlados pelo sistema.</p>
        </fieldset>
        <div><label className="label" htmlFor="ev-desc">Descrição (opcional)</label><textarea id="ev-desc" className="input" rows={4} maxLength={2000} value={form.description} onChange={set('description')} /></div>
        {event?.status !== 'archived' && (
          <fieldset className="flex flex-wrap gap-4">
            <legend className="label">Situação</legend>
            <label className="flex items-center gap-2"><input type="radio" name="ev-status" checked={form.status === 'draft'} onChange={() => setForm({ ...form, status: 'draft' })} />Rascunho (não aparece no site)</label>
            <label className="flex items-center gap-2"><input type="radio" name="ev-status" checked={form.status === 'published'} onChange={() => setForm({ ...form, status: 'published' })} />Publicado</label>
          </fieldset>
        )}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function EventsManager() {
  const toast = useToast();
  const { shop } = useShop();
  const { events: publicEvents } = useContent();
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [filter, setFilter] = useState('upcoming');
  const [modal, setModal] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(null);
  const [registrations, setRegistrations] = useState(null);
  const [counter, setCounter] = useState(false); // inscrição feita e paga no balcão
  const today = toISODate(new Date());

  const load = useCallback(async () => {
    try { setList(await adminEventsApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const refresh = async () => { await load(); publicEvents.reload(); };
  const setStatus = async (e, status, ok) => {
    if (busy) return;
    setBusy(e.id);
    try { await adminEventsApi.update(e.id, { status }); toast.success(ok); await refresh(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setBusy(null); }
  };
  const shown = useMemo(() => {
    const test = FILTERS.find(([id]) => id === filter)[2];
    const rows = list.filter((e) => test(e, today));
    return filter === 'upcoming' ? [...rows].reverse() : rows; // próximos: do mais perto ao mais distante
  }, [list, filter, today]);

  if (state === 'loading') return <LoadingBlock label="Carregando eventos..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os eventos." onRetry={load} />;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Eventos</h2>
          <p className="mt-1 text-sm text-zinc-400">Só eventos publicados aparecem no site: os próximos em destaque e os já realizados em “Eventos anteriores”.</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <button className="btn-outline !py-2" onClick={() => setCounter(true)}><UserPlus className="h-4 w-4" />Inscrever no balcão</button>
          <button className="btn-gold !py-2" onClick={() => setModal({})}><Plus className="h-4 w-4" />Novo evento</button>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filtrar eventos">
        {FILTERS.map(([id, label, test]) => (
          <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}
            className={`rounded-full border px-3 py-1.5 text-sm ${filter === id ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>
            {label} ({list.filter((e) => test(e, today)).length})
          </button>
        ))}
      </div>

      {!shown.length && <div className="panel mt-4 text-zinc-400">Nenhum evento aqui.</div>}
      <ul className="mt-4 space-y-3">
        {shown.map((e) => (
          <li key={e.id} className="panel flex flex-wrap items-center gap-4 !py-3">
            {e.poster ? <img src={e.poster.thumbUrl} alt="" className="h-20 w-16 rounded object-cover" /> : <div className="flex h-20 w-16 items-center justify-center rounded bg-zinc-900"><Mic2 className="h-6 w-6 text-zinc-700" /></div>}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{e.title} <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs ${STATUS[e.status][1]}`}>{STATUS[e.status][0]}</span></p>
              <p className="flex items-center gap-1 text-sm text-zinc-400"><CalendarDays className="h-4 w-4" />{formatDateBR(e.date)}, {e.startTime}{e.endTime ? ` às ${e.endTime}` : ''} · {e.location}</p>
              {e.registrationOpen && <p className="flex items-center gap-1 text-sm text-zinc-400"><Ticket className="h-4 w-4" />Inscrição {e.fee > 0 ? brl(e.fee) : 'gratuita'} · {e.seatsTaken}{e.capacity != null ? `/${e.capacity}` : ''} vaga(s) ocupada(s)</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setModal(e)}><Pencil className="h-4 w-4" />Editar</button>
              {(e.registrationOpen || e.seatsTaken > 0 || e.status === 'published') && <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setRegistrations(e)}><Users className="h-4 w-4" />Inscritos</button>}
              {e.status === 'draft' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => setStatus(e, 'published', 'Evento publicado no site.')}>{busy === e.id ? <Spinner /> : <Eye className="h-4 w-4" />}Publicar</button>}
              {e.status === 'published' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => setStatus(e, 'draft', 'Evento retirado do site (voltou a rascunho).')}>{busy === e.id ? <Spinner /> : <EyeOff className="h-4 w-4" />}Despublicar</button>}
              {e.status !== 'archived' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => setStatus(e, 'archived', 'Evento arquivado.')}><Archive className="h-4 w-4" />Arquivar</button>}
              {e.status === 'archived' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => setStatus(e, 'draft', 'Evento restaurado como rascunho.')}><RotateCcw className="h-4 w-4" />Restaurar</button>}
              {e.status === 'draft' && <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setRemoving(e)} aria-label={`Excluir ${e.title}`}><Trash2 className="h-4 w-4" /></button>}
            </div>
          </li>
        ))}
      </ul>

      {modal && <EventModal event={modal.id ? modal : null} defaultLocation={shop?.address} onClose={() => setModal(null)}
        onSaved={(_, editing) => { setModal(null); toast.success(editing ? 'Evento atualizado.' : 'Evento criado.'); refresh(); }} />}
      {counter && <CounterRegistrationModal events={list.filter((e) => e.status === 'published' && e.date >= toISODate(new Date()))} onClose={() => setCounter(false)}
        onDone={(msg) => { toast.success(msg); setCounter(false); refresh(); }} />}
      {registrations && <EventRegistrations event={registrations} onClose={() => setRegistrations(null)} onChanged={refresh} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Excluir rascunho?" confirmLabel="Excluir"
        message={removing ? `"${removing.title}" será apagado de vez, junto com o cartaz.` : ''}
        onConfirm={async () => { await adminEventsApi.remove(removing.id); toast.success('Rascunho excluído.'); await refresh(); }} />
    </div>
  );
}
