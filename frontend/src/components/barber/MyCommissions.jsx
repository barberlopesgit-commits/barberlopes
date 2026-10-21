import { useCallback, useEffect, useState } from 'react';
import { barberApi } from '../../services/api';
import { brl } from '../../services/calendar';
import { ErrorBlock, LoadingBlock } from '../ui/Spinner';
import { brDate, PeriodFilter, presetRange } from '../admin/finance/shared';

const C_STATUS = { pending: 'A receber', paid: 'Paga', cancelled: 'Cancelada' };

// O barbeiro acompanha as próprias comissões (só leitura; quem registra o pagamento é o admin).
export default function MyCommissions() {
  const [period, setPeriod] = useState({ preset: 'month', ...presetRange('month') });
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const load = useCallback(() => {
    setState('loading');
    barberApi.commissions({ from: period.from, to: period.to }).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [period.from, period.to]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="space-y-4">
      <PeriodFilter value={period} onChange={setPeriod} />
      {state === 'loading' && <LoadingBlock lines={3} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar suas comissões." onRetry={load} />}
      {state === 'ready' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="panel"><p className="text-sm text-zinc-400">A receber</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.totals.pending)}</p></div>
            <div className="panel"><p className="text-sm text-zinc-400">Já pagas no período</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.totals.paid)}</p></div>
          </div>
          {!data.commissions.length ? <div className="panel text-zinc-400">Nenhum atendimento concluído no período.</div> : (
            <ul className="divide-y divide-zinc-800 text-sm">
              {data.commissions.map((c) => (
                <li key={c.id} className={`flex flex-wrap justify-between gap-3 py-2 ${c.status === 'cancelled' ? 'opacity-50' : ''}`}>
                  <span>{brDate(c.date)} {c.time} · {c.service} · {c.client}<span className="block text-xs text-zinc-500">{c.rule} sobre {brl(c.base)}</span></span>
                  <span className="text-right"><strong>{brl(c.commission)}</strong><span className="block text-xs text-zinc-500">{C_STATUS[c.status]}{c.paidOn ? ` em ${brDate(c.paidOn)}` : ''}</span></span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
