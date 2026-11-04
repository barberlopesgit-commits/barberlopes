import { useCallback, useEffect, useState } from 'react';
import { Crown, Search } from 'lucide-react';
import { adminManageApi, errorMessage } from '../../services/api';
import { brl } from '../../services/calendar';
import Modal from '../ui/Modal';
import { ErrorBlock, LoadingBlock } from '../ui/Spinner';
import { StatusBadge } from '../store/orderStatus';
import { SubBadge } from '../vip/vipStatus';
import { METHODS } from './finance/shared';
import { useToast } from '../../context/ToastContext';

const brDate = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const APPT = { confirmed: 'Confirmado', completed: 'Concluído', no_show: 'Faltou', cancelled: 'Cancelado' };

function ClientModal({ id, onClose }) {
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { adminManageApi.client(id).then(setC).catch((err) => setError(errorMessage(err))); }, [id]);
  return (
    <Modal open onClose={onClose} title={c?.name ?? 'Cliente'} size="max-w-2xl">
      {error ? <p role="alert" className="text-red-400">{error}</p> : !c ? <LoadingBlock lines={3} /> : (
        <div className="space-y-5 text-sm">
          <p className="text-zinc-300">{c.email}{c.phone ? ` · ${c.phone}` : ''} · cliente desde {brDate(c.since)}</p>
          {c.subscription && <p className="flex items-center gap-2"><Crown className="h-4 w-4 text-gold" />{c.subscription.planName} · {brl(c.subscription.price)}/mês <SubBadge status={c.subscription.status} />{c.subscription.paidUntil && <span className="text-zinc-500">pago até {brDate(c.subscription.paidUntil)}</span>}</p>}
          <div><p className="label">Agendamentos (últimos 30)</p>
            {!c.appointments.length ? <p className="text-zinc-500">Nenhum.</p> : <ul className="divide-y divide-zinc-800">{c.appointments.map((a) => <li key={a.id} className="flex justify-between gap-3 py-1.5"><span>{brDate(a.date)} {a.time} · {a.serviceName} · {a.barberName}</span><span className="text-right text-zinc-400">{APPT[a.status]} · {brl(a.price)}{a.payment?.status === 'settled' ? <span className="block text-green-400">pago {brl(a.payment.amount)} · {METHODS[a.payment.method] ?? a.payment.method}</span> : a.payment?.status === 'pending' ? <span className="block text-amber-300">a receber {brl(a.payment.amount)}</span> : null}</span></li>)}</ul>}</div>
          <div><p className="label">Compras na loja</p>
            {!c.orders.length ? <p className="text-zinc-500">Nenhuma.</p> : <ul className="divide-y divide-zinc-800">{c.orders.map((o) => <li key={o.id} className="flex items-center justify-between gap-3 py-1.5"><span>#{o.number} · {brDate(o.createdAt)}</span><span className="flex items-center gap-2">{brl(o.total)} <StatusBadge status={o.status} /></span></li>)}</ul>}</div>
        </div>
      )}
    </Modal>
  );
}

// Mensagem automática de retorno: 15 dias depois de cada atendimento. O dono escolhe o desconto que ela oferece
// (vale por 7 dias e é aplicado sozinho no site); 0% manda só o convite.
function ReturnPromo() {
  const toast = useToast();
  const [cfg, setCfg] = useState(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { adminManageApi.returnPromo().then((c) => { setCfg(c); setValue(String(c.percent)); }).catch(() => {}); }, []);
  if (!cfg) return null;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { const c = await adminManageApi.saveReturnPromo(Number(value)); setCfg(c); toast.success(c.percent ? `Desconto de retorno: ${c.percent}%.` : 'Mensagem de retorno sem desconto.'); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="panel flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Mensagem de retorno no WhatsApp</p>
        <p className="text-sm text-zinc-400">Vai 15 dias depois de cada atendimento (se o cliente não tiver outro horário marcado). O desconto vale por {cfg.days} dias e é aplicado sozinho no próximo agendamento pelo site. Use 0 para mandar só o convite.</p>
      </div>
      <div><label className="label" htmlFor="rp-pct">Desconto (%)</label><input id="rp-pct" type="number" min={0} max={50} step={1} required className="input !w-24 !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} /></div>
      <button className="btn-gold !py-2" disabled={busy}>Salvar</button>
    </form>
  );
}

export default function ClientsAdmin() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [open, setOpen] = useState(null);
  const load = useCallback(() => {
    setState('loading');
    adminManageApi.clients({ ...(q.trim() && { q: q.trim() }), page }).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [q, page]);
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); }, [load]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="space-y-4">
      <div><h2 className="text-xl font-semibold">Clientes</h2><p className="mt-1 text-sm text-zinc-400">Busque por nome, e-mail ou celular.</p></div>
      <ReturnPromo />
      <div className="relative max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
        <input type="search" aria-label="Buscar clientes" className="input !pl-9" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Nome, e-mail ou celular" /></div>
      {state === 'loading' && <LoadingBlock lines={4} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar os clientes." onRetry={load} />}
      {state === 'ready' && (!data.clients.length ? <div className="panel text-zinc-400">Nenhum cliente encontrado.</div> : (
        <>
          <p className="text-sm text-zinc-500">{data.total} cliente(s)</p>
          <ul className="space-y-2">
            {data.clients.map((c) => (
              <li key={c.id}>
                <button onClick={() => setOpen(c.id)} className="panel flex w-full flex-wrap items-center justify-between gap-3 !py-3 text-left transition-colors hover:border-gold/60">
                  <span className="min-w-0"><span className="block font-semibold">{c.name}{c.vip && <span className="ml-2 inline-flex items-center gap-1 text-xs text-gold"><Crown className="h-3 w-3" />{c.vip.plan}</span>}</span>
                    <span className="block text-xs text-zinc-500">{c.email}{c.phone ? ` · ${c.phone}` : ''}</span></span>
                  <span className="text-right text-xs text-zinc-400">{c.visits} visita(s) · última {brDate(c.lastVisit)}<br />{c.nextAppointment ? `próximo ${brDate(c.nextAppointment)}` : 'sem horário marcado'}{c.orders ? ` · ${c.orders} compra(s) (${brl(c.spentStore)})` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm">
              <button className="btn-outline !py-1.5" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
              <span>Página {page} de {pages}</span>
              <button className="btn-outline !py-1.5" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</button>
            </div>
          )}
        </>
      ))}
      {open && <ClientModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
