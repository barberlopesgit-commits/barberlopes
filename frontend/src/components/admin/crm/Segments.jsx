import { useCallback, useEffect, useState } from 'react';
import { Download, Users } from 'lucide-react';
import { crmApi, errorMessage } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import Modal from '../../ui/Modal';
import { ErrorBlock, LoadingBlock, Spinner } from '../../ui/Spinner';

const brDate = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

export async function downloadSegment(id, days) {
  const blob = await crmApi.segmentCsv(id, days);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `publico-${id}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function Members({ id, days, onClose }) {
  const toast = useToast();
  const [seg, setSeg] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { crmApi.segment(id, days).then(setSeg).catch((err) => setError(errorMessage(err))); }, [id, days]);
  const download = async () => {
    setBusy(true);
    try { await downloadSegment(id, days); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={seg?.label ?? 'Público'} size="max-w-2xl"
      footer={seg?.members.length > 0 && <button className="btn-outline !py-2" disabled={busy} onClick={download}>{busy ? <Spinner /> : <Download className="h-4 w-4" />}Baixar planilha</button>}>
      {error ? <p role="alert" className="text-red-400">{error}</p> : !seg ? <LoadingBlock lines={3} /> : (
        <div className="space-y-3 text-sm">
          <p className="text-zinc-400">{seg.description}</p>
          {!seg.members.length ? <p className="text-zinc-500">Ninguém neste público agora.</p> : (
            <ul className="divide-y divide-zinc-800">
              {seg.members.map((m) => (
                <li key={m.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span><span className="block font-semibold">{m.name}</span><span className="text-xs text-zinc-500">{m.phone || 'sem celular'}</span></span>
                  <span className="text-right text-xs text-zinc-400">{m.visits} atendimento(s) · última {brDate(m.lastVisit)}<br />
                    {m.reachable ? <span className="text-green-400">recebe campanhas</span> : <span className="text-zinc-500">não recebe: {m.reason}</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

// Públicos prontos: quantos são, quantos podem receber campanha, a lista e a planilha.
export default function Segments({ days, setDays }) {
  const [list, setList] = useState(null);
  const [state, setState] = useState('loading');
  const [open, setOpen] = useState(null);
  const [draft, setDraft] = useState(String(days));
  const load = useCallback(() => {
    setState('loading');
    crmApi.segments(days).then((d) => { setList(d); setState('ready'); }).catch(() => setState('error'));
  }, [days]);
  useEffect(() => { load(); }, [load]);
  const apply = (e) => { e.preventDefault(); const n = Number(draft); if (n >= 7 && n <= 730) setDays(n); };

  return (
    <section className="space-y-3" aria-labelledby="crm-pub">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h3 id="crm-pub" className="text-lg font-semibold">Públicos</h3><p className="text-sm text-zinc-400">Calculados na hora pelo histórico. Só recebe campanha quem tem celular e aceitou promoções.</p></div>
        <form onSubmit={apply} className="flex items-end gap-2">
          <div><label className="label" htmlFor="crm-days">Inativos há (dias)</label><input id="crm-days" type="number" min={7} max={730} className="input !w-24 !py-1.5" value={draft} onChange={(e) => setDraft(e.target.value)} /></div>
          <button className="btn-outline !py-2">Aplicar</button>
        </form>
      </div>
      {state === 'loading' && <LoadingBlock lines={3} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar os públicos." onRetry={load} />}
      {state === 'ready' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {list.map((s) => (
            <button key={s.id} onClick={() => setOpen(s.id)} className="panel flex h-full flex-col gap-1 text-left transition-colors hover:border-gold/60">
              <span className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-gold" aria-hidden="true" />{s.label}</span>
              <span className="font-serif text-2xl text-zinc-50">{s.total}</span>
              <span className="text-xs text-zinc-400">{s.reachable} recebem campanha</span>
              <span className="mt-1 text-xs text-zinc-500">{s.description}</span>
            </button>
          ))}
        </div>
      )}
      {open && <Members id={open} days={days} onClose={() => setOpen(null)} />}
    </section>
  );
}
