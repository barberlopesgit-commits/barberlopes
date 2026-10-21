import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Pencil, Plus, X } from 'lucide-react';
import { adminFinanceApi, errorMessage } from '../../../services/api';
import { brl, toISODate } from '../../../services/calendar';
import { useToast } from '../../../context/ToastContext';
import Modal from '../../ui/Modal';
import { ErrorBlock, LoadingBlock, Spinner } from '../../ui/Spinner';
import { formatPrice, parsePrice } from '../MenuManager';
import { ACTIVITIES, brDate, ENTRY_STATUS, METHODS, PeriodFilter, presetRange } from './shared';

const ORIGIN = { appointment: 'Atendimento', payment: 'Pagamento online', manual: 'Manual' };

// Criar/editar lançamento manual, ou só confirmar recebimento de um automático (atendimento).
function EntryModal({ entry, categories, onClose, onSaved }) {
  const auto = entry?.origin === 'appointment';
  const editing = !!entry?.id;
  const [form, setForm] = useState({
    type: entry?.type ?? 'expense', activity: entry?.activity ?? 'barbershop', category: entry?.category ?? '', description: entry?.description ?? '',
    amount: entry ? formatPrice(entry.amount) : '', fee: entry?.fee ? formatPrice(entry.fee) : '', date: entry?.date ?? toISODate(new Date()),
    dueDate: entry?.dueDate ?? '', status: entry?.status === 'settled' ? 'settled' : (auto ? 'settled' : 'pending'), settledOn: entry?.settledOn ?? toISODate(new Date()),
    method: entry?.method ?? '', notes: entry?.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    const amount = parsePrice(form.amount), fee = form.fee ? parsePrice(form.fee) : 0;
    if (!auto && (!Number.isFinite(amount) || amount <= 0)) { setError('Informe um valor válido, ex.: 150,00.'); return; }
    if (!auto && (!Number.isFinite(fee) || fee > amount)) { setError('A taxa não pode ser maior que o valor.'); return; }
    setBusy(true); setError('');
    try {
      const common = { status: form.status, settledOn: form.status === 'settled' ? form.settledOn : null, method: form.method || null, notes: form.notes.trim() || null };
      const data = auto ? common : { ...common, type: form.type, activity: form.activity, category: form.category.trim(), description: form.description.trim(), amount, fee, date: form.date, dueDate: form.dueDate || null };
      onSaved(editing ? await adminFinanceApi.updateEntry(entry.id, data) : await adminFinanceApi.createEntry(data), editing);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  const settledLabel = form.type === 'income' ? 'Recebido' : 'Pago';
  return (
    <Modal open onClose={onClose} title={auto ? 'Confirmar recebimento' : editing ? 'Editar lançamento' : 'Novo lançamento'} busy={busy} size="max-w-xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="entry-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Salvar'}</button>
      </>}>
      <form id="entry-form" onSubmit={save} className="space-y-4">
        {auto ? <p className="text-sm text-zinc-300">{entry.description} · <strong>{brl(entry.amount)}</strong><br /><span className="text-zinc-500">O valor vem do atendimento; aqui você confirma se e como foi recebido.</span></p> : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label" htmlFor="en-type">Tipo</label><select id="en-type" className="input" value={form.type} onChange={set('type')}><option value="expense">Despesa</option><option value="income">Receita</option></select></div>
              <div><label className="label" htmlFor="en-act">Atividade</label><select id="en-act" className="input" value={form.activity} onChange={set('activity')}>{Object.entries(ACTIVITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div><label className="label" htmlFor="en-cat">Categoria</label><input id="en-cat" className="input" required minLength={2} maxLength={60} list="en-cats" value={form.category} onChange={set('category')} placeholder="Ex.: Aluguel, Produtos, Ingressos" />
                <datalist id="en-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></div>
              <div><label className="label" htmlFor="en-amount">Valor (R$)</label><input id="en-amount" className="input" inputMode="decimal" required value={form.amount} onChange={set('amount')} /></div>
            </div>
            <div><label className="label" htmlFor="en-desc">Descrição</label><input id="en-desc" className="input" required minLength={2} maxLength={200} value={form.description} onChange={set('description')} /></div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><label className="label" htmlFor="en-date">Competência</label><input id="en-date" type="date" className="input" required value={form.date} onChange={set('date')} /></div>
              <div><label className="label" htmlFor="en-due">Vencimento</label><input id="en-due" type="date" className="input" value={form.dueDate} onChange={set('dueDate')} /></div>
              {form.type === 'income' && <div><label className="label" htmlFor="en-fee">Taxa (R$)</label><input id="en-fee" className="input" inputMode="decimal" value={form.fee} onChange={set('fee')} placeholder="0,00" /></div>}
            </div>
          </>
        )}
        <fieldset className="flex flex-wrap gap-4">
          <legend className="label">Situação</legend>
          <label className="flex items-center gap-2"><input type="radio" name="en-status" checked={form.status === 'pending'} onChange={() => setForm({ ...form, status: 'pending' })} />{form.type === 'income' ? 'A receber' : 'A pagar'}</label>
          <label className="flex items-center gap-2"><input type="radio" name="en-status" checked={form.status === 'settled'} onChange={() => setForm({ ...form, status: 'settled' })} />{settledLabel}</label>
        </fieldset>
        {form.status === 'settled' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="en-settled">{settledLabel} em</label><input id="en-settled" type="date" className="input" value={form.settledOn} onChange={set('settledOn')} /></div>
            <div><label className="label" htmlFor="en-method">Forma</label><select id="en-method" className="input" value={form.method} onChange={set('method')}><option value="">—</option>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
        )}
        <div><label className="label" htmlFor="en-notes">Observações</label><input id="en-notes" className="input" maxLength={500} value={form.notes} onChange={set('notes')} /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

function CancelModal({ entry, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try { onDone(await adminFinanceApi.cancelEntry(entry.id, reason.trim())); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Cancelar lançamento?" busy={busy} size="max-w-md"
      footer={<><button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="cancel-entry" className="inline-flex items-center gap-2 rounded-md bg-red-600 px-5 py-2 font-semibold text-white hover:bg-red-500 disabled:opacity-50" disabled={busy}>{busy && <Spinner />}Cancelar lançamento</button></>}>
      <form id="cancel-entry" onSubmit={submit} className="space-y-3">
        <p className="text-sm text-zinc-300">{entry.description} · {brl(entry.amount)}. Ele sai dos totais e fica no histórico como cancelado.</p>
        <div><label className="label" htmlFor="ce-reason">Motivo</label><input id="ce-reason" className="input" required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cliente não pagou, lançado em duplicidade" autoFocus /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function EntriesManager() {
  const toast = useToast();
  const [period, setPeriod] = useState({ preset: 'month', ...presetRange('month') });
  const [filters, setFilters] = useState({ type: '', status: '', activity: '', q: '' });
  const [data, setData] = useState({ entries: [], categories: [] });
  const [state, setState] = useState('loading');
  const [modal, setModal] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const load = useCallback(() => {
    setState('loading');
    const p = Object.fromEntries(Object.entries({ from: period.from, to: period.to, ...filters }).filter(([, v]) => v));
    adminFinanceApi.entries(p).then((d) => { setData(d); setState('ready'); }).catch((err) => setState(errorMessage(err)));
  }, [period.from, period.to, filters]);
  useEffect(() => { const t = setTimeout(load, filters.q ? 300 : 0); return () => clearTimeout(t); }, [load, filters.q]);
  const replace = (e) => setData((d) => ({ ...d, entries: d.entries.map((x) => (x.id === e.id ? e : x)) }));
  const setF = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <PeriodFilter value={period} onChange={setPeriod}>
        <button className="btn-gold !py-2" onClick={() => setModal({})}><Plus className="h-4 w-4" />Novo lançamento</button>
      </PeriodFilter>
      <div className="grid gap-3 sm:grid-cols-4">
        <select aria-label="Tipo" className="input !py-1.5" value={filters.type} onChange={setF('type')}><option value="">Receitas e despesas</option><option value="income">Receitas</option><option value="expense">Despesas</option></select>
        <select aria-label="Situação" className="input !py-1.5" value={filters.status} onChange={setF('status')}><option value="">Todas as situações</option>{Object.entries(ENTRY_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="Atividade" className="input !py-1.5" value={filters.activity} onChange={setF('activity')}><option value="">Todas as atividades</option>{Object.entries(ACTIVITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input aria-label="Buscar na descrição" type="search" className="input !py-1.5" value={filters.q} onChange={setF('q')} placeholder="Buscar descrição" />
      </div>
      {state === 'loading' && <LoadingBlock label="Carregando lançamentos..." lines={4} />}
      {state !== 'loading' && state !== 'ready' && <ErrorBlock message={state} onRetry={load} />}
      {state === 'ready' && !data.entries.length && <div className="panel text-zinc-400">Nenhum lançamento com esses filtros.</div>}
      {state === 'ready' && data.entries.length > 0 && (
        <ul className="space-y-2">
          {data.entries.map((e) => (
            <li key={e.id} className={`panel flex flex-wrap items-center gap-3 !py-3 ${e.status === 'cancelled' ? 'opacity-50' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{e.description}</p>
                <p className="text-xs text-zinc-500">{brDate(e.date)} · {ACTIVITIES[e.activity]} · {e.category} · {ORIGIN[e.origin]}{e.dueDate ? ` · vence ${brDate(e.dueDate)}` : ''}{e.settledOn ? ` · ${e.type === 'income' ? 'recebido' : 'pago'} ${brDate(e.settledOn)}${e.method ? ` (${METHODS[e.method] ?? e.method})` : ''}` : ''}{e.notes ? ` · ${e.notes}` : ''}</p>
              </div>
              <div className="text-right">
                <p className="font-semibold tabular-nums">{e.type === 'expense' ? '− ' : '+ '}{brl(e.amount)}</p>
                <p className="text-xs text-zinc-500">{e.status === 'pending' ? (e.type === 'income' ? 'A receber' : 'A pagar') : ENTRY_STATUS[e.status]}{e.fee ? ` · taxa ${brl(e.fee)}` : ''}</p>
              </div>
              {e.status !== 'cancelled' && e.origin !== 'payment' && (
                <div className="flex gap-2">
                  {e.status === 'pending' && <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setModal(e)}><CheckCircle2 className="h-4 w-4" />{e.type === 'income' ? 'Recebido' : 'Pago'}</button>}
                  {e.origin === 'manual' && <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setModal(e)} aria-label={`Editar ${e.description}`}><Pencil className="h-4 w-4" /></button>}
                  <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setCancelling(e)} aria-label={`Cancelar ${e.description}`}><X className="h-4 w-4" /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-zinc-500">Pagamentos online (loja e VIP) entram e são estornados automaticamente pelo Asaas. Atendimentos concluídos entram como “a receber”.</p>
      {modal && <EntryModal entry={modal.id ? modal : null} categories={data.categories} onClose={() => setModal(null)}
        onSaved={(e, editing) => { setModal(null); toast.success(editing ? 'Lançamento atualizado.' : 'Lançamento criado.'); if (editing) replace(e); else load(); }} />}
      {cancelling && <CancelModal entry={cancelling} onClose={() => setCancelling(null)} onDone={(e) => { setCancelling(null); replace(e); toast.success('Lançamento cancelado.'); }} />}
    </div>
  );
}
