import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Clock, Copy, ExternalLink, RefreshCw, Store } from 'lucide-react';
import { errorMessage, ordersApi } from '../services/api';
import { brl } from '../services/calendar';
import { useToast } from '../context/ToastContext';
import { useShop } from '../context/ShopContext';
import { StatusBadge, PAYMENT_METHOD } from '../components/store/orderStatus';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';

const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// Pix na própria página: QR Code (para ler com o app do banco) e "copia e cola" (para pagar no mesmo celular).
// Carrega sozinho ao abrir o pedido. Se o Asaas não gerar (ex.: conta sem chave Pix), sobra o pagamento pela página do Asaas.
function PixBox({ orderId, onOrder }) {
  const toast = useToast();
  const [pix, setPix] = useState(null);
  const [state, setState] = useState('loading');
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => {
    setState('loading');
    ordersApi.pix(orderId).then((p) => { setPix(p); setState('ready'); }).catch((err) => {
      // 409 com o pedido: a cobrança acabou de ser paga (ou encerrada). Mostra o pedido atualizado, sem erro.
      if (err.response?.status === 409 && err.response.data?.order) { onOrder(err.response.data.order); return; }
      setState(errorMessage(err));
    });
  }, [orderId, onOrder]);
  useEffect(() => { load(); }, [load]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(pix.payload); setCopied(true); toast.success('Código Pix copiado. Cole no app do seu banco, em Pix > Copia e cola.'); setTimeout(() => setCopied(false), 4000); }
    catch { toast.error('Não foi possível copiar. Toque no código, selecione tudo e copie.'); }
  };
  if (state === 'loading') return <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-400"><Spinner />Gerando QR Code do Pix...</p>;
  if (state !== 'ready') return (
    <div role="alert" className="space-y-2 text-sm text-amber-300">
      <p>{state}</p>
      <button className="text-gold underline" onClick={load}>Tentar gerar o QR Code de novo</button>
    </div>
  );
  return (
    <div className="space-y-3 text-center">
      <img src={`data:image/png;base64,${pix.image}`} alt="QR Code Pix para pagamento" className="mx-auto h-56 w-56 rounded-lg bg-white p-2" />
      <p className="text-sm text-zinc-400">Abra o app do seu banco, escolha <strong>Pix &gt; Ler QR Code</strong> e aponte a câmera.</p>
      <div className="text-left">
        <label className="label" htmlFor="pix-payload">Ou use o Pix copia e cola</label>
        <textarea id="pix-payload" readOnly className="input h-20 resize-none font-mono text-xs" value={pix.payload} onFocus={(e) => e.target.select()} />
      </div>
      <button className="btn-gold w-full !py-2" onClick={copy}>{copied ? <><CheckCircle2 className="h-4 w-4" />Código copiado</> : <><Copy className="h-4 w-4" />Copiar código Pix</>}</button>
    </div>
  );
}

export default function Order() {
  const { id } = useParams();
  const toast = useToast();
  const { shop } = useShop();
  const [order, setOrder] = useState(null);
  const [state, setState] = useState('loading');
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [now, setNow] = useState(Date.now());
  const prev = useRef(null);

  const apply = useCallback((o) => {
    if (prev.current === 'pending_payment' && o.status === 'paid') toast.success('Pagamento confirmado!');
    prev.current = o.status; setOrder(o); setState('ready');
  }, [toast]);
  const load = useCallback(() => ordersApi.get(id).then(apply).catch(() => setState('error')), [id, apply]);
  useEffect(() => { load(); }, [load]);
  // Enquanto aguarda: relógio do prazo e consulta automática ao servidor (que pergunta ao Asaas) a cada 15 s.
  useEffect(() => {
    if (order?.status !== 'pending_payment') return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => { ordersApi.refresh(id).then(apply).catch(() => {}); }, 15000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [order?.status, id, apply]);

  const check = async () => {
    setChecking(true);
    try { const o = await ordersApi.refresh(id); apply(o); if (o.status === 'pending_payment') toast.error('Ainda não recebemos a confirmação. Se já pagou, aguarde alguns instantes.'); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setChecking(false); }
  };

  if (state === 'loading') return <div className="mx-auto max-w-2xl px-4 py-10"><LoadingBlock label="Carregando pedido..." lines={3} /></div>;
  if (state === 'error') return <div className="mx-auto max-w-2xl px-4 py-10"><ErrorBlock message="Pedido não encontrado." onRetry={load} /></div>;

  const pending = order.status === 'pending_payment';
  const left = new Date(order.expiresAt).getTime() - now;
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Pedido #{order.number}</h1>
        <StatusBadge status={order.status} />
      </div>
      <p className="mt-1 text-sm text-zinc-500">Feito em {new Date(order.createdAt).toLocaleString('pt-BR')}</p>

      {pending && (
        <div className="panel mt-6 space-y-4 border-gold/50">
          <p className="flex items-center gap-2 text-gold" aria-live="polite"><Clock className="h-5 w-5" />{left > 0 ? `Pague em até ${mmss(left)} para garantir os itens.` : 'Prazo encerrado. Verificando...'}</p>
          <section aria-labelledby="pay-pix" className="rounded-lg border border-zinc-800 p-4">
            <h2 id="pay-pix" className="mb-3 text-lg font-semibold">Pagar com Pix</h2>
            <PixBox orderId={order.id} onOrder={apply} />
          </section>
          {order.payment?.invoiceUrl && (
            <section aria-labelledby="pay-card" className="rounded-lg border border-zinc-800 p-4">
              <h2 id="pay-card" className="mb-1 text-lg font-semibold">Pagar com cartão de crédito</h2>
              <p className="mb-3 text-sm text-zinc-400">Abre a página segura do Asaas. Os dados do cartão não passam pelo nosso site.</p>
              <a className="btn-outline w-full" href={order.payment.invoiceUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-5 w-5" />Pagar com cartão</a>
            </section>
          )}
          <button className="btn-outline w-full" onClick={check} disabled={checking}>{checking ? <><Spinner />Verificando...</> : <><RefreshCw className="h-4 w-4" />Já paguei, verificar</>}</button>
          <p className="text-xs text-zinc-500">A confirmação é feita pelo nosso servidor junto ao Asaas; esta página atualiza sozinha.</p>
        </div>
      )}
      {['paid', 'ready_for_pickup'].includes(order.status) && (
        <div className="panel mt-6 border-green-700/50">
          <p className="flex items-center gap-2 text-green-400"><CheckCircle2 className="h-5 w-5" />{order.status === 'paid' ? 'Pagamento confirmado! Avisaremos quando estiver pronto para retirar.' : 'Pronto para retirar!'}</p>
          {shop?.address && <p className="mt-2 flex items-center gap-2 text-sm text-zinc-300"><Store className="h-4 w-4 text-gold" />Retirada: {shop.address}</p>}
        </div>
      )}
      {['expired', 'cancelled'].includes(order.status) && <p className="panel mt-6 text-zinc-400">Este pedido foi {order.status === 'expired' ? 'encerrado porque o prazo de pagamento acabou' : 'cancelado'}. Nada foi cobrado e os itens voltaram para a loja.</p>}
      {order.status === 'payment_review' && <p className="panel mt-6 text-amber-300">Recebemos seu pagamento, mas precisamos conferir o pedido. A barbearia vai entrar em contato.</p>}
      {order.status === 'refunded' && <p className="panel mt-6 text-zinc-300">O pagamento deste pedido foi estornado.</p>}

      <div className="panel mt-6 space-y-2">
        {order.items.map((i, n) => (
          <p key={n} className="flex justify-between gap-4 text-sm"><span>{i.qty}× {i.productName} <span className="text-zinc-500">({i.size}, {i.color})</span></span><span>{brl(i.lineTotal)}</span></p>
        ))}
        <p className="flex justify-between border-t border-amber-900/30 pt-2"><span>Total</span><span className="font-semibold text-gold">{brl(order.total)}</span></p>
        {order.payment && order.payment.method !== 'UNDEFINED' && <p className="text-xs text-zinc-500">Forma de pagamento: {PAYMENT_METHOD[order.payment.method] ?? order.payment.method}</p>}
      </div>
      {pending && <button className="mt-4 text-sm text-zinc-500 hover:text-red-400" onClick={() => setCancelling(true)}>Cancelar pedido</button>}
      <p className="mt-6 flex gap-4 text-sm"><Link to="/pedidos" className="text-zinc-400 hover:text-gold">Minhas compras</Link><Link to="/loja" className="text-zinc-400 hover:text-gold">Voltar à loja</Link></p>
      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger title="Cancelar pedido?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message="A cobrança é cancelada e os itens voltam para a loja." onConfirm={async () => { apply(await ordersApi.cancel(order.id)); toast.success('Pedido cancelado.'); }} />
    </div>
  );
}
