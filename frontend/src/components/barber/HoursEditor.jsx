import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../services/api';
import { formatDateBR } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const toRow = (d) => ({ weekday: d.weekday, open: d.open, openTime: d.openTime, closeTime: d.closeTime, breakStart: d.breakStart ?? '', breakEnd: d.breakEnd ?? '' });

// Horário semanal de um barbeiro, dentro do funcionamento da barbearia. Usado no painel do barbeiro (o próprio)
// e na Equipe (o dono). load/save recebem e devolvem { custom, week, shopWeek }.
export default function HoursEditor({ load, save, who = 'você' }) {
  const toast = useToast();
  const [state, setState] = useState('loading');
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [conflicts, setConflicts] = useState([]);
  // Dia de folga vem sem horário: preenche com o da barbearia para facilitar se ele voltar a trabalhar nesse dia.
  const apply = (d) => { setData(d); setRows(d.week.map((x, i) => toRow(x.open ? x : { ...x, openTime: d.shopWeek[i].openTime, closeTime: d.shopWeek[i].closeTime, breakStart: null, breakEnd: null }))); };
  const reload = useCallback(() => { setState('loading'); load().then((d) => { apply(d); setState('ready'); }).catch(() => setState('error')); }, [load]);
  useEffect(() => { reload(); }, [reload]);

  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const submit = async (body, ok) => {
    setBusy(true); setConflicts([]);
    try { apply(await save(body)); toast.success(ok); }
    catch (err) { setConflicts(err.response?.data?.conflicts ?? []); toast.error(errorMessage(err)); }
    finally { setBusy(false); }
  };
  const days = () => rows.map((r) => (r.open
    ? { weekday: r.weekday, open: true, openTime: r.openTime, closeTime: r.closeTime, breakStart: r.breakStart || null, breakEnd: r.breakEnd || null }
    : { weekday: r.weekday, open: false }));

  if (state === 'loading') return <LoadingBlock lines={7} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os horários." onRetry={reload} />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">
        {data.custom ? `Horário próprio de ${who}.` : `Hoje ${who} segue o horário da barbearia.`} Os dias desmarcados são folga: não aparecem no agendamento do site.
        Use horários dentro do funcionamento da barbearia, em múltiplos de 5 minutos.
      </p>
      <div className="space-y-2">
        {rows.map((r, i) => {
          const shop = data.shopWeek[i];
          return (
            <div key={r.weekday} className={`panel flex flex-wrap items-center gap-3 !py-3 ${r.open ? '' : 'opacity-60'}`}>
              <label className="flex w-32 items-center gap-2 font-semibold">
                <input type="checkbox" checked={r.open} disabled={!shop.open} onChange={(e) => set(i, { open: e.target.checked })} />{WEEKDAYS[r.weekday]}
              </label>
              {!shop.open ? <span className="text-sm text-zinc-500">Barbearia fechada</span> : r.open ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <input type="time" step={300} aria-label={`${WEEKDAYS[r.weekday]}: início`} className="input !w-auto !py-1" value={r.openTime} onChange={(e) => set(i, { openTime: e.target.value })} />
                  às
                  <input type="time" step={300} aria-label={`${WEEKDAYS[r.weekday]}: fim`} className="input !w-auto !py-1" value={r.closeTime} onChange={(e) => set(i, { closeTime: e.target.value })} />
                  <span className="text-zinc-500">intervalo</span>
                  <input type="time" step={300} aria-label={`${WEEKDAYS[r.weekday]}: início do intervalo`} className="input !w-auto !py-1" value={r.breakStart} onChange={(e) => set(i, { breakStart: e.target.value })} />
                  às
                  <input type="time" step={300} aria-label={`${WEEKDAYS[r.weekday]}: fim do intervalo`} className="input !w-auto !py-1" value={r.breakEnd} onChange={(e) => set(i, { breakEnd: e.target.value })} />
                  <span className="text-xs text-zinc-500">barbearia: {shop.openTime} às {shop.closeTime}</span>
                </div>
              ) : <span className="text-sm text-zinc-500">Folga</span>}
            </div>
          );
        })}
      </div>
      {conflicts.length > 0 && (
        <div role="alert" className="panel border-red-500/40 text-sm">
          <p className="font-semibold text-red-300">Estes clientes ficariam fora do novo horário. Cancele ou remarque antes (o cliente é avisado):</p>
          <ul className="mt-2 space-y-1 text-zinc-300">{conflicts.map((c) => <li key={c.id}>{formatDateBR(c.date)} às {c.time} · {c.clientName} · {c.services}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-gold" disabled={busy} onClick={() => submit({ days: days() }, 'Horários salvos.')}>{busy ? <><Spinner />Salvando...</> : 'Salvar horários'}</button>
        {data.custom && <button className="btn-outline" disabled={busy} onClick={() => submit({ followShop: true }, 'Voltou a seguir o horário da barbearia.')}>Usar o horário da barbearia</button>}
      </div>
    </div>
  );
}
