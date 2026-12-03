import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardList, ShoppingCart, X } from 'lucide-react';
import { adminManageApi, errorMessage } from '../../services/api';
import { brl, formatDateBR, toISODate } from '../../services/calendar';
import { useShop } from '../../context/ShopContext';
import { useToast } from '../../context/ToastContext';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock } from '../ui/Spinner';
import { brDate } from './finance/shared';
import ComandaModal, { METHODS } from './ComandaModal';
import { ServiceList, VipNote } from './VipBadges';
const STATUS = { confirmed: ['Confirmado', 'text-gold'], completed: ['Concluído', 'text-green-400'], no_show: ['Faltou', 'text-red-300'], cancelled: ['Cancelado', 'text-zinc-500'] };

// Agenda geral: todos os barbeiros num dia, com filtros. O dono conclui ao receber no caixa (registrando a forma)
// e pode cancelar (o cliente é avisado pelo WhatsApp).
export default function AppointmentsAdmin({ view }) {
  const toast = useToast();
  const { barbers } = useShop();
  const [date, setDate] = useState(toISODate(new Date()));
  const [barberId, setBarberId] = useState('');
  const [status, setStatus] = useState('');
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [cancelling, setCancelling] = useState(null);
  const [paying, setPaying] = useState(null); // id do agendamento sendo concluído/registrado
  const [comanda, setComanda] = useState(null); // atendimento com a comanda aberta
  const [newSale, setNewSale] = useState(false); // venda sem agendamento (itens ou corte no balcão)
  const today = toISODate(new Date());
  const [pendingOnly, setPendingOnly] = useState(view === 'pending'); // veio do aviso: só os que aguardam recebimento
  useEffect(() => { setPendingOnly(view === 'pending'); }, [view]);
  // Só o dono conclui: ao receber no caixa escolhe a forma; LATER conclui deixando a receber.
  const complete = async (a, choice) => {
    setPaying(a.id);
    const method = choice === 'LATER' || choice === 'FREE' ? undefined : choice;
    try {
      await adminManageApi.completeAppointment(a.id, method);
      toast.success(method ? `${a.status === 'confirmed' ? 'Atendimento concluído. ' : ''}Pagamento: ${METHODS[method]}.` : 'Atendimento concluído.');
      load();
    } catch (err) { toast.error(errorMessage(err)); } finally { setPaying(null); }
  };
  const MethodSelect = ({ a, placeholder, extra }) => (
    <select aria-label={`Pagamento de ${a.clientName}`} className="input w-full !py-1.5 text-sm" disabled={paying === a.id} value="" onChange={(e) => e.target.value && complete(a, e.target.value)}>
      <option value="">{placeholder}</option>
      {Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      {extra}
    </select>
  );
  const load = useCallback(() => {
    setState('loading');
    adminManageApi.appointments(pendingOnly ? { pending: 'true' } : { from: date, to: date, ...(barberId && { barberId }), ...(status && { status }) })
      .then((d) => { setList(d.appointments); setState('ready'); }).catch(() => setState('error'));
  }, [pendingOnly, date, barberId, status]);
  useEffect(() => { load(); }, [load]);
  const shift = (n) => { const [y, m, d] = date.split('-').map(Number); setDate(toISODate(new Date(y, m - 1, d + n))); };
  const active = list.filter((a) => a.status !== 'cancelled');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Agendamentos</h2>
        <button className="btn-gold !py-2 text-sm" onClick={() => setNewSale(true)}><ShoppingCart className="h-4 w-4" />Nova venda</button>
      </div>
      {pendingOnly && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-amber-300">Aguardando recebimento e confirmação no caixa. Se o cliente já pagou, escolha a forma de pagamento para dar baixa.</p>
          <button className="btn-outline !py-1.5 text-sm" onClick={() => setPendingOnly(false)}>Ver agenda do dia</button>
        </div>
      )}
      {!pendingOnly && <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-2">
          <button className="btn-outline !px-3 !py-2" onClick={() => shift(-1)} aria-label="Dia anterior"><ChevronLeft className="h-4 w-4" /></button>
          <input type="date" aria-label="Dia" className="input !py-1.5" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="btn-outline !px-3 !py-2" onClick={() => shift(1)} aria-label="Próximo dia"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <select aria-label="Barbeiro" className="input !w-auto !py-1.5" value={barberId} onChange={(e) => setBarberId(e.target.value)}><option value="">Todos os barbeiros</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select aria-label="Situação" className="input !w-auto !py-1.5" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todas as situações</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>}
      {pendingOnly
        ? state === 'ready' && <p className="text-sm text-zinc-400">{list.length} atendimento(s) · {brl(list.reduce((s, a) => s + (a.payment?.amount ?? 0), 0))} a receber</p>
        : <p className="text-sm text-zinc-400">{formatDateBR(date)} · {active.length} atendimento(s) · {brl(active.reduce((s, a) => s + a.price, 0))} em serviços</p>}
      {state === 'loading' && <LoadingBlock lines={4} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar a agenda." onRetry={load} />}
      {state === 'ready' && !list.length && <div className="panel text-zinc-400">{pendingOnly ? 'Nenhum atendimento aguardando recebimento.' : 'Nenhum agendamento neste dia.'}</div>}
      {state === 'ready' && list.length > 0 && (
        <ul className="space-y-2">
          {list.map((a) => (
            <li key={a.id} className={`panel flex flex-col gap-3 !py-3 sm:flex-row sm:items-center ${a.status === 'cancelled' ? 'opacity-50' : ''}`}>
              <div className="flex min-w-0 flex-1 gap-3">
                <span className="w-24 shrink-0 font-serif text-lg text-gold">{pendingOnly && <span className="block text-sm text-zinc-300">{brDate(a.date)}</span>}{a.time}<span className="block text-sm text-zinc-500">até {a.endTime}</span></span>
                <div className="min-w-0 flex-1"><p className="font-semibold">{a.clientName} <span className={`ml-2 text-xs ${STATUS[a.status][1]}`}>{STATUS[a.status][0]}</span>{a.bookedBy && <span className="ml-2 text-xs text-zinc-500">· marcado na recepção por {a.bookedBy}</span>}{a.coupon && <span className="ml-2 text-xs text-gold">· cupom {a.coupon.code}</span>}</p>
                  <p className="text-sm text-zinc-400"><ServiceList a={a} /> · {a.barberName} · {brl(a.price)}{a.clientPhone ? ` · ${a.clientPhone}` : ''}</p>
                  <VipNote vip={a.vip} />
                  {a.services.some((s) => s.extra) && <p className="text-xs text-gold">Na comanda: {a.services.filter((s) => s.extra).map((s) => s.name).join(', ')}</p>}
                  {a.sale && <p className="text-xs text-gold">Venda #{a.sale.number} (Loja): {a.sale.items.map((i) => `${i.description}${i.qty > 1 ? ` ${i.qty}x` : ''}`).join(', ')} · {brl(a.sale.total)}</p>}</div>
              </div>
              {/* Ações em coluna: Comanda, depois concluir/pagamento, depois cancelar */}
              {a.status !== 'cancelled' && a.status !== 'no_show' && (
                <div className="flex w-full shrink-0 flex-col gap-2 sm:w-64">
                  {a.status === 'confirmed' && a.date <= today && <button className="btn-gold w-full !py-1.5 text-sm" onClick={() => setComanda(a)}><ClipboardList className="h-4 w-4" />Comanda</button>}
                  {a.status === 'confirmed' && a.date <= today && (a.toCharge > 0 ? (
                    <>
                      <span className="text-sm text-zinc-300">A cobrar <strong className="text-gold">{brl(a.toCharge)}</strong></span>
                      <MethodSelect a={a} placeholder="Concluir: forma de pagamento" extra={<option value="LATER">Pagar depois (fica a receber)</option>} />
                    </>
                  ) : <button className="btn-outline w-full !py-1.5 text-sm" disabled={paying === a.id} onClick={() => complete(a, 'FREE')}>Concluir (coberto pelo VIP)</button>)}
                  {a.status === 'completed' && !a.payment && <span className="text-sm text-zinc-400">Coberto pelo plano VIP</span>}
                  {a.status === 'completed' && a.payment?.status === 'pending' && (
                    <>
                      <span className="text-sm text-amber-300">A receber {brl(a.payment.amount)}</span>
                      <MethodSelect a={a} placeholder="Registrar pagamento" />
                    </>
                  )}
                  {a.status === 'completed' && a.payment?.status === 'settled' && (
                    <>
                      <span className="text-sm text-green-400">Pago {brl(a.payment.amount)} · {METHODS[a.payment.method] ?? a.payment.method}</span>
                      <MethodSelect a={a} placeholder="Alterar forma" />
                    </>
                  )}
                  {a.status === 'confirmed' && <button className="btn-outline w-full !py-1.5 text-sm" onClick={() => setCancelling(a)}><X className="h-4 w-4" />Cancelar</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {newSale && <ComandaModal onClose={() => setNewSale(false)} onDone={(msg) => { toast.success(msg); setNewSale(false); load(); }} />}
      {comanda && <ComandaModal appointment={comanda} onClose={() => setComanda(null)} onDone={(msg) => { toast.success(msg); setComanda(null); load(); }} />}
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} danger title="Cancelar este agendamento?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={cancelling ? `${cancelling.clientName} · ${cancelling.serviceName} com ${cancelling.barberName}, ${cancelling.time}. O cliente é avisado pelo WhatsApp e o horário fica livre.` : ''}
        onConfirm={async () => { await adminManageApi.cancelAppointment(cancelling.id); toast.success('Agendamento cancelado.'); load(); }} />
    </div>
  );
}
