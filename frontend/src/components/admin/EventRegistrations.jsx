import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Undo2, UserPlus, X } from 'lucide-react';
import { adminManageApi, adminRegistrationsApi, errorMessage } from '../../services/api';
import { ClientPicker, METHODS, SellerFields } from './ComandaModal';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { PAYMENT_METHOD } from '../store/orderStatus';
import { REGISTRATION_STATUS, RegistrationBadge } from '../events/registrationStatus';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

// Inscrição feita e paga no balcão: confirma na hora, segura a vaga e lança em Eventos (valor > 0).
function CounterRegistration({ event, onDone, onCancel }) {
  const [client, setClient] = useState(null);
  const [barbers, setBarbers] = useState([]);
  const [form, setForm] = useState({ participantName: '', artistName: '', price: String(event.fee ?? 0).replace('.', ','), method: '', sellerBarberId: '', commissionPct: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { adminManageApi.comandaCatalog().then((c) => setBarbers(c.barbers)).catch(() => {}); }, []);
  const submit = async (e) => {
    e.preventDefault();
    const price = Number(String(form.price).replace(',', '.'));
    const pct = form.sellerBarberId && form.commissionPct !== '' ? Number(String(form.commissionPct).replace(',', '.')) : 0;
    if (!client) { setError('Escolha o cliente (a inscrição fica no nome dele).'); return; }
    if (!Number.isFinite(price) || price < 0) { setError('Valor inválido.'); return; }
    if (price > 0 && !form.method) { setError('Escolha a forma de pagamento.'); return; }
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { setError('Comissão inválida (0 a 100%).'); return; }
    setBusy(true); setError('');
    try {
      await adminManageApi.createSale({ userId: client.id, method: form.method || 'CASH', items: [{ kind: 'event', eventId: event.id, participantName: form.participantName.trim() || undefined, artistName: form.artistName.trim() || undefined, unitPrice: price, sellerBarberId: form.sellerBarberId || null, commissionPct: pct }] });
      onDone(`Inscrição de ${form.participantName.trim() || client.name} confirmada.`);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      <ClientPicker client={client} setClient={setClient} customerName="" setCustomerName={() => {}} required hint="(obrigatório: a inscrição fica no nome dele)" />
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className="label">Nome do participante (se não for o cliente)</span><input className="input" maxLength={80} value={form.participantName} onChange={(e) => setForm({ ...form, participantName: e.target.value })} /></label>
        <label><span className="label">Nome artístico (opcional)</span><input className="input" maxLength={80} value={form.artistName} onChange={(e) => setForm({ ...form, artistName: e.target.value })} /></label>
        <label><span className="label">Valor recebido</span><input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
        <label><span className="label">Forma de pagamento</span>
          <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="">Escolha</option>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <SellerFields form={form} setForm={setForm} barbers={barbers} />
      <p className="text-xs text-zinc-500">Confirma na hora, ocupa uma vaga e o cliente recebe a confirmação no WhatsApp. Pago: entra no financeiro em Eventos. Vale mesmo com as inscrições pelo site fechadas.</p>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-gold !px-3 !py-1.5" disabled={busy}>{busy ? <Spinner /> : <UserPlus className="h-4 w-4" />}Confirmar inscrição</button>
        <button type="button" className="btn-outline !px-3 !py-1.5" onClick={onCancel} disabled={busy}>Voltar</button>
      </div>
    </form>
  );
}

// Inscrever no balcão (botão ao lado de "Novo evento"): escolhe o evento publicado que ainda não passou.
export function CounterRegistrationModal({ events, onClose, onDone }) {
  const [eventId, setEventId] = useState(events.length === 1 ? events[0].id : '');
  const event = events.find((e) => e.id === eventId);
  return (
    <Modal open onClose={onClose} title="Inscrever no balcão" size="max-w-2xl">
      <div className="space-y-4">
        <label className="block text-sm"><span className="label">Evento</span>
          <select className="input" value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">Escolha o evento</option>
            {events.map((e) => {
              const left = e.capacity != null ? Math.max(0, e.capacity - e.seatsTaken) : null;
              return <option key={e.id} value={e.id} disabled={left === 0}>{e.title} · {e.date.split('-').reverse().join('/')} {e.startTime}{left != null ? ` (${left} vaga${left === 1 ? '' : 's'})` : ''}</option>;
            })}
          </select></label>
        {event ? <CounterRegistration key={event.id} event={event} onCancel={onClose} onDone={onDone} /> : <p className="text-sm text-zinc-500">Escolha o evento para continuar.</p>}
      </div>
    </Modal>
  );
}

// Inscritos de um evento: situação real das inscrições e dos pagamentos (lida do servidor/Asaas).
export default function EventRegistrations({ event, onClose, onChanged }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const load = useCallback(() => {
    setState('loading');
    adminRegistrationsApi.list(event.id, status).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [event.id, status]);
  useEffect(() => { load(); }, [load]);
  const check = async (r) => {
    setBusy(r.id);
    try { const x = await adminRegistrationsApi.refresh(r.id); toast.success(`Situação: ${REGISTRATION_STATUS[x.status][0]}.`); load(); onChanged(); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(null); }
  };

  return (
    <Modal open onClose={onClose} title={`Inscritos: ${event.title}`} size="max-w-3xl">
      {state === 'loading' && <LoadingBlock lines={3} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar as inscrições." onRetry={load} />}
      {state === 'ready' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <p className="panel !p-3"><span className="block text-zinc-500">Confirmadas</span><strong className="text-lg">{data.totals.confirmed}</strong></p>
            <p className="panel !p-3"><span className="block text-zinc-500">Aguardando</span><strong className="text-lg">{data.totals.pending}</strong></p>
            <p className="panel !p-3"><span className="block text-zinc-500">Vagas ocupadas</span><strong className="text-lg">{data.event.seatsTaken}{data.event.capacity != null ? ` / ${data.event.capacity}` : ''}</strong></p>
            <p className="panel !p-3"><span className="block text-zinc-500">Recebido</span><strong className="text-lg text-gold">{brl(data.totals.received)}</strong></p>
          </div>
          {data.totals.review > 0 && <p role="alert" className="text-sm text-red-300">{data.totals.review} inscrição(ões) em revisão: pagamento que não bate ou chegou sem vaga. Confira e estorne no Asaas.</p>}
          <select aria-label="Filtrar por situação" className="input !w-auto !py-1.5" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todas as situações</option>
            {Object.entries(REGISTRATION_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {!data.registrations.length ? <p className="text-zinc-400">Nenhuma inscrição.</p> : (
            <ul className="divide-y divide-zinc-800">
              {data.registrations.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold">#{r.number} {r.participantName}{r.artistName && <span className="text-gold"> ({r.artistName})</span>} <RegistrationBadge status={r.status} /></p>
                    <p className="text-zinc-400">{r.customer.email} · {r.phone}</p>
                    {r.notes && <p className="text-zinc-500">Obs.: {r.notes}</p>}
                    <p className="text-xs text-zinc-500">{new Date(r.createdAt).toLocaleString('pt-BR')} · {r.amount > 0 ? `${brl(r.amount)}${r.payment ? ` · ${PAYMENT_METHOD[r.payment.method] ?? r.payment.method} (${r.payment.inPerson ? 'pago no balcão' : r.payment.providerStatus})` : ''}` : 'Gratuita'}</p>
                    {r.note && <p className="text-xs text-amber-300">{r.note}</p>}
                  </div>
                  <div className="flex gap-2">
                    {r.payment && !r.payment.inPerson && <button className="btn-outline !px-3 !py-1.5 text-xs" disabled={!!busy} onClick={() => check(r)}>{busy === r.id ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}Conferir no Asaas</button>}
                    {r.amount > 0 && ['confirmed', 'payment_review'].includes(r.status) && (r.payment?.inPerson || ['PIX', 'CREDIT_CARD'].includes(r.payment?.method)) && <button className="btn-outline !px-3 !py-1.5 text-xs" disabled={!!busy} onClick={() => setRefunding(r)}><Undo2 className="h-3.5 w-3.5" />Estornar</button>}
                    {(r.status === 'pending_payment' || (r.status === 'confirmed' && r.amount === 0)) && <button className="btn-outline !px-3 !py-1.5 text-xs" onClick={() => setCancelling(r)}><X className="h-3.5 w-3.5" />Cancelar</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-zinc-500">Inscrição paga se cancela com <strong>Estornar</strong> (Pix e cartão de crédito): o valor volta pelo Asaas e a vaga é liberada. Pagamentos por boleto ou débito são devolvidos pelo painel do Asaas; o estorno aparece aqui sozinho. <strong>Pago no balcão</strong>: devolva o dinheiro em mãos e clique em Estornar (libera a vaga e cancela o lançamento em Eventos).</p>
        </div>
      )}
      <ConfirmDialog open={!!refunding} onClose={() => setRefunding(null)} danger title="Estornar inscrição?" confirmLabel="Estornar" cancelLabel="Voltar"
        message={refunding?.payment?.inPerson ? `#${refunding.number} ${refunding.participantName}: inscrição paga no balcão. Devolva ${brl(refunding.amount)} em mãos; a vaga fica livre e o lançamento em Eventos é cancelado.` : refunding ? `#${refunding.number} ${refunding.participantName}: ${brl(refunding.amount)} voltam pelo Asaas (Pix na hora; cartão em até 10 dias úteis) e a vaga fica livre. O valor sai do saldo da conta Asaas e as taxas não são devolvidas. A pessoa é avisada.` : ''}
        onConfirm={async () => { await adminRegistrationsApi.refund(refunding.id); toast.success('Inscrição estornada.'); load(); onChanged(); }} />
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} danger title="Cancelar inscrição?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={cancelling ? `#${cancelling.number} ${cancelling.participantName}: ${cancelling.status === 'pending_payment' ? 'a cobrança é cancelada e ' : ''}a vaga fica livre.` : ''}
        onConfirm={async () => { await adminRegistrationsApi.cancel(cancelling.id); toast.success('Inscrição cancelada.'); load(); onChanged(); }} />
    </Modal>
  );
}
