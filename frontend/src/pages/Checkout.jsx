import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useContent } from '../context/ContentContext';
import { errorMessage, ordersApi, storeApi } from '../services/api';
import { brl } from '../services/calendar';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';

const maskCpf = (v) => v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// Uma chave por "tentativa de compra" deste carrinho: se a página recarregar ou o clique repetir, o servidor
// devolve o mesmo pedido em vez de criar outro (e cobrar duas vezes).
function useAttemptKey(cartKey) {
  return useMemo(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('checkout_attempt') || 'null');
      if (saved?.cart === cartKey) return saved.key;
      const key = newKey();
      sessionStorage.setItem('checkout_attempt', JSON.stringify({ cart: cartKey, key }));
      return key;
    } catch { return newKey(); }
  }, [cartKey]);
}

export default function Checkout() {
  const { user } = useAuth();
  const { items, clear } = useCart();
  const { store } = useContent();
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [quote, setQuote] = useState(null);
  const [state, setState] = useState('loading');
  const [form, setForm] = useState({ cpf: '', phone: user.phone || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cartKey = items.map((i) => `${i.variantId}:${i.qty}`).join(',');
  const idempotencyKey = useAttemptKey(cartKey);

  useEffect(() => {
    if (!items.length) { setState('empty'); return; }
    setState('loading');
    Promise.all([ordersApi.checkoutInfo(), storeApi.quote(items)])
      .then(([i, q]) => { setInfo(i); setQuote(q); setState('ready'); })
      .catch(() => setState('error'));
  }, [cartKey]); // eslint-disable-line react-hooks/exhaustive-deps -- recarrega só quando o carrinho muda

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const order = await ordersApi.checkout({ items, idempotencyKey, cpf: info.needsCpf ? form.cpf : undefined, phone: form.phone });
      clear();
      try { sessionStorage.removeItem('checkout_attempt'); } catch { /* ok */ }
      store.reload(); // estoque mudou
      navigate(`/pedidos/${order.id}`, { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };

  const belowMin = info && quote && quote.total < (info.minTotal ?? 0); // regra do meio de pagamento (o servidor confere de novo)
  if (state === 'empty') return <div className="mx-auto max-w-xl px-4 py-16 text-center"><p>Seu carrinho está vazio.</p><Link to="/loja" className="btn-gold mt-4">Ver produtos</Link></div>;
  if (state === 'loading') return <div className="mx-auto max-w-2xl px-4 py-10"><LoadingBlock label="Preparando o pagamento..." lines={3} /></div>;
  if (state === 'error') return <div className="mx-auto max-w-2xl px-4 py-10"><ErrorBlock message="Não foi possível carregar o pagamento." onRetry={() => window.location.reload()} /></div>;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-bold">Finalizar compra</h1>
      <div className="panel mt-6 space-y-2">
        {quote.lines.map((l) => (
          <p key={l.variantId} className="flex justify-between gap-4 text-sm">
            <span>{l.qty}× {l.name} <span className="text-zinc-500">({l.size}, {l.color})</span>{l.error && <span className="block text-red-400">{l.error}</span>}</span>
            <span>{l.error ? '—' : brl(l.lineTotal)}</span>
          </p>
        ))}
        <p className="flex justify-between border-t border-amber-900/30 pt-2 text-lg"><span>Total</span><span className="font-serif text-2xl text-gold">{brl(quote.total)}</span></p>
        <p className="text-xs text-zinc-500">Retirada na barbearia. Sem frete.</p>
      </div>

      {!quote.ok && <p role="alert" className="mt-4 text-sm text-red-400">Alguns itens mudaram. <Link to="/carrinho" className="underline">Volte ao carrinho</Link> para ajustar.</p>}
      {!info.enabled && <p role="alert" className="mt-4 text-sm text-red-400">Pagamentos online ainda não estão disponíveis.</p>}

      {quote.ok && info.enabled && belowMin && <p role="alert" className="mt-4 text-sm text-red-400">O valor mínimo para pagar online é {brl(info.minTotal)}. <Link to="/loja" className="underline">Adicione mais itens</Link>.</p>}
      {quote.ok && info.enabled && !belowMin && (
        <form onSubmit={submit} className="panel mt-6 space-y-4">
          {info.needsCpf && (
            <div>
              <label className="label" htmlFor="co-cpf">CPF</label>
              <input id="co-cpf" className="input" inputMode="numeric" autoComplete="off" required value={form.cpf} onChange={(e) => setForm({ ...form, cpf: maskCpf(e.target.value) })} placeholder="000.000.000-00" />
              <p className="mt-1 text-xs text-zinc-500">Exigido pelo meio de pagamento (Asaas) para emitir a cobrança. Não fica guardado no nosso sistema.</p>
            </div>
          )}
          <div><label className="label" htmlFor="co-phone">Celular (para avisos do pedido)</label><input id="co-phone" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 99999-9999" /></div>
          <p className="flex items-start gap-2 text-sm text-zinc-400"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
            Os itens ficam reservados por {info.reservationMinutes} minutos. Você paga por Pix ou cartão na página segura do Asaas; os dados do cartão não passam pelo nosso site.</p>
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <button className="btn-gold w-full" disabled={busy}>{busy ? <><Spinner />Gerando cobrança...</> : <><Lock className="h-4 w-4" />Ir para o pagamento ({brl(quote.total)})</>}</button>
        </form>
      )}
      <Link to="/carrinho" className="mt-6 inline-block text-sm text-zinc-400 hover:text-gold">Voltar ao carrinho</Link>
    </div>
  );
}
