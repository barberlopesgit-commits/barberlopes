import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CalendarClock, Users, Scissors, CheckCircle2, Wallet, LayoutDashboard, Clock, Images, UtensilsCrossed, Mic2, Shirt, Receipt, Crown, Landmark } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { adminApi } from '../services/api';
import { brl } from '../services/calendar';
import { ErrorBlock, Skeleton } from '../components/ui/Spinner';
import ScheduleSettings from '../components/admin/ScheduleSettings';
import GalleryManager from '../components/admin/GalleryManager';
import MenuManager from '../components/admin/MenuManager';
import EventsManager from '../components/admin/EventsManager';
import ProductsManager from '../components/admin/ProductsManager';
import OrdersManager from '../components/admin/OrdersManager';
import VipManager from '../components/admin/VipManager';
import FinanceManager from '../components/admin/finance/FinanceManager';

const TABS = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'finance', label: 'Financeiro', icon: Landmark },
  { id: 'schedule', label: 'Horários', icon: Clock },
  { id: 'menu', label: 'Cardápio', icon: UtensilsCrossed },
  { id: 'vip', label: 'VIP', icon: Crown },
  { id: 'orders', label: 'Pedidos', icon: Receipt },
  { id: 'store', label: 'Loja', icon: Shirt },
  { id: 'events', label: 'Eventos', icon: Mic2 },
  { id: 'gallery', label: 'Galeria', icon: Images },
];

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
  const [tab, setTab] = useState('overview');
  const [visited, setVisited] = useState({ overview: true });
  const open = (id) => { setTab(id); setVisited((v) => ({ ...v, [id]: true })); };

  const load = useCallback(() => {
    setStatus('loading');
    adminApi.overview().then((d) => { setData(d); setStatus('ready'); }).catch(() => setStatus('error'));
  }, []);
  useEffect(() => { if (tab === 'overview') load(); }, [load, tab]);

  const m = data?.appointments.month ?? {};
  const fmt = (iso) => iso.split('-').reverse().join('/');

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold">Administração</h1>
      <p className="mt-1 text-zinc-400">{user.name}</p>

      <div className="mt-6 flex gap-2 overflow-x-auto border-b border-amber-900/30" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => open(id)}
            className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 transition-colors duration-300 ${tab === id ? 'border-gold text-gold' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>

      {/* Abas já abertas ficam montadas (só escondidas) para não perder rascunhos ao alternar. */}
      <div className="mt-6" hidden={tab !== 'finance'}>{visited.finance && <FinanceManager />}</div>
      <div className="mt-6" hidden={tab !== 'schedule'}>{visited.schedule && <ScheduleSettings />}</div>
      <div className="mt-6" hidden={tab !== 'menu'}>{visited.menu && <MenuManager />}</div>
      <div className="mt-6" hidden={tab !== 'vip'}>{visited.vip && <VipManager />}</div>
      <div className="mt-6" hidden={tab !== 'orders'}>{visited.orders && <OrdersManager />}</div>
      <div className="mt-6" hidden={tab !== 'store'}>{visited.store && <ProductsManager />}</div>
      <div className="mt-6" hidden={tab !== 'events'}>{visited.events && <EventsManager />}</div>
      <div className="mt-6" hidden={tab !== 'gallery'}>{visited.gallery && <GalleryManager />}</div>
      {tab === 'overview' && <>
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
      </>}
    </div>
  );
}
