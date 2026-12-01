import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, MessageCircle, Bell, CalendarCheck, CalendarDays, Clock, ConciergeBell, Link2, User, Wallet } from 'lucide-react';
import MyCommissions from '../components/barber/MyCommissions';
import HoursEditor from '../components/barber/HoursEditor';
import { useAuth } from '../context/AuthContext';
import { useShop } from '../context/ShopContext';
import { useToast } from '../context/ToastContext';
import { barberApi, errorMessage, USE_MOCK } from '../services/api';
import { BARBERS as MOCK_BARBERS } from '../data/shop';
import { formatDateBR, toISODate } from '../services/calendar';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';
import DayAgenda from '../components/barber/DayAgenda';
import { Profile } from './Dashboard';
import Reception from '../components/reception/Reception';

const NOTIF_STATUS = { sent: ['Enviado', 'text-green-400'], failed: ['Falhou', 'text-red-400'], skipped: ['Sem número', 'text-zinc-500'] };
const TABS = [
  { id: 'agenda', label: 'Agenda do dia', icon: CalendarDays },
  { id: 'reception', label: 'Recepção', icon: ConciergeBell },
  { id: 'hours', label: 'Meus horários', icon: Clock },
  { id: 'commissions', label: 'Minhas comissões', icon: Wallet },
  { id: 'notifs', label: 'Avisos', icon: Bell },
  { id: 'google', label: 'Google Agenda', icon: Link2 },
  { id: 'profile', label: 'Meu perfil', icon: User },
];

export default function BarberPanel() {
  const { user } = useAuth();
  const { shop, barbers } = useShop();
  const toast = useToast();
  const [params] = useSearchParams();
  const barber = barbers.find((b) => b.id === user.barberId);
  const [tab, setTab] = useState(params.get('google') ? 'google' : 'agenda');
  const [date, setDate] = useState(toISODate(new Date()));
  const [data, setData] = useState({ appointments: [], blocks: [], hours: null });
  const [agendaState, setAgendaState] = useState('loading');
  const [notifs, setNotifs] = useState([]);
  const [google, setGoogle] = useState({ connected: false, configured: true });
  const [busyKey, setBusyKey] = useState(null); // ação em andamento (evita cliques repetidos)
  const [cancelling, setCancelling] = useState(null);

  // silent: recarrega sem trocar a lista pelo esqueleto (usado depois de uma ação)
  const loadAgenda = useCallback((silent) => {
    if (!silent) setAgendaState('loading');
    return barberApi.agenda(date).then((d) => { setData(d); setAgendaState('ready'); }).catch(() => setAgendaState('error'));
  }, [date]);
  useEffect(() => { loadAgenda(); }, [loadAgenda]);
  useEffect(() => {
    barberApi.notifications().then(setNotifs).catch(() => {});
    barberApi.googleStatus().then(setGoogle).catch(() => {});
  }, [tab]);
  useEffect(() => {
    if (params.get('google') === 'error') toast.error('Não foi possível conectar o Google Agenda. Tente de novo.');
  }, [params, toast]);

  const shift = (n) => { const [y, m, d] = date.split('-').map(Number); setDate(toISODate(new Date(y, m - 1, d + n))); };
  const act = async (key, fn, okMessage) => {
    if (busyKey) return;
    setBusyKey(key);
    try { const r = await fn(); toast.success(typeof okMessage === 'function' ? okMessage(r) : okMessage); await loadAgenda(true); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setBusyKey(null); }
  };
  const actions = {
    setStatus: barberApi.setStatus,
    removeBlock: barberApi.unblock,
    dayOff: () => barberApi.dayOff(date),
    // Chamado pelo modal de bloqueio: erros sobem para o modal mostrar sem fechar.
    addBlock: async (b) => { await barberApi.block({ date, ...b }); toast.success(`Horário ${b.start} às ${b.end} bloqueado.`); await loadAgenda(true); },
  };
  const toggleGoogle = async () => {
    setBusyKey('google');
    try {
      if (google.connected) { await barberApi.googleDisconnect(); toast.success('Google Agenda desconectado.'); }
      else await barberApi.googleConnect(); // com o backend, redireciona para o Google
      setGoogle(await barberApi.googleStatus());
    } catch (err) { toast.error(errorMessage(err)); }
    finally { setBusyKey(null); }
  };
  const mockWhatsapp = USE_MOCK && MOCK_BARBERS.find((b) => b.id === user.barberId)?.whatsapp;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-3xl font-bold">Painel do barbeiro</h1>
      <p className="mt-1 text-zinc-400">{user.name}{barber?.role ? ` · ${barber.role}` : ''}</p>

      <div className="mt-6 flex flex-wrap gap-x-2 border-b border-amber-900/30" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 transition-colors duration-300 ${tab === id ? 'border-gold text-gold' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
            <Icon className="h-4 w-4" />{label}{id === 'notifs' && notifs.length > 0 ? ` (${notifs.length})` : ''}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {tab === 'agenda' && (
          <>
            {!google.connected && google.configured && (
              <div className="panel mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">Conecte seu Google Agenda para receber cada horário direto no celular.</p>
                <button className="btn-outline !py-2" onClick={() => setTab('google')}>Conectar agora</button>
              </div>
            )}
            <div className="mb-4 flex items-center justify-between">
              <button className="btn-outline !px-3 !py-2" onClick={() => shift(-1)} aria-label="Dia anterior"><ChevronLeft className="h-4 w-4" /></button>
              <div className="text-center">
                <p className="font-serif text-xl">{formatDateBR(date)}</p>
                {date !== toISODate(new Date()) && <button className="text-sm text-gold" onClick={() => setDate(toISODate(new Date()))}>Voltar para hoje</button>}
              </div>
              <button className="btn-outline !px-3 !py-2" onClick={() => shift(1)} aria-label="Próximo dia"><ChevronRight className="h-4 w-4" /></button>
            </div>

            {agendaState === 'loading' && <LoadingBlock label="Carregando agenda..." lines={5} />}
            {agendaState === 'error' && <ErrorBlock message="Não foi possível carregar a agenda." onRetry={() => loadAgenda()} />}
            {agendaState === 'ready' && (
              <DayAgenda data={data} user={user} shopName={shop?.name ?? 'barbearia'}
                busyKey={busyKey} act={act} onCancel={setCancelling} actions={actions} />
            )}
          </>
        )}

        {tab === 'reception' && <Reception />}
        {tab === 'hours' && <HoursEditor load={barberApi.hours} save={barberApi.saveHours} />}
        {tab === 'commissions' && <MyCommissions />}

        {tab === 'notifs' && (
          <div className="space-y-3">
            <p className="text-sm text-zinc-500">{USE_MOCK ? 'Modo simulado: estes avisos não são enviados de verdade.' : 'Mensagens de WhatsApp enviadas automaticamente pelo sistema (últimas 50).'}</p>
            {!notifs.length && <div className="panel">Nenhum aviso ainda.</div>}
            {notifs.map((n) => (
              <div key={n.id} className="panel flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p>{n.message}</p>
                  <p className="text-xs text-zinc-500">
                    {new Date(n.createdAt).toLocaleString('pt-BR')}
                    {NOTIF_STATUS[n.status] && <span className={`ml-2 ${NOTIF_STATUS[n.status][1]}`}>· {NOTIF_STATUS[n.status][0]}</span>}
                  </p>
                </div>
                {mockWhatsapp && <a className="btn-outline !py-2 text-sm" target="_blank" rel="noreferrer" href={`https://wa.me/${mockWhatsapp}?text=${encodeURIComponent(n.message)}`}><MessageCircle className="h-4 w-4" />Testar no WhatsApp</a>}
              </div>
            ))}
          </div>
        )}

        {tab === 'profile' && (
          <div className="max-w-xl space-y-3">
            <Profile />
            <p className="text-xs text-zinc-500">A foto aparece para os clientes na hora de escolher o barbeiro. O WhatsApp que recebe os avisos de agendamento é o cadastrado pela barbearia em Equipe.</p>
          </div>
        )}

        {tab === 'google' && (
          <div className="panel max-w-xl space-y-4">
            <h2 className="flex items-center gap-2 text-xl"><CalendarCheck className="h-5 w-5 text-gold" />Google Agenda</h2>
            {params.get('google') === 'connected' && google.connected && <p className="text-sm text-green-400">Conta conectada com sucesso.</p>}
            {!google.configured ? (
              <p className="text-zinc-400">A integração com o Google Agenda ainda não foi configurada no servidor. Fale com o administrador.</p>
            ) : google.connected ? (
              <p>Conectado como <strong>{google.email}</strong>. Os novos agendamentos aparecem automaticamente na sua agenda, e os cancelados são removidos.</p>
            ) : (
              <>
                <p>Conecte sua conta Google uma única vez. Depois disso, cada horário marcado cai direto na sua agenda, com nome do cliente, serviços, dia e hora.</p>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-400">
                  <li>Clique em conectar.</li>
                  <li>Escolha sua conta Google e permita o acesso à agenda.</li>
                  <li>Você volta para este painel já conectado.</li>
                </ol>
              </>
            )}
            {google.configured && (
              <button className={google.connected ? 'btn-outline' : 'btn-gold'} onClick={toggleGoogle} disabled={busyKey === 'google'}>
                {busyKey === 'google' ? <><Spinner />Aguarde...</> : google.connected ? 'Desconectar conta' : 'Conectar minha conta Google'}
              </button>
            )}
            {USE_MOCK && <p className="text-xs text-zinc-600">Modo simulado: o botão apenas marca como conectado.</p>}
          </div>
        )}
      </div>

      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} danger
        title="Cancelar este agendamento?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={cancelling ? `${cancelling.clientName} · ${cancelling.serviceName}, ${cancelling.time} às ${cancelling.endTime}. O cliente é avisado pelo WhatsApp.` : ''}
        onConfirm={async () => { await barberApi.setStatus(cancelling.id, 'cancelled'); toast.success('Agendamento cancelado.'); loadAgenda(true); }} />
      <p className="mt-10 text-sm text-zinc-500"><Link to="/" className="hover:text-gold">Voltar ao site</Link></p>
    </div>
  );
}
