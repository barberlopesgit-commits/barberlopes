import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { storeApi } from '../services/api';
import { brl } from '../services/calendar';
import { useCart } from '../context/CartContext';
import { ErrorBlock, LoadingBlock } from '../components/ui/Spinner';
import InPerson, { useOnlinePayments } from '../components/InPerson';

// Carrinho conferido no servidor a cada mudança: preço atual, esgotados e quantidade máxima.
export default function Cart() {
  const { items, setQty, remove } = useCart();
  const navigate = useNavigate();
  const [quote, setQuote] = useState(null);
  const [state, setState] = useState('idle');
  const key = items.map((i) => `${i.variantId}:${i.qty}`).join(',');

  const check = useCallback(() => {
    if (!key) { setQuote(null); return; }
    setState('loading');
    storeApi.quote(key.split(',').map((s) => { const [variantId, qty] = s.split(':'); return { variantId, qty: Number(qty) }; }))
      .then((q) => { setQuote(q); setState('ready'); }).catch(() => setState('error'));
  }, [key]);
  useEffect(() => { check(); }, [check]);
  const online = useOnlinePayments();

  if (!online) return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <InPerson text="As compras da loja são feitas direto na barbearia. Veja os produtos no site e chame no WhatsApp para separar." whatsappMessage="Olá! Quero comprar um produto da loja." />
      <Link to="/loja" className="btn-outline mt-6">Ver produtos</Link>
    </div>
  );
  if (!items.length) return (
    <div className="mx-auto max-w-3xl px-4 py-16 text-center">
      <ShoppingBag className="mx-auto h-12 w-12 text-zinc-600" />
      <h1 className="mt-4 text-2xl font-bold">Seu carrinho está vazio</h1>
      <Link to="/loja" className="btn-gold mt-6">Ver produtos</Link>
    </div>
  );

  const line = (variantId) => quote?.lines.find((l) => l.variantId === variantId);
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-3xl font-bold">Carrinho</h1>
      {state === 'loading' && !quote && <div className="mt-6"><LoadingBlock label="Conferindo preços e estoque..." lines={2} /></div>}
      {state === 'error' && <div className="mt-6"><ErrorBlock message="Não foi possível conferir o carrinho." onRetry={check} /></div>}
      <ul className="mt-6 space-y-3">
        {items.map((i) => {
          const l = line(i.variantId);
          return (
            <li key={i.variantId} className={`panel flex flex-wrap items-center gap-4 !py-3 ${l?.error ? 'border-red-900/60' : ''}`}>
              {(l?.image?.thumbUrl || i.image) ? <img src={l?.image?.thumbUrl || i.image} alt="" className="h-20 w-20 rounded object-cover" /> : <div className="h-20 w-20 rounded bg-zinc-900" />}
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{l?.name ?? i.name}</p>
                <p className="text-sm text-zinc-400">Tamanho {i.size} · {i.color}</p>
                {l && !l.error && <p className="text-sm text-gold">{brl(l.unitPrice)} cada</p>}
                {l?.error && <p role="alert" className="text-sm text-red-400">{l.error}</p>}
              </div>
              <div className="flex items-center rounded-md border border-zinc-700" role="group" aria-label={`Quantidade de ${i.name}`}>
                <button className="px-3 py-2 disabled:opacity-40" onClick={() => setQty(i.variantId, i.qty - 1)} disabled={i.qty <= 1} aria-label="Diminuir"><Minus className="h-4 w-4" /></button>
                <span className="w-8 text-center">{i.qty}</span>
                <button className="px-3 py-2 disabled:opacity-40" onClick={() => setQty(i.variantId, i.qty + 1)} disabled={l ? i.qty >= l.maxQty : false} aria-label="Aumentar"><Plus className="h-4 w-4" /></button>
              </div>
              <p className="w-24 text-right font-semibold">{l && !l.error ? brl(l.lineTotal) : '—'}</p>
              <button onClick={() => remove(i.variantId)} aria-label={`Remover ${i.name}`} className="text-zinc-500 hover:text-red-400"><Trash2 className="h-5 w-5" /></button>
            </li>
          );
        })}
      </ul>
      {quote && (
        <div className="panel mt-6 space-y-3">
          <p className="flex justify-between text-lg"><span>Total</span><span className="font-serif text-2xl text-gold">{brl(quote.total)}</span></p>
          <p className="text-sm text-zinc-500">Retirada na barbearia, sem frete. Preços e estoque conferidos agora{state === 'loading' ? ' (atualizando...)' : ''}.</p>
          {!quote.ok && <p role="alert" className="text-sm text-red-400">Ajuste os itens marcados para continuar.</p>}
          <button className="btn-gold w-full" disabled={!quote.ok || state === 'loading'} onClick={() => navigate('/checkout')}>Finalizar compra</button>
          <p className="text-xs text-zinc-500">Pagamento por Pix. Se ainda não entrou na sua conta, pediremos o login.</p>
        </div>
      )}
      <Link to="/loja" className="mt-6 inline-block text-sm text-zinc-400 hover:text-gold">Continuar comprando</Link>
    </div>
  );
}
