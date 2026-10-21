import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, ExternalLink, Info, RefreshCw } from 'lucide-react';
import { errorMessage, vipApi } from '../services/api';
import { brl } from '../services/calendar';
import { useToast } from '../context/ToastContext';
import PixBox from '../components/store/PixBox';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';
import { brDate, PAY_STATUS, RENEWAL_NOTE, SubBadge } from '../components/vip/vipStatus';

// Assinatura do cliente: situação, mensalidade em aberto (Pix/cartão), uso do mês e históricos.
export function SubscriptionPanel() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const prev = useRef(null);

  const apply = useCallback((sub) => {
    if (prev.current && prev.current !== 'active' && sub?.status === 'active') toast.success('Mensalidade confirmada! Benefícios liberados.');
    prev.current = sub?.status;
    setData((d) => ({ ...d, subscription: sub ? { ...d?.subscription, ...sub } : null }));
  }, [toast]);
  const load = useCallback(() => vipApi.me().then((d) => { prev.current = d.subscription?.status; setData(d); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { load(); }, [load]);

  const sub = data?.subscription;
  const openCharge = sub?.payments.filter((p) => ['pending', 'overdue'].includes(p.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const needsPayment = sub && sub.status !== 'cancelled' && openCharge;
  // Com mensalidade em aberto, consulta o servidor (que pergunta ao Asaas) a cada 15 s.
  useEffect(() => {
    if (!needsPayment) return undefined;
    const t = setInterval(() => { vipApi.refresh().then(apply).catch(() => {}); }, 15000);
    return () => clearInterval(t);
  }, [needsPayment, apply]);
  const fetchPix = useCallback(() => vipApi.pix(), []);
  const onStale = useCallback((d) => { if (!d?.subscription) return false; apply(d.subscription); return true; }, [apply]);

  const check = async () => {
    setChecking(true);
    try { const s = await vipApi.refresh(); apply(s); if (s.status !== 'active') toast.error('Ainda não recebemos a confirmação. Se já pagou, aguarde alguns instantes.'); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setChecking(false); }
  };

  if (state === 'loading') return <LoadingBlock label="Carregando assinatura..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar sua assinatura." onRetry={load} />;
  if (!sub) return <div className="panel"><p className="text-zinc-400">Você ainda não assina o plano VIP.</p><Link to="/vip" className="btn-gold mt-4"><Crown className="h-4 w-4" />Conhecer os planos</Link></div>;

  return (
    <div className="space-y-6">
      <div className="panel space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-2xl font-bold"><Crown className="h-6 w-6 text-gold" />{sub.planName}</h2>
          <SubBadge status={sub.status} />
        </div>
        <p className="text-zinc-300">{brl(sub.price)} por mês</p>
        {sub.paidUntil && <p className="text-sm text-zinc-400">Benefícios garantidos até <strong>{brDate(sub.paidUntil)}</strong>.</p>}
        {sub.status === 'cancelled' && <p className="text-sm text-zinc-400">Cancelada em {new Date(sub.cancelledAt).toLocaleDateString('pt-BR')}. <Link to="/vip" className="text-gold underline">Assinar de novo</Link></p>}
        {sub.status === 'overdue' && <p role="alert" className="text-sm text-red-300">Mensalidade em atraso: os benefícios estão suspensos até o pagamento.</p>}
        <p className="flex gap-2 pt-1 text-xs text-zinc-500"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{RENEWAL_NOTE}</p>
      </div>

      {needsPayment && (
        <div className="panel space-y-4 border-gold/50">
          <h2 className="text-xl font-semibold">Mensalidade de {brl(openCharge.amount)} <span className="text-sm font-normal text-zinc-400">· vence {brDate(openCharge.dueDate)}</span></h2>
          <section aria-labelledby="vip-pix" className="rounded-lg border border-zinc-800 p-4">
            <h3 id="vip-pix" className="mb-3 font-semibold">Pagar com Pix</h3>
            <PixBox key={openCharge.id} fetchPix={fetchPix} onStale={onStale} />
          </section>
          {openCharge.invoiceUrl && (
            <section aria-labelledby="vip-card" className="rounded-lg border border-zinc-800 p-4">
              <h3 id="vip-card" className="mb-1 font-semibold">Pagar com cartão de crédito</h3>
              <p className="mb-3 text-sm text-zinc-400">Abre a página segura do Asaas. Os dados do cartão não passam pelo nosso site.</p>
              <a className="btn-outline w-full" href={openCharge.invoiceUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-5 w-5" />Pagar com cartão</a>
            </section>
          )}
          <button className="btn-outline w-full" onClick={check} disabled={checking}>{checking ? <><Spinner />Verificando...</> : <><RefreshCw className="h-4 w-4" />Já paguei, verificar</>}</button>
        </div>
      )}

      {sub.usage && (
        <div className="panel">
          <h2 className="text-lg font-semibold">Uso neste mês <span className="text-sm font-normal text-zinc-400">({brDate(sub.usage.periodStart)} a {brDate(sub.usage.periodEnd)})</span></h2>
          <ul className="mt-2 space-y-1 text-sm">
            {sub.usage.services.map((s) => <li key={s.serviceId}>{s.name}: <strong>{s.used}</strong>{s.included == null ? ' (ilimitado)' : ` de ${s.included}`}</li>)}
          </ul>
        </div>
      )}

      <div className="panel">
        <h2 className="text-lg font-semibold">Mensalidades</h2>
        <ul className="mt-2 divide-y divide-zinc-800 text-sm">
          {sub.payments.map((p) => <li key={p.id} className="flex justify-between gap-3 py-2"><span>Vencimento {brDate(p.dueDate)}</span><span>{brl(p.amount)} · {PAY_STATUS[p.status] ?? p.status}</span></li>)}
        </ul>
      </div>

      {sub.usageHistory?.length > 0 && (
        <div className="panel">
          <h2 className="text-lg font-semibold">Serviços usados pelo plano</h2>
          <ul className="mt-2 divide-y divide-zinc-800 text-sm">
            {sub.usageHistory.map((u) => <li key={u.id} className="flex justify-between gap-3 py-2"><span>{brDate(u.date)} {u.time} · {u.service}</span><span className="text-green-400">{brl(u.covered)} coberto</span></li>)}
          </ul>
        </div>
      )}

      {sub.status !== 'cancelled' && <button className="text-sm text-zinc-500 hover:text-red-400" onClick={() => setCancelling(true)}>Cancelar assinatura</button>}
      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger title="Cancelar assinatura?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={sub.paidUntil && sub.paidUntil >= new Date().toISOString().slice(0, 10)
          ? `Não haverá novas cobranças. Os benefícios continuam até ${brDate(sub.paidUntil)} (período já pago).`
          : 'Não haverá novas cobranças, e a mensalidade em aberto é cancelada.'}
        onConfirm={async () => { apply(await vipApi.cancel()); toast.success('Assinatura cancelada.'); }} />
    </div>
  );
}

export default function MySubscription() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-6 text-3xl font-bold">Minha assinatura VIP</h1>
      <SubscriptionPanel />
    </div>
  );
}
