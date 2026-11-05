import { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { adminApi } from '../../services/api';
import { brl } from '../../services/calendar';
import { ErrorBlock, Skeleton } from '../ui/Spinner';
import { Kpi, signed } from './finance/shared';

// Pendências: cor + ícone + texto (a situação nunca depende só da cor).
const LEVEL = {
  critical: [AlertOctagon, 'border-red-700/60 text-red-300', 'Urgente'],
  serious: [AlertTriangle, 'border-amber-700/60 text-amber-300', 'Importante'],
  warning: [AlertTriangle, 'border-gold/40 text-gold', 'Atenção'],
  info: [Info, 'border-zinc-700 text-zinc-300', 'Informativo'],
};
const brDate = (iso) => iso.split('-').reverse().join('/');

// Visão geral do admin: o que precisa de ação agora + números reais do mês, de todos os módulos.
export default function Overview({ onOpen }) {
  const [d, setD] = useState(null);
  const [state, setState] = useState('loading');
  const load = useCallback(() => { setState('loading'); adminApi.overview().then((x) => { setD(x); setState('ready'); }).catch(() => setState('error')); }, []);
  useEffect(() => { load(); }, [load]);

  if (state === 'loading') return <div role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><span className="sr-only">Carregando indicadores...</span>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar a visão geral." onRetry={load} />;
  const f = d.finance, m = d.appointments.month;
  return (
    <div className="space-y-8">
      <section aria-labelledby="ov-att">
        <h2 id="ov-att" className="mb-3 text-lg font-semibold">Precisa de atenção</h2>
        {!d.attention.length ? <p className="panel text-sm text-zinc-400">Tudo em dia. Nenhuma pendência agora.</p> : (
          <ul className="space-y-2">
            {d.attention.map((a, i) => {
              const [Icon, cls, label] = LEVEL[a.level];
              return (
                <li key={i}>
                  <button onClick={() => onOpen(a.area, a.view)} className={`panel flex w-full items-center gap-3 !py-3 text-left transition-colors hover:bg-stone-900 ${cls}`}>
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="sr-only">{label}:</span>
                    <span className="flex-1 text-sm text-zinc-200">{a.text}</span><ArrowRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="ov-fin">
        <h2 id="ov-fin" className="mb-3 text-lg font-semibold">Financeiro do mês <span className="text-sm font-normal text-zinc-500">({brDate(d.period.from)} a {brDate(d.period.to)})</span></h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Faturamento bruto" value={brl(f.grossRevenue)} hint={`Recebido ${brl(f.received)} · a receber ${brl(f.receivable)}`} />
          <Kpi label="Despesas" value={brl(f.expenses)} hint={`A pagar ${brl(f.expensesPending)}`} />
          <Kpi label="Comissões" value={brl(f.commissions)} hint={`Pendentes ${brl(f.commissionsPending)}`} />
          <Kpi emphasis label="Lucro estimado" value={signed(f.estimatedProfit)} hint="Faturamento − taxas − despesas − comissões" />
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-zinc-400">
          {d.byActivity.filter((a) => a.grossRevenue).map((a) => <li key={a.activity}>{{ barbershop: 'Barbearia', vip: 'VIP', store: 'Loja', events: 'Eventos', other: 'Outros' }[a.activity]}: <span className="text-zinc-200">{brl(a.grossRevenue)}</span></li>)}
        </ul>
      </section>

      <section aria-labelledby="ov-op">
        <h2 id="ov-op" className="mb-3 text-lg font-semibold">Operação</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Agendamentos hoje" value={d.appointments.today} hint={`Próximos 7 dias: ${d.appointments.next7Days}`} />
          <Kpi label="Atendimentos no mês" value={m.completed ?? 0} hint={`Faltas ${m.no_show ?? 0} · cancelados ${m.cancelled ?? 0}`} />
          <Kpi label="Pedidos da loja" value={d.orders.toSeparate} hint={`para separar · ${d.orders.readyForPickup} prontos para retirar · ${d.orders.awaitingPayment} aguardando pagamento`} />
          <Kpi label="Assinantes VIP" value={d.vip.active} hint={`ativos · ${d.vip.overdue} em atraso · ${d.vip.pending} aguardando`} />
          <Kpi label="Clientes" value={d.clients} hint={`${d.barbers} barbeiro(s) ativo(s)`} />
          <Kpi label="Estoque" value={d.stock.out} hint={`variação(ões) esgotada(s) · ${d.stock.low} com estoque baixo`} />
          <div className="panel sm:col-span-2">
            <p className="text-sm text-zinc-400">Próximos eventos</p>
            {!d.nextEvents.length ? <p className="mt-1 text-sm text-zinc-500">Nenhum evento publicado.</p>
              : <ul className="mt-1 space-y-1 text-sm">{d.nextEvents.map((e) => <li key={e.id}>{brDate(e.date)} {e.startTime} · {e.title}</li>)}</ul>}
          </div>
        </div>
      </section>
    </div>
  );
}
