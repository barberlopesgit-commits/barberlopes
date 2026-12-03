import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight, Download, Printer } from 'lucide-react';
import { adminFinanceApi, errorMessage } from '../../../services/api';
import { brl, formatDateBR, toISODate } from '../../../services/calendar';
import { useToast } from '../../../context/ToastContext';
import { ErrorBlock, LoadingBlock, Spinner } from '../../ui/Spinner';
import { brDate, METHODS } from './shared';

const PERIODS = [['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês']];
const method = (m) => METHODS[m] ?? (m === 'NONE' || !m ? 'Não informada' : m);

// Anda um dia, uma semana ou um mês a partir da data escolhida.
function shift(date, period, n) {
  const [y, m, d] = date.split('-').map(Number);
  if (period === 'month') return toISODate(new Date(y, m - 1 + n, 1));
  return toISODate(new Date(y, m - 1, d + n * (period === 'week' ? 7 : 1)));
}

// Aba que abre e fecha: o título já mostra quantidade e valor de cada coisa.
function Section({ title, count, total, tone = '', children }) {
  const empty = !count && !total;
  return (
    <details className={`panel group !p-0 ${empty ? 'opacity-60' : ''}`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 p-4 [&::-webkit-details-marker]:hidden">
        <span className={`flex items-center gap-2 font-semibold ${tone}`}><ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180 print:hidden" aria-hidden="true" />{title}</span>
        <span className="text-sm text-zinc-300">{count != null && `${count} · `}<strong>{brl(total ?? 0)}</strong></span>
      </summary>
      <div className="space-y-2 border-t border-zinc-800 p-4">{children}</div>
    </details>
  );
}

const Methods = ({ list }) => list.length > 0 && (
  <table className="w-full text-sm">
    <thead><tr className="text-left text-zinc-500"><th className="py-1 font-normal">Forma</th><th className="py-1 font-normal">Qtd.</th><th className="py-1 text-right font-normal">Total</th></tr></thead>
    <tbody>{list.map((m) => <tr key={m.method} className="border-t border-zinc-800"><td className="py-1.5">{method(m.method)}</td><td>{m.count}</td><td className="text-right">{brl(m.total)}</td></tr>)}</tbody>
  </table>
);

const Lines = ({ entries, empty = 'Nada no período.' }) => (!entries.length ? <p className="text-sm text-zinc-500">{empty}</p> : (
  <ul className="divide-y divide-zinc-800 text-sm">
    {entries.map((e) => (
      <li key={e.id} className="flex flex-wrap justify-between gap-3 py-1.5">
        <span>{brDate(e.date)} · {e.description}</span>
        <span className="text-zinc-300">{brl(e.amount)}{e.method ? ` · ${method(e.method)}` : ''}{e.fee > 0 ? ` · taxa ${brl(e.fee)}` : ''}</span>
      </li>
    ))}
  </ul>
));

const Appointments = ({ group, showDate }) => (!group.entries.length ? <p className="text-sm text-zinc-500">Nenhum no período.</p> : (
  <ul className="divide-y divide-zinc-800 text-sm">
    {group.entries.map((a) => (
      <li key={a.id} className="flex flex-wrap justify-between gap-3 py-1.5">
        <span>{showDate ? `${brDate(a.date)} ` : ''}{a.time} · {a.client} · {a.services} · {a.barber}</span>
        <span className="text-zinc-300">{brl(a.price)}</span>
      </li>
    ))}
  </ul>
));

// Fechamento: tudo o que aconteceu no dia, na semana (segunda a domingo) ou no mês, com a prévia do próximo dia.
export default function CashClosing() {
  const toast = useToast();
  const [period, setPeriod] = useState('day');
  const [date, setDate] = useState(toISODate(new Date()));
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [downloading, setDownloading] = useState(false);
  const area = useRef(null);
  const load = useCallback(() => {
    setState('loading');
    adminFinanceApi.cashClosing({ period, date }).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [period, date]);
  useEffect(() => { load(); }, [load]);

  // Aba fechada não sai na impressão: abre todas para imprimir e volta como estava.
  useEffect(() => {
    let closed = [];
    const open = () => { closed = [...(area.current?.querySelectorAll('details:not([open])') ?? [])]; closed.forEach((d) => { d.open = true; }); };
    const restore = () => { closed.forEach((d) => { d.open = false; }); closed = []; };
    window.addEventListener('beforeprint', open);
    window.addEventListener('afterprint', restore);
    return () => { window.removeEventListener('beforeprint', open); window.removeEventListener('afterprint', restore); };
  }, []);

  const download = async () => {
    setDownloading(true);
    try {
      const blob = await adminFinanceApi.cashClosingCsv({ period, date });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `fechamento-${data.from}-a-${data.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { toast.error(errorMessage(err)); } finally { setDownloading(false); }
  };

  const showDate = data && data.from !== data.to;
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
        <button className="btn-outline !py-2" disabled={state !== 'ready' || downloading} onClick={download}>{downloading ? <Spinner /> : <Download className="h-4 w-4" />}Baixar planilha</button>
        <button className="btn-outline !py-2" disabled={state !== 'ready'} onClick={() => window.print()}><Printer className="h-4 w-4" />Imprimir ou salvar PDF</button>
      </div>

      {state === 'loading' && <LoadingBlock lines={5} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar o fechamento." onRetry={load} />}
      {state === 'ready' && (
        <div ref={area} className="closing-print space-y-5">
          <h3 className="text-lg font-semibold">Fechamento {data.from === data.to ? `de ${brDate(data.from)}` : `de ${brDate(data.from)} a ${brDate(data.to)}`}</h3>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="panel"><p className="text-sm text-zinc-400">Entradas</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.received)}</p></div>
            <div className="panel"><p className="text-sm text-zinc-400">Taxas</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.fees)}</p></div>
            <div className="panel"><p className="text-sm text-zinc-400">Despesas pagas</p><p className="mt-1 font-serif text-2xl text-zinc-50">{brl(data.expenses.total)}</p></div>
            <div className="panel border-gold/40"><p className="text-sm text-zinc-400">Saldo do período</p><p className="mt-1 font-serif text-2xl text-gold">{brl(data.balance)}</p></div>
          </div>

          <section className="panel border-sky-400/40" aria-label="Prévia do próximo dia">
            <p className="flex flex-wrap items-center gap-2 font-semibold"><CalendarClock className="h-5 w-5 text-sky-300 print:hidden" aria-hidden="true" />
              {data.next.isTomorrow ? 'Amanhã' : formatDateBR(data.next.date)}: {data.next.count ? `${data.next.count} atendimento(s) já agendado(s) · ${brl(data.next.total)} previstos` : 'nenhum atendimento agendado ainda'}</p>
            {data.next.count > 0 && (
              <>
                <p className="mt-1 text-sm text-zinc-400">{data.next.barbers.map((b) => `${b.name}: ${b.count}`).join(' · ')}</p>
                <div className="mt-2"><Appointments group={data.next} /></div>
              </>
            )}
          </section>

          <div className="space-y-2">
            <h4 className="text-sm uppercase tracking-wide text-zinc-400">Atendimentos</h4>
            <Section title="Concluídos" count={data.appointments.completed.count} total={data.appointments.completed.total} tone="text-green-400"><Appointments group={data.appointments.completed} showDate={showDate} /></Section>
            <Section title="Confirmados (ainda não concluídos)" count={data.appointments.confirmed.count} total={data.appointments.confirmed.total} tone="text-gold"><Appointments group={data.appointments.confirmed} showDate={showDate} /></Section>
            <Section title="Faltaram" count={data.appointments.noShow.count} total={data.appointments.noShow.total} tone="text-red-300"><Appointments group={data.appointments.noShow} showDate={showDate} /></Section>
            <Section title="Cancelados (marcados para o período)" count={data.appointments.cancelled.count} total={data.appointments.cancelled.total} tone="text-zinc-400"><Appointments group={data.appointments.cancelled} showDate={showDate} /></Section>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm uppercase tracking-wide text-zinc-400">O que entrou</h4>
            <Section title="Balcão (atendimentos pagos)" count={data.counter.count} total={data.counter.total}><Methods list={data.counter.byMethod} /><Lines entries={data.counter.entries} /></Section>
            {data.sales?.count > 0 && <Section title="Vendas no balcão (produtos e avulsos)" count={data.sales.count} total={data.sales.total}><Methods list={data.sales.byMethod} /><Lines entries={data.sales.entries} /></Section>}
            <Section title="Loja" count={data.online.store.count} total={data.online.store.total}><Lines entries={data.online.store.entries} /></Section>
            <Section title="Plano VIP" count={data.online.vip.count} total={data.online.vip.total}><Lines entries={data.online.vip.entries} /></Section>
            <Section title="Eventos" count={data.online.events.count} total={data.online.events.total}><Lines entries={data.online.events.entries} /></Section>
            <Section title="Outras entradas (lançamentos)" count={data.other.count} total={data.other.total}><Lines entries={data.other.entries} /></Section>
          </div>

          <div className="space-y-2">
            <h4 className="text-sm uppercase tracking-wide text-zinc-400">Saídas e pendências</h4>
            <Section title="Despesas pagas" count={data.expenses.count} total={data.expenses.total}><Lines entries={data.expenses.entries} /></Section>
            <Section title="Estornos (vendas do período)" count={data.refunds.count} total={data.refunds.total}><Lines entries={data.refunds.entries} /></Section>
            <Section title="A receber (concluídos sem pagamento registrado)" count={data.receivable.count} total={data.receivable.total} tone={data.receivable.count ? 'text-amber-300' : ''}>
              <Lines entries={data.receivable.entries} />
              {data.receivable.count > 0 && <p className="text-xs text-zinc-500 print:hidden">Registre a forma em Agendamentos quando o cliente pagar.</p>}
            </Section>
            <Section title="Comissões geradas" count={data.commissions.count} total={data.commissions.total}>
              <p className="text-sm text-zinc-300">Pagas: <strong>{brl(data.commissions.paid)}</strong> · A pagar: <strong>{brl(data.commissions.pending)}</strong></p>
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}
