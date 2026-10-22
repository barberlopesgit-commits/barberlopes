import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, PackageCheck, RefreshCw, Undo2, X } from 'lucide-react';
import { adminOrdersApi, errorMessage } from '../../services/api';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useContent } from '../../context/ContentContext';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS, StatusBadge } from '../store/orderStatus';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

// Filtros na ordem do dia a dia: o que precisa de ação primeiro.
const REFUNDABLE = ['paid', 'ready_for_pickup', 'delivered', 'payment_review'];
// O Asaas só estorna pela API Pix e cartão de crédito; boleto e débito, pelo painel dele.
const AUTO_REFUND = ['PIX', 'CREDIT_CARD'];
const FILTERS = ['paid', 'ready_for_pickup', 'pending_payment', 'payment_review', 'delivered', 'expired', 'cancelled', 'refunded'];

export default function OrdersManager() {
  const toast = useToast();
  const { store } = useContent();
  const [all, setAll] = useState([]);
  const [state, setState] = useState('loading');
  const [filter, setFilter] = useState('paid');
  const [busy, setBusy] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const [restock, setRestock] = useState(false);

  const load = useCallback(async () => {
    try { setAll(await adminOrdersApi.list()); setState('ready'); } catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (o, fn, ok) => {
    if (busy) return;
    setBusy(o.id);
    try { const u = await fn(); setAll((xs) => xs.map((x) => (x.id === u.id ? u : x))); if (ok) toast.success(ok(u)); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setBusy(null); }
  };

  if (state === 'loading') return <LoadingBlock label="Carregando pedidos..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os pedidos." onRetry={load} />;
  const shown = all.filter((o) => o.status === filter);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Pedidos da loja</h2>
          <p className="mt-1 text-sm text-zinc-400">O pagamento é confirmado automaticamente pelo Asaas. Aqui você acompanha a separação e a retirada.</p>
        </div>
        <button className="btn-outline !py-2" onClick={() => { setState('loading'); load(); }}><RefreshCw className="h-4 w-4" />Atualizar</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filtrar pedidos">
        {FILTERS.map((f) => {
          const n = all.filter((o) => o.status === f).length;
          return (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
              className={`rounded-full border px-3 py-1.5 text-sm ${filter === f ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'} ${f === 'payment_review' && n ? 'ring-1 ring-red-500' : ''}`}>
              {ORDER_STATUS[f][0]} ({n})
            </button>
          );
        })}
      </div>

      {!shown.length && <div className="panel mt-4 text-zinc-400">Nenhum pedido nesta situação.</div>}
      <ul className="mt-4 space-y-3">
        {shown.map((o) => (
          <li key={o.id} className={`panel space-y-2 !py-3 ${o.status === 'payment_review' ? 'border-red-700/60' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">#{o.number} · {o.customer?.name} <span className="ml-2"><StatusBadge status={o.status} /></span></p>
              <span className="font-serif text-lg text-gold">{brl(o.total)}</span>
            </div>
            <p className="text-sm text-zinc-400">{new Date(o.createdAt).toLocaleString('pt-BR')} · {o.customer?.email}{o.customer?.phone ? ` · ${o.customer.phone.replace(/^55/, '')}` : ''}</p>
            <ul className="text-sm">{o.items.map((i, n) => <li key={n}>{i.qty}× {i.productName} <span className="text-zinc-500">({i.size}, {i.color})</span></li>)}</ul>
            {o.payment && <p className="text-xs text-zinc-500">Pagamento: {PAYMENT_STATUS[o.payment.status] ?? o.payment.status} · {PAYMENT_METHOD[o.payment.method] ?? o.payment.method}{o.payment.net != null ? ` · líquido ${brl(o.payment.net)}` : ''} · Asaas {o.payment.providerPaymentId}</p>}
            {o.note && <p className="flex items-start gap-2 text-sm text-amber-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{o.note}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              {o.status === 'paid' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act(o, () => adminOrdersApi.setStatus(o.id, 'ready_for_pickup'), (u) => `Pedido #${u.number} pronto para retirada.`)}>{busy === o.id ? <Spinner /> : <PackageCheck className="h-4 w-4" />}Pronto para retirar</button>}
              {['paid', 'ready_for_pickup'].includes(o.status) && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act(o, () => adminOrdersApi.setStatus(o.id, 'delivered'), (u) => `Pedido #${u.number} entregue.`)}><CheckCircle2 className="h-4 w-4" />Entregue</button>}
              {['pending_payment', 'payment_review'].includes(o.status) && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act(o, () => adminOrdersApi.refresh(o.id), (u) => (u.status === o.status ? 'Sem mudanças no pagamento.' : 'Pagamento atualizado.'))}><RefreshCw className="h-4 w-4" />Verificar pagamento</button>}
              {o.status === 'pending_payment' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => setCancelling(o)}><X className="h-4 w-4" />Cancelar</button>}
              {REFUNDABLE.includes(o.status) && !AUTO_REFUND.includes(o.payment?.method) && <p className="self-center text-xs text-zinc-500">Estorno de {PAYMENT_METHOD[o.payment?.method] ?? 'outra forma'}: pelo painel do Asaas (o pedido atualiza sozinho).</p>}
              {REFUNDABLE.includes(o.status) && AUTO_REFUND.includes(o.payment?.method) && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => { setRestock(o.status !== 'delivered'); setRefunding(o); }}><Undo2 className="h-4 w-4" />Estornar</button>}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!refunding} onClose={() => setRefunding(null)} danger title={refunding ? `Estornar o pedido #${refunding.number}?` : ''} confirmLabel="Estornar" cancelLabel="Voltar"
        message={refunding ? `${brl(refunding.total)} voltam para ${refunding.customer?.name} pelo Asaas (Pix na hora; cartão em até 10 dias úteis). O valor sai do saldo da conta Asaas e as taxas não são devolvidas. O cliente é avisado.` : ''}
        onConfirm={async () => { const u = await adminOrdersApi.refund(refunding.id, restock); setAll((xs) => xs.map((x) => (x.id === u.id ? u : x))); toast.success(`Pedido #${u.number} estornado.`); if (restock) store.reload(); }}>
        <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />Devolver as peças ao estoque (cliente devolveu ou não retirou)</label>
      </ConfirmDialog>
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} danger title="Cancelar pedido?" confirmLabel="Cancelar pedido" cancelLabel="Voltar"
        message={cancelling ? `Pedido #${cancelling.number}: a cobrança é cancelada no Asaas e os itens voltam ao estoque.` : ''}
        onConfirm={async () => { const u = await adminOrdersApi.setStatus(cancelling.id, 'cancelled'); setAll((xs) => xs.map((x) => (x.id === u.id ? u : x))); toast.success('Pedido cancelado.'); store.reload(); }} />
    </div>
  );
}
