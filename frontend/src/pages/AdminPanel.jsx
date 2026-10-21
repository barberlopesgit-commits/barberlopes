import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CalendarClock, Users, Scissors, CheckCircle2, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { adminApi } from '../services/api';
import { brl } from '../services/calendar';
import { ErrorBlock, Skeleton } from '../components/ui/Spinner';

const Stat = ({ icon: Icon, label, value, hint }) => (
  <div className="panel">
    <p className="flex items-center gap-2 text-sm text-zinc-400"><Icon className="h-4 w-4 text-gold" />{label}</p>
    <p className="mt-2 font-serif text-3xl text-zinc-50">{value}</p>
    {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
  </div>
);

// Painel administrativo. Começa com a visão geral real do banco; cada módulo novo ganha sua aba aqui.
export default function AdminPanel() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading');

  const load = useCallback(() => {
    setStatus('loading');
    adminApi.overview().then((d) => { setData(d); setStatus('ready'); }).catch(() => setStatus('error'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const m = data?.appointments.month ?? {};
  const fmt = (iso) => iso.split('-').reverse().join('/');

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold">Administração</h1>
      <p className="mt-1 text-zinc-400">{user.name}</p>

      <h2 className="mt-8 text-xl font-semibold">Visão geral</h2>
      {status === 'loading' && (
        <div role="status" className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><span className="sr-only">Carregando indicadores...</span>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
      )}
      {status === 'error' && <div className="mt-4"><ErrorBlock message="Não foi possível carregar os indicadores." onRetry={load} /></div>}
      {status === 'ready' && (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat icon={CalendarDays} label="Agendamentos hoje" value={data.appointments.today} />
            <Stat icon={CalendarClock} label="Confirmados nos próximos 7 dias" value={data.appointments.next7Days} />
            <Stat icon={CheckCircle2} label="Atendimentos concluídos no mês" value={m.completed ?? 0}
              hint={`Faltas: ${m.no_show ?? 0} · Cancelados: ${m.cancelled ?? 0}`} />
            <Stat icon={Wallet} label="Serviços concluídos no mês" value={brl(data.completedServicesMonth)}
              hint="Valor de tabela dos serviços. Entradas de caixa ficam no módulo financeiro." />
            <Stat icon={Users} label="Clientes cadastrados" value={data.clients} />
            <Stat icon={Scissors} label="Barbeiros ativos" value={data.barbers} />
          </div>
          <p className="mt-3 text-xs text-zinc-500">Período do mês: {fmt(data.period.from)} a {fmt(data.period.to)}.</p>
        </>
      )}
    </div>
  );
}
