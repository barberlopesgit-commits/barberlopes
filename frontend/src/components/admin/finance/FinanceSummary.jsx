import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { adminFinanceApi, errorMessage } from '../../../services/api';
import { brl } from '../../../services/calendar';
import { useShop } from '../../../context/ShopContext';
import { useToast } from '../../../context/ToastContext';
import { ErrorBlock, Skeleton, Spinner } from '../../ui/Spinner';
import { ACTIVITIES, Kpi, PeriodFilter, presetRange, signed } from './shared';

export default function FinanceSummary() {
  const toast = useToast();
  const { barbers } = useShop();
  const [period, setPeriod] = useState({ preset: 'month', ...presetRange('month') });
  const [activity, setActivity] = useState('');
  const [barberId, setBarberId] = useState('');
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(() => {
    if (!period.from || !period.to) return;
    setState('loading');
    adminFinanceApi.summary({ from: period.from, to: period.to, ...(activity && { activity }), ...(barberId && { barberId }) })
      .then((d) => { setData(d); setState('ready'); }).catch((err) => setState(errorMessage(err)));
  }, [period.from, period.to, activity, barberId]);
  useEffect(() => { load(); }, [load]);
  const sync = async () => {
    setSyncing(true);
    try { const r = await adminFinanceApi.sync(); toast.success(`Conferidos ${r.appointments} atendimento(s) e ${r.payments} pagamento(s).`); load(); }
    catch (err) { toast.error(errorMessage(err)); } finally { setSyncing(false); }
  };
  const t = data?.totals;

  return (
    <div className="space-y-6">
      <PeriodFilter value={period} onChange={setPeriod}>
        <div><label className="label" htmlFor="fs-act">Atividade</label>
          <select id="fs-act" className="input !py-1.5" value={activity} onChange={(e) => { setActivity(e.target.value); if (e.target.value && e.target.value !== 'barbershop') setBarberId(''); }}>
            <option value="">Todas</option>{Object.entries(ACTIVITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div><label className="label" htmlFor="fs-barber">Barbeiro</label>
          <select id="fs-barber" className="input !py-1.5" value={barberId} onChange={(e) => { setBarberId(e.target.value); if (e.target.value) setActivity(''); }}>
            <option value="">Todos</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <button className="btn-outline !py-2 text-sm" onClick={sync} disabled={syncing} title="Garante os lançamentos de tudo que já aconteceu">{syncing ? <Spinner /> : <RefreshCw className="h-4 w-4" />}Sincronizar</button>
      </PeriodFilter>

      {state === 'loading' && <div role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><span className="sr-only">Calculando...</span>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {state !== 'loading' && state !== 'ready' && <ErrorBlock message={state} onRetry={load} />}
      {state === 'ready' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Faturamento bruto" value={brl(t.grossRevenue)} hint="Receitas da competência (inclui o que ainda vai receber)" />
            <Kpi label="Recebido" value={brl(t.received)} hint="Dinheiro que entrou no período (antes das taxas)" />
            <Kpi label="A receber" value={brl(t.receivable)} hint="Atendimentos concluídos ainda não confirmados no caixa" />
            <Kpi label="Previsto" value={brl(t.forecast)} hint="Agendamentos confirmados daqui até o fim do período" />
            <Kpi label="Taxas do meio de pagamento" value={brl(t.fees)} hint="Asaas (Pix/cartão) nas vendas online e no VIP" />
            <Kpi label="Despesas" value={brl(t.expenses)} hint={`Pagas ${brl(t.expensesPaid)} · a pagar ${brl(t.expensesPending)}`} />
            <Kpi label="Comissões" value={brl(t.commissions)} hint={`Pagas ${brl(t.commissionsPaid)} · pendentes ${brl(t.commissionsPending)}`} />
            <Kpi emphasis label="Lucro estimado" value={signed(t.estimatedProfit)} hint="Faturamento − taxas − despesas − comissões" />
          </div>

          <section>
            <h3 className="mb-2 font-semibold">Por atividade</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Resultado por atividade no período</caption>
                <thead><tr className="border-b border-zinc-800 text-left text-zinc-400"><th className="py-2 font-normal">Atividade</th><th className="py-2 text-right font-normal">Faturamento</th><th className="py-2 text-right font-normal">Recebido</th><th className="py-2 text-right font-normal">A receber</th><th className="py-2 text-right font-normal">Taxas</th><th className="py-2 text-right font-normal">Despesas</th><th className="py-2 text-right font-normal">Comissões</th><th className="py-2 text-right font-normal">Lucro estimado</th></tr></thead>
                <tbody>
                  {data.byActivity.map((a) => (
                    <tr key={a.activity} className="border-b border-zinc-900">
                      <td className="py-2">{ACTIVITIES[a.activity]}</td>
                      <td className="py-2 text-right tabular-nums">{brl(a.grossRevenue)}</td><td className="py-2 text-right tabular-nums">{brl(a.received)}</td>
                      <td className="py-2 text-right tabular-nums">{brl(a.receivable)}</td><td className="py-2 text-right tabular-nums">{brl(a.fees)}</td>
                      <td className="py-2 text-right tabular-nums">{brl(a.expenses)}</td><td className="py-2 text-right tabular-nums">{brl(a.commissions)}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{signed(a.estimatedProfit)}</td>
                    </tr>
                  ))}
                  {!activity && !barberId && (
                    <tr className="font-semibold"><td className="py-2">Total</td>
                      <td className="py-2 text-right tabular-nums">{brl(t.grossRevenue)}</td><td className="py-2 text-right tabular-nums">{brl(t.received)}</td>
                      <td className="py-2 text-right tabular-nums">{brl(t.receivable)}</td><td className="py-2 text-right tabular-nums">{brl(t.fees)}</td>
                      <td className="py-2 text-right tabular-nums">{brl(t.expenses)}</td><td className="py-2 text-right tabular-nums">{brl(t.commissions)}</td>
                      <td className="py-2 text-right tabular-nums">{signed(t.estimatedProfit)}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-zinc-500">Cada valor entra uma vez: o serviço coberto pelo VIP conta na mensalidade, não no atendimento; estornos saem dos totais.</p>
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Por barbeiro</h3>
            {!data.byBarber.length ? <p className="text-sm text-zinc-500">Nenhum atendimento concluído no período.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <caption className="sr-only">Serviços e comissões por barbeiro</caption>
                  <thead><tr className="border-b border-zinc-800 text-left text-zinc-400"><th className="py-2 font-normal">Barbeiro</th><th className="py-2 text-right font-normal">Serviços</th><th className="py-2 text-right font-normal">Valor bruto</th><th className="py-2 text-right font-normal">Comissão</th><th className="py-2 text-right font-normal">Restante (barbearia)</th></tr></thead>
                  <tbody>{data.byBarber.map((b) => (
                    <tr key={b.barberId} className="border-b border-zinc-900"><td className="py-2">{b.name}</td><td className="py-2 text-right tabular-nums">{b.services}</td>
                      <td className="py-2 text-right tabular-nums">{brl(b.gross)}</td><td className="py-2 text-right tabular-nums">{brl(b.commission)}</td><td className="py-2 text-right tabular-nums">{brl(b.remaining)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
