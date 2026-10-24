import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarX, Plus, Trash2 } from 'lucide-react';
import { adminApi, errorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { useShop, DAYS } from '../../context/ShopContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import { toISODate } from '../../services/calendar';

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // segunda primeiro
const FULL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const brDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

function TimeSelect({ id, value, onChange, times, label }) {
  return (
    <select id={id} aria-label={label} className="input !w-auto !px-2 !py-2" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {times.map((t) => <option key={t}>{t}</option>)}
    </select>
  );
}

// Payload igual ao que o backend valida: dia fechado não leva horários; intervalo é opcional.
const toPayload = (d) => (d.open
  ? { weekday: d.weekday, open: true, openTime: d.openTime, closeTime: d.closeTime, breakStart: d.hasBreak ? d.breakStart : null, breakEnd: d.hasBreak ? d.breakEnd : null }
  : { weekday: d.weekday, open: false });
const fromApi = (d) => ({ openTime: '09:00', closeTime: '20:00', breakStart: '12:00', breakEnd: '13:00', ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)), hasBreak: !!d.breakStart });

function Conflicts({ items, onClose }) {
  if (!items?.length) return null;
  return (
    <div role="alert" className="panel mt-4 border-amber-600/60">
      <p className="flex items-center gap-2 font-semibold text-amber-300"><AlertTriangle className="h-5 w-5" />{items.length} agendamento(s) ficaram fora do novo horário</p>
      <p className="mt-1 text-sm text-zinc-400">Eles <strong>não</strong> foram cancelados. Fale com os clientes e, se preciso, cancele pela agenda do barbeiro.</p>
      <ul className="mt-3 space-y-1 text-sm">
        {items.slice(0, 20).map((c) => <li key={c.id}>{brDate(c.date)} às {c.time} · {c.clientName} · {c.services} · {c.barberName}</li>)}
      </ul>
      {items.length > 20 && <p className="mt-1 text-xs text-zinc-500">e mais {items.length - 20}...</p>}
      <button className="btn-outline mt-3 !py-2 text-sm" onClick={onClose}>Entendi</button>
    </div>
  );
}

function ExceptionModal({ open, onClose, onSaved, times }) {
  const empty = { date: '', closed: true, openTime: '09:00', closeTime: '13:00', hasBreak: false, breakStart: '12:00', breakEnd: '13:00', reason: '' };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const close = () => { setForm(empty); setError(''); onClose(); };
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!form.date) { setError('Escolha a data.'); return; }
    setBusy(true); setError('');
    try {
      const body = form.closed ? { closed: true, reason: form.reason.trim() || undefined }
        : { closed: false, openTime: form.openTime, closeTime: form.closeTime, breakStart: form.hasBreak ? form.breakStart : null, breakEnd: form.hasBreak ? form.breakEnd : null, reason: form.reason.trim() || undefined };
      const r = await adminApi.saveException(form.date, body);
      onSaved(r);
      close();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={close} title="Exceção no horário" busy={busy}
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={close} disabled={busy}>Voltar</button>
        <button type="submit" form="exc-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Salvar'}</button>
      </>}>
      <form id="exc-form" onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="ex-date">Data</label><input id="ex-date" type="date" className="input" min={toISODate(new Date())} value={form.date} onChange={(e) => set('date')(e.target.value)} required /></div>
        <fieldset className="space-y-2">
          <legend className="label">Neste dia a barbearia</legend>
          <label className="flex items-center gap-2"><input type="radio" name="ex-kind" checked={form.closed} onChange={() => set('closed')(true)} />fica fechada (feriado, folga)</label>
          <label className="flex items-center gap-2"><input type="radio" name="ex-kind" checked={!form.closed} onChange={() => set('closed')(false)} />abre em horário especial</label>
        </fieldset>
        {!form.closed && (
          <div className="space-y-3 rounded-lg border border-zinc-800 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <TimeSelect id="ex-open" label="Abre" value={form.openTime} onChange={set('openTime')} times={times} /> às
              <TimeSelect id="ex-close" label="Fecha" value={form.closeTime} onChange={set('closeTime')} times={times} />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.hasBreak} onChange={(e) => set('hasBreak')(e.target.checked)} />Tem intervalo</label>
            {form.hasBreak && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                Intervalo <TimeSelect id="ex-bs" label="Início do intervalo" value={form.breakStart} onChange={set('breakStart')} times={times} /> às
                <TimeSelect id="ex-be" label="Fim do intervalo" value={form.breakEnd} onChange={set('breakEnd')} times={times} />
              </div>
            )}
          </div>
        )}
        <div><label className="label" htmlFor="ex-reason">Motivo (aparece para o cliente)</label><input id="ex-reason" className="input" maxLength={80} value={form.reason} onChange={(e) => set('reason')(e.target.value)} placeholder="Ex.: Feriado de Natal" /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function ScheduleSettings() {
  const toast = useToast();
  const { reload: reloadShop } = useShop();
  const [state, setState] = useState('loading');
  const [unit, setUnit] = useState(5); // precisão do expediente (minutos)
  const [week, setWeek] = useState([]);
  const [saved, setSaved] = useState('');
  const [exceptions, setExceptions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflicts, setConflicts] = useState(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const s = await adminApi.schedule();
      const w = s.week.map(fromApi);
      setUnit(s.hoursUnitMinutes ?? 5); setWeek(w); setSaved(JSON.stringify(w.map(toPayload))); setExceptions(s.exceptions); setState('ready');
    } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const times = useMemo(() => { const out = []; for (let m = 5 * 60; m <= 24 * 60; m += unit) out.push(fromMin(m)); return out; }, [unit]);
  const dirty = state === 'ready' && JSON.stringify(week.map(toPayload)) !== saved;
  useEffect(() => { // avisa antes de sair da página com alterações não salvas
    if (!dirty) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const setDay = (weekday, patch) => setWeek((w) => w.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));
  const saveWeek = async () => {
    if (saving) return;
    setSaving(true); setError('');
    try {
      const r = await adminApi.saveWeek(week.map(toPayload));
      const w = r.week.map(fromApi);
      setWeek(w); setSaved(JSON.stringify(w.map(toPayload))); setConflicts(r.conflicts);
      toast.success('Horário da semana salvo.');
      reloadShop(); // atualiza o site (rodapé, agendamento) sem recarregar a página
    } catch (err) { setError(errorMessage(err)); }
    finally { setSaving(false); }
  };

  if (state === 'loading') return <LoadingBlock label="Carregando horários..." lines={7} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os horários." onRetry={load} />;

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-xl font-semibold">Horário da semana</h2>
        <p className="mt-1 text-sm text-zinc-400">A agenda oferece aos clientes só os horários em que o atendimento inteiro cabe dentro do expediente, sem invadir o intervalo nem outro cliente.</p>
        <div className="mt-4 space-y-2">
          {ORDER.map((i) => week[i]).map((d) => (
            <div key={d.weekday} className="panel flex flex-wrap items-center gap-x-4 gap-y-2 !py-3">
              <label className="flex w-32 items-center gap-2 font-semibold">
                <input type="checkbox" checked={d.open} onChange={(e) => setDay(d.weekday, { open: e.target.checked })} />{FULL[d.weekday]}
              </label>
              {d.open ? (
                <>
                  <div className="flex items-center gap-2 text-sm">
                    <TimeSelect id={`o${d.weekday}`} label={`${FULL[d.weekday]}: abre`} value={d.openTime} onChange={(v) => setDay(d.weekday, { openTime: v })} times={times} /> às
                    <TimeSelect id={`c${d.weekday}`} label={`${FULL[d.weekday]}: fecha`} value={d.closeTime} onChange={(v) => setDay(d.weekday, { closeTime: v })} times={times} />
                  </div>
                  <label className="flex items-center gap-2 text-sm text-zinc-400"><input type="checkbox" checked={d.hasBreak} onChange={(e) => setDay(d.weekday, { hasBreak: e.target.checked })} />Intervalo</label>
                  {d.hasBreak && (
                    <div className="flex items-center gap-2 text-sm">
                      <TimeSelect id={`bs${d.weekday}`} label={`${FULL[d.weekday]}: início do intervalo`} value={d.breakStart} onChange={(v) => setDay(d.weekday, { breakStart: v })} times={times} /> às
                      <TimeSelect id={`be${d.weekday}`} label={`${FULL[d.weekday]}: fim do intervalo`} value={d.breakEnd} onChange={(v) => setDay(d.weekday, { breakEnd: v })} times={times} />
                    </div>
                  )}
                </>
              ) : <span className="text-sm text-zinc-500">Fechado</span>}
            </div>
          ))}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button className="btn-gold" onClick={saveWeek} disabled={saving || !dirty}>{saving ? <><Spinner />Salvando...</> : 'Salvar horário da semana'}</button>
          {dirty && <span className="text-sm text-amber-300">Alterações não salvas</span>}
        </div>
        <Conflicts items={conflicts} onClose={() => setConflicts(null)} />
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Feriados e dias especiais</h2>
            <p className="mt-1 text-sm text-zinc-400">Valem só na data escolhida e têm prioridade sobre o horário da semana.</p>
          </div>
          <button className="btn-outline !py-2" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Adicionar</button>
        </div>
        <div className="mt-4 space-y-2">
          {!exceptions.length && <p className="text-sm text-zinc-500">Nenhuma exceção cadastrada.</p>}
          {exceptions.map((e) => (
            <div key={e.date} className="panel flex flex-wrap items-center justify-between gap-3 !py-3">
              <p className="flex items-center gap-2"><CalendarX className="h-4 w-4 text-gold" /><span className="capitalize">{brDate(e.date)}</span>
                <span className="text-zinc-400">· {e.closed ? 'Fechado' : `${e.openTime} às ${e.closeTime}${e.breakStart ? ` (intervalo ${e.breakStart}–${e.breakEnd})` : ''}`}{e.reason ? ` · ${e.reason}` : ''}</span></p>
              <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => setRemoving(e)} aria-label={`Remover exceção de ${brDate(e.date)}`}><Trash2 className="h-4 w-4" />Remover</button>
            </div>
          ))}
        </div>
      </section>

      <ExceptionModal open={adding} onClose={() => setAdding(false)} times={times}
        onSaved={(r) => {
          setExceptions((xs) => [...xs.filter((x) => x.date !== r.exception.date), r.exception].sort((a, b) => a.date.localeCompare(b.date)));
          setConflicts(r.conflicts);
          toast.success('Exceção salva.');
          reloadShop();
        }} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Remover exceção?" confirmLabel="Remover"
        message={removing ? `O dia ${brDate(removing.date)} volta a seguir o horário normal de ${DAYS[new Date(`${removing.date}T12:00:00`).getDay()]}.` : ''}
        onConfirm={async () => {
          await adminApi.deleteException(removing.date);
          setExceptions((xs) => xs.filter((x) => x.date !== removing.date));
          toast.success('Exceção removida.');
          reloadShop();
        }} />
    </div>
  );
}
