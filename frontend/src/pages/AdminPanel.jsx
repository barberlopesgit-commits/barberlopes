import { useState } from 'react';
import { CalendarDays, Clock, ConciergeBell, Crown, TicketPercent, Images, Landmark, LayoutDashboard, Megaphone, Mic2, Receipt, Scissors, ShieldCheck, Shirt, ShoppingCart, Users, UserCircle, UsersRound, UtensilsCrossed } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import Overview from '../components/admin/Overview';
import Reception from '../components/reception/Reception';
import AppointmentsAdmin from '../components/admin/AppointmentsAdmin';
import NewSale from '../components/admin/NewSale';
import ClientsAdmin from '../components/admin/ClientsAdmin';
import CrmAdmin from '../components/admin/crm/CrmAdmin';
import TeamAdmin from '../components/admin/TeamAdmin';
import ServicesAdmin from '../components/admin/ServicesAdmin';
import AdminsAdmin from '../components/admin/AdminsAdmin';
import ScheduleSettings from '../components/admin/ScheduleSettings';
import GalleryManager from '../components/admin/GalleryManager';
import MenuManager from '../components/admin/MenuManager';
import EventsManager from '../components/admin/EventsManager';
import ProductsManager from '../components/admin/ProductsManager';
import OrdersManager from '../components/admin/OrdersManager';
import VipManager from '../components/admin/VipManager';
import CouponsAdmin from '../components/admin/CouponsAdmin';
import FinanceManager from '../components/admin/finance/FinanceManager';
import { Profile } from './Dashboard';

const GROUPS = [
  ['Operação', [
    { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
    { id: 'reception', label: 'Recepção', icon: ConciergeBell, C: Reception },
    { id: 'new-sale', label: 'Nova venda', icon: ShoppingCart, C: NewSale },
    { id: 'appointments', label: 'Agendamentos', icon: CalendarDays, C: AppointmentsAdmin },
    { id: 'clients', label: 'Clientes', icon: Users, C: ClientsAdmin },
    { id: 'crm', label: 'CRM', icon: Megaphone, C: CrmAdmin },
  ]],
  ['Vendas', [
    { id: 'orders', label: 'Pedidos', icon: Receipt, C: OrdersManager },
    { id: 'store', label: 'Loja', icon: Shirt, C: ProductsManager },
    { id: 'vip', label: 'VIP', icon: Crown, C: VipManager },
    { id: 'coupons', label: 'Cupons', icon: TicketPercent, C: CouponsAdmin },
  ]],
  ['Conteúdo', [
    { id: 'menu', label: 'Cardápio', icon: UtensilsCrossed, C: MenuManager },
    { id: 'events', label: 'Eventos', icon: Mic2, C: EventsManager },
    { id: 'gallery', label: 'Galeria', icon: Images, C: GalleryManager },
  ]],
  ['Gestão', [
    { id: 'finance', label: 'Financeiro', icon: Landmark, C: FinanceManager },
    { id: 'team', label: 'Equipe', icon: UsersRound, C: TeamAdmin },
    { id: 'services', label: 'Serviços', icon: Scissors, C: ServicesAdmin },
    { id: 'schedule', label: 'Horários', icon: Clock, C: ScheduleSettings },
    { id: 'admins', label: 'Permissões', icon: ShieldCheck, C: AdminsAdmin },
    { id: 'profile', label: 'Meu perfil', icon: UserCircle, C: Profile },
  ]],
];
const TABS = GROUPS.flatMap(([, items]) => items);

// Painel administrativo: menu agrupado (lateral no computador, seletor no celular).
export default function AdminPanel() {
  const { user } = useAuth();
  const [tab, setTab] = useState('overview');
  const [visited, setVisited] = useState({});
  const [view, setView] = useState(null); // filtro pedido pelo aviso da visão geral (ex.: atendimentos aguardando recebimento)
  const open = (id, nextView = null) => { setTab(id); setView(nextView); setVisited((v) => ({ ...v, [id]: true })); window.scrollTo({ top: 0 }); };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold">Administração</h1>
      <p className="mt-1 text-zinc-400">{user.name}</p>

      <label className="mt-6 block md:hidden">
        <span className="sr-only">Área do painel</span>
        <select className="input" value={tab} onChange={(e) => open(e.target.value)}>
          {GROUPS.map(([g, items]) => <optgroup key={g} label={g}>{items.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</optgroup>)}
        </select>
      </label>

      <div className="mt-6 md:flex md:gap-8">
        <nav aria-label="Áreas do painel" className="hidden w-48 shrink-0 md:block">
          {GROUPS.map(([g, items]) => (
            <div key={g} className="mb-5">
              <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">{g}</p>
              <ul>
                {items.map(({ id, label, icon: Icon }) => (
                  <li key={id}>
                    <button onClick={() => open(id)} aria-current={tab === id ? 'page' : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${tab === id ? 'bg-gold/10 text-gold' : 'text-zinc-400 hover:bg-stone-900 hover:text-zinc-200'}`}>
                      <Icon className="h-4 w-4" aria-hidden="true" />{label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          {/* A visão geral recarrega a cada visita; as demais abas ficam montadas (só escondidas) para não perder rascunhos. */}
          {tab === 'overview' && <Overview onOpen={open} />}
          {TABS.filter((t) => t.C).map(({ id, C }) => <div key={id} hidden={tab !== id}>{visited[id] && <C view={view} />}</div>)}
        </div>
      </div>
    </div>
  );
}
