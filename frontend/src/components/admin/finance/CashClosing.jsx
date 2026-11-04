import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react';
import { adminFinanceApi } from '../../../services/api';
import { brl, toISODate } from '../../../services/calendar';
import { ErrorBlock, LoadingBlock } from '../../ui/Spinner';
import { brDate, METHODS } from './shared';

const PERIODS = [['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês']];
const method = (m) => METHODS[m] ?? (m === 'NONE' || !m ? 'Não informada' : m);

// Anda um dia, uma semana ou um mês a partir da data escolhida.
function shift(date, period, n) {
  const [y, m, d] = date.split('-').map(Number);
  if (period === 'month') return toISODate(new Date(y, m - 1 + n, 1));
  return toISODate(new Date(y, m - 1, d + n * (period === 'week' ? 7 : 1)));
}

const Lines = ({ entries, empty }) => (!entries.length ? <p className="text-sm text-zinc-500">{empty}</p> : (
  <ul className="divide-y divide-zinc-800 text-sm">
    {entries.map((e) => (
      <li key={e.id} className="flex flex-wrap justify-between gap-3 py-1.5">
        <span>{brDate(e.date)} · {e.description}</span>
        <span className="text-zinc-300">{brl(e.amount)}{e.method ? ` · ${method(e.method)}` : ''}</span>
      </li>
    ))}
  </ul>
));

// Fechamento de caixa: o que entrou no dia, na semana (segunda a domingo) ou no mês, pela data do recebimento.
export default function CashClosing() {
  const [period, setPeriod] = useState('day');
  const [date, setDate] = useState(toISODate(new Date()));
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const load = useCallback(() => {
    setState('loading');
    adminFinanceApi.cashClosing({ period, date }).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [period, date]);
  useEffect(() => { load(); }, [load]);

  const online = data && [['Loja', data.online.store], ['Plano VIP', data.online.vip], ['Eventos', data.online.events]];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div className="flex gap-2" role="group" aria-label="Período do fechamento">
          {PERIODS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}
              className={`rounded-full border px-4 py-1.5 text-sm ${period === id ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>{label}</button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-outline !px-3 !py-2" onClick={() => setDate(shift(date, period, -1))} aria-label="Período anterior"><ChevronLeft className="h-4 w-4" /></button>
          <input type="date" aria-label="Data" className="input !py-1.5" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="btn-outline !px-3 !py-2" onClick={() => setDate(shift(date, period, 1))} aria-label="Próximo período"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <button className="btn-outline !py-2" onClick={() => window.print()}><Printer className="h-4 w-4" />Imprimir</button>
      </div>

      {state === 'loading' && <LoadingBlock lines={5} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar o fechamento." onRetry={load} />}
      {state === 'ready' && (
        <>
          <h3 className="text-lg font-semibold">Fechamento {data.from === data.to ? `de ${brDate(data.from)}` : `de ${brDate(data.from)} a ${brDate(data.to)}`}</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="panel"><p className="text-sm text-zinc-400">Entradas</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.received)}</p></div>
            <div className="panel"><p className="text-sm text-zinc-400">Despesas pagas</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.expenses.total)}</p></div>
            <div className="panel border-gold/40"><p className="text-sm text-zinc-400">Saldo do período</p><p className="mt-1 font-serif text-2xl text-gold">{brl(data.balance)}</p></div>
          </div>

          <section className="panel space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="font-semibold">Balcão (atendimentos)</h4><span className="text-zinc-300">{data.counter.count} pagamento(s) · <strong>{brl(data.counter.total)}</strong></span></div>
            {data.counter.byMethod.length > 0 && (
              <table className="w-full text-sm">
                <thead><tr className="text-left text-zinc-500"><th className="py-1 font-normal">Forma</th><th className="py-1 font-normal">Qtd.</th><th className="py-1 text-right font-normal">Total</th></tr></thead>
                <tbody>{data.counter.byMethod.map((m) => <tr key={m.method} className="border-t border-zinc-800"><td className="py-1.5">{method(m.method)}</td><td>{m.count}</td><td className="text-right">{brl(m.total)}</td></tr>)}</tbody>
              </table>
            )}
            <Lines entries={data.counter.entries} empty="Nenhum atendimento pago no período." />
          </section>

          <section className="panel space-y-2">
            <h4 className="font-semibold">Vendas online (Asaas)</h4>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-zinc-500"><th className="py-1 font-normal">Origem</th><th className="py-1 font-normal">Qtd.</th><th className="py-1 font-normal">Formas</th><th className="py-1 text-right font-normal">Taxas</th><th className="py-1 text-right font-normal">Total</th></tr></thead>
              <tbody>{online.map(([label, o]) => (
                <tr key={label} className="border-t border-zinc-800"><td className="py-1.5">{label}</td><td>{o.count}</td><td className="text-zinc-400">{o.byMethod.map((m) => `${method(m.method)} ${brl(m.total)}`).join(' · ') || '—'}</td><td className="text-right text-zinc-400">{brl(o.fees)}</td><td className="text-right">{brl(o.total)}</td></tr>
              ))}</tbody>
            </table>
          </section>

          {data.other.entries.length > 0 && <section className="panel space-y-2"><h4 className="font-semibold">Outras entradas (lançamentos) · {brl(data.other.total)}</h4><Lines entries={data.other.entries} empty="" /></section>}
          {data.expenses.entries.length > 0 && <section className="panel space-y-2"><h4 className="font-semibold">Despesas pagas · {brl(data.expenses.total)}</h4><Lines entries={data.expenses.entries} empty="" /></section>}
          {data.receivable.count > 0 && (
            <section className="panel space-y-2 border-amber-500/40">
              <h4 className="font-semibold text-amber-300">A receber: {data.receivable.count} atendimento(s) concluído(s) sem pagamento registrado · {brl(data.receivable.total)}</h4>
              <Lines entries={data.receivable.entries} empty="" />
              <p className="text-xs text-zinc-500">Registre a forma em Agendamentos quando o cliente pagar.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
