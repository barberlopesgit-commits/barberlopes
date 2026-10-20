import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Lock, Unlock, Check, X, UserX, MessageCircle, Bell, CalendarCheck, CalendarDays, Link2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { barberApi } from '../services/api';
import { BARBERS, SHOP } from '../data/shop';
import { formatDateBR, toISODate } from '../services/calendar';

const STATUS = {
  confirmed: ['Confirmado', 'text-gold border-gold/50'],
  completed: ['Concluído', 'text-green-400 border-green-500/50'],
  no_show: ['Faltou', 'text-red-400 border-red-500/50'],
};
const TABS = [
  { id: 'agenda', label: 'Agenda do dia', icon: CalendarDays },
  { id: 'notifs', label: 'Avisos', icon: Bell },
  { id: 'google', label: 'Google Agenda', icon: Link2 },
];
const waClient = (phone, text) => `https://wa.me/55${(phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

export default function BarberPanel() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const barber = BARBERS.find((b) => b.id === user.barberId);
  const [tab, setTab] = useState(params.get('google') ? 'google' : 'agenda');
  const [date, setDate] = useState(toISODate(new Date()));
  const [data, setData] = useState({ appointments: [], blocks: [] });
  const [notifs, setNotifs] = useState([]);
  const [google, setGoogle] = useState({ connected: false });
  const [working, setWorking] = useState(false);

  const loadAgenda = useCallback(() => barberApi.agenda(date).then(setData), [date]);
  useEffect(() => { loadAgenda(); }, [loadAgenda, tab]);
  useEffect(() => { barberApi.notifications().then(setNotifs); barberApi.googleStatus().then(setGoogle); }, [tab]);

  const shift = (n) => { const [y, m, d] = date.split('-').map(Number); setDate(toISODate(new Date(y, m - 1, d + n))); };
  const act = async (fn) => { await fn(); loadAgenda(); };
  const toggleGoogle = async () => {
    setWorking(true);
    try { await (google.connected ? barberApi.googleDisconnect() : barberApi.googleConnect()); setGoogle(await barberApi.googleStatus()); }
    finally { setWorking(false); }
  };
  const hours = Array.from({ length: SHOP.closeHour - SHOP.openHour }, (_, i) => `${String(SHOP.openHour + i).padStart(2, '0')}:00`);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-3xl font-bold">Painel do barbeiro</h1>
      <p className="mt-1 text-zinc-400">{user.name}{barber ? ` · ${barber.role}` : ''}</p>

      <div className="mt-6 flex gap-2 overflow-x-auto border-b border-amber-900/30" role="tablist">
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
            {!google.connected && (
              <div className="panel mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">Conecte seu Google Agenda para receber cada horário direto no celular.</p>
                <button className="btn-outline !py-2" onClick={() => setTab('google')}>Conectar agora</button>
              </div>
            )}
            <div className="mb-4 flex items-center justify-between">
              <button className="btn-outline !px-3 !py-2" onClick={() => shift(-1)} aria-label="Dia anterior"><ChevronLeft className="h-4 w-4" /></button>
              <div className="text-center">
                <p className="font-serif text-xl capitalize">{formatDateBR(date)}</p>
                {date !== toISODate(new Date()) && <button className="text-sm text-gold" onClick={() => setDate(toISODate(new Date()))}>Voltar para hoje</button>}
              </div>
              <button className="btn-outline !px-3 !py-2" onClick={() => shift(1)} aria-label="Próximo dia"><ChevronRight className="h-4 w-4" /></button>
            </div>

            <ul className="space-y-2">
              {hours.map((t) => {
                const a = data.appointments.find((x) => x.time === t);
                const b = data.blocks.find((x) => x.time === t);
                return (
                  <li key={t} className="panel flex flex-wrap items-center gap-4 !py-3">
                    <span className="w-14 font-serif text-lg text-gold">{t}</span>
                    {a ? (
                      <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold">{a.clientName} <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs ${STATUS[a.status]?.[1]}`}>{STATUS[a.status]?.[0]}</span></p>
                          <p className="text-sm text-zinc-400">{a.serviceName} · {a.duration} min{a.googleSynced ? ' · na sua Google Agenda' : ''}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {a.clientPhone && <a className="btn-outline !px-3 !py-2 text-sm" target="_blank" rel="noreferrer" href={waClient(a.clientPhone, `Olá, ${a.clientName}! Aqui é o ${user.name} da ${SHOP.name}. Seu horário: ${t}.`)}><MessageCircle className="h-4 w-4" />Cliente</a>}
                          {a.status === 'confirmed' && (
                            <>
                              <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => act(() => barberApi.setStatus(a.id, 'completed'))}><Check className="h-4 w-4" />Concluir</button>
                              <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => act(() => barberApi.setStatus(a.id, 'no_show'))}><UserX className="h-4 w-4" />Faltou</button>
                              <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => window.confirm('Cancelar este agendamento?') && act(() => barberApi.setStatus(a.id, 'cancelled'))}><X className="h-4 w-4" />Cancelar</button>
                            </>
                          )}
                        </div>
                      </div>
                    ) : b ? (
                      <div className="flex flex-1 items-center justify-between gap-3">
                        <p className="flex items-center gap-2 text-zinc-400"><Lock className="h-4 w-4" />{b.reason || 'Horário bloqueado'}</p>
                        <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => act(() => barberApi.unblock(b.id))}><Unlock className="h-4 w-4" />Liberar</button>
                      </div>
                    ) : (
                      <div className="flex flex-1 items-center justify-between gap-3">
                        <p className="text-zinc-500">Livre</p>
                        <button className="text-sm text-zinc-400 transition-colors hover:text-gold" onClick={() => act(() => barberApi.block({ date, time: t, reason: 'Horário bloqueado' }))}><Lock className="mr-1 inline h-4 w-4" />Bloquear</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {tab === 'notifs' && (
          <div className="space-y-3">
            <p className="text-sm text-zinc-500">Simulação do aviso que o barbeiro recebe no WhatsApp a cada novo agendamento. Com o backend, o envio é automático.</p>
            {!notifs.length && <div className="panel">Nenhum aviso ainda. Faça um agendamento como cliente com este barbeiro para ver o aviso chegar.</div>}
            {notifs.map((n) => (
              <div key={n.id} className="panel flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p>{n.message}</p>
                  <p className="text-xs text-zinc-500">{new Date(n.createdAt).toLocaleString('pt-BR')}</p>
                </div>
                {barber?.whatsapp && <a className="btn-outline !py-2 text-sm" target="_blank" rel="noreferrer" href={`https://wa.me/${barber.whatsapp}?text=${encodeURIComponent(n.message)}`}><MessageCircle className="h-4 w-4" />Testar no WhatsApp</a>}
              </div>
            ))}
          </div>
        )}

        {tab === 'google' && (
          <div className="panel max-w-xl space-y-4">
            <h2 className="flex items-center gap-2 text-xl"><CalendarCheck className="h-5 w-5 text-gold" />Google Agenda</h2>
            {params.get('google') === 'connected' && <p className="text-sm text-green-400">Conta conectada com sucesso.</p>}
            {google.connected ? (
              <p>Conectado como <strong>{google.email}</strong>. Os novos agendamentos aparecem automaticamente na sua agenda, e os cancelados são removidos.</p>
            ) : (
              <>
                <p>Conecte sua conta Google uma única vez. Depois disso, cada horário marcado cai direto na sua agenda, com nome do cliente, serviço, dia e hora.</p>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-400">
                  <li>Clique em conectar.</li>
                  <li>Escolha sua conta Google e permita o acesso à agenda.</li>
                  <li>Você volta para este painel já conectado.</li>
                </ol>
              </>
            )}
            <button className={google.connected ? 'btn-outline' : 'btn-gold'} onClick={toggleGoogle} disabled={working}>
              {working ? 'Aguarde...' : google.connected ? 'Desconectar conta' : 'Conectar minha conta Google'}
            </button>
            <p className="text-xs text-zinc-600">Modo simulado: o botão apenas marca como conectado. Com o backend, abre a tela real de autorização do Google.</p>
          </div>
        )}
      </div>
      <p className="mt-10 text-sm text-zinc-500"><Link to="/" className="hover:text-gold">Voltar ao site</Link></p>
    </div>
  );
}
