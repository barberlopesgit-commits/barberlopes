import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { adminManageApi } from '../../services/api';
import { brl, formatDateBR, toISODate } from '../../services/calendar';
import { useShop } from '../../context/ShopContext';
import { useToast } from '../../context/ToastContext';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock } from '../ui/Spinner';

const STATUS = { confirmed: ['Confirmado', 'text-gold'], completed: ['Concluído', 'text-green-400'], no_show: ['Faltou', 'text-red-300'], cancelled: ['Cancelado', 'text-zinc-500'] };

// Agenda geral: todos os barbeiros num dia, com filtros. Cancelar avisa o cliente pelo WhatsApp.
export default function AppointmentsAdmin() {
  const toast = useToast();
  const { barbers } = useShop();
  const [date, setDate] = useState(toISODate(new Date()));
  const [barberId, setBarberId] = useState('');
  const [status, setStatus] = useState('');
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [cancelling, setCancelling] = useState(null);
  const load = useCallback(() => {
    setState('loading');
    adminManageApi.appointments({ from: date, to: date, ...(barberId && { barberId }), ...(status && { status }) })
      .then((d) => { setList(d.appointments); setState('ready'); }).catch(() => setState('error'));
  }, [date, barberId, status]);
  useEffect(() => { load(); }, [load]);
  const shift = (n) => { const [y, m, d] = date.split('-').map(Number); setDate(toISODate(new Date(y, m - 1, d + n))); };
  const active = list.filter((a) => a.status !== 'cancelled');

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Agendamentos</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-2">
          <button className="btn-outline !px-3 !py-2" onClick={() => shift(-1)} aria-label="Dia anterior"><ChevronLeft className="h-4 w-4" /></button>
          <input type="date" aria-label="Dia" className="input !py-1.5" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="btn-outline !px-3 !py-2" onClick={() => shift(1)} aria-label="Próximo dia"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <select aria-label="Barbeiro" className="input !w-auto !py-1.5" value={barberId} onChange={(e) => setBarberId(e.target.value)}><option value="">Todos os barbeiros</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select aria-label="Situação" className="input !w-auto !py-1.5" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todas as situações</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <p className="text-sm text-zinc-400">{formatDateBR(date)} · {active.length} atendimento(s) · {brl(active.reduce((s, a) => s + a.price, 0))} em serviços</p>
      {state === 'loading' && <LoadingBlock lines={4} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar a agenda." onRetry={load} />}
      {state === 'ready' && !list.length && <div className="panel text-zinc-400">Nenhum agendamento neste dia.</div>}
      {state === 'ready' && list.length > 0 && (
        <ul className="space-y-2">
          {list.map((a) => (
            <li key={a.id} className={`panel flex flex-wrap items-center gap-3 !py-3 ${a.status === 'cancelled' ? 'opacity-50' : ''}`}>
              <span className="w-28 font-serif text-lg text-gold">{a.time}<span className="text-sm text-zinc-500"> – {a.endTime}</span></span>
              <div className="min-w-0 flex-1"><p className="font-semibold">{a.clientName} <span className={`ml-2 text-xs ${STATUS[a.status][1]}`}>{STATUS[a.status][0]}</span></p>
                <p className="text-sm text-zinc-400">{a.serviceName} · {a.barberName} · {brl(a.price)}{a.clientPhone ? ` · ${a.clientPhone}` : ''}</p></div>
              {a.status === 'confirmed' && <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setCancelling(a)}><X className="h-4 w-4" />Cancelar</button>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} danger title="Cancelar este agendamento?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={cancelling ? `${cancelling.clientName} · ${cancelling.serviceName} com ${cancelling.barberName}, ${cancelling.time}. O cliente é avisado pelo WhatsApp e o horário fica livre.` : ''}
        onConfirm={async () => { await adminManageApi.cancelAppointment(cancelling.id); toast.success('Agendamento cancelado.'); load(); }} />
    </div>
  );
}
