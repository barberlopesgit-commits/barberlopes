import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, Minus, Plus, Shirt, ShoppingBag } from 'lucide-react';
import { storeApi, errorMessage } from '../services/api';
import { useCart, MAX_QTY } from '../context/CartContext';
import { useToast } from '../context/ToastContext';
import { PriceTag } from '../components/store/ProductCard';
import { ErrorBlock, Skeleton } from '../components/ui/Spinner';
import InPerson, { useOnlinePayments } from '../components/InPerson';

// Botão de tamanho/cor: desabilitado (riscado) quando a combinação não tem estoque.
const Choice = ({ value, selected, ok, onPick }) => (
  <button type="button" onClick={() => onPick(selected ? null : value)} aria-pressed={selected} disabled={!ok && !selected}
    className={`min-w-12 rounded-md border px-3 py-2 text-sm transition-colors ${selected ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 hover:border-gold'} disabled:cursor-not-allowed disabled:text-zinc-600 disabled:line-through`}>{value}</button>
);

export default function Product() {
  const { id } = useParams();
  const { add } = useCart();
  const toast = useToast();
  const [p, setP] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState('');
  const [img, setImg] = useState(0);
  const [size, setSize] = useState(null);
  const [color, setColor] = useState(null);
  const [qty, setQty] = useState(1);
  const online = useOnlinePayments();

  const load = useCallback(() => {
    setState('loading');
    storeApi.product(id).then((d) => {
      setP(d); setState('ready'); setImg(0);
      if (d.sizes.length === 1) setSize(d.sizes[0]);
      if (d.colors.length === 1) setColor(d.colors[0]);
    }).catch((err) => { setError(errorMessage(err, 'Produto não encontrado.')); setState('error'); });
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const variant = useMemo(() => p?.variants.find((v) => v.size === size && v.color === color), [p, size, color]);
  // Tamanho/cor sem estoque para a escolha atual ficam desabilitados.
  const sizeOk = (s) => p.variants.some((v) => v.size === s && (!color || v.color === color) && v.available);
  const colorOk = (c) => p.variants.some((v) => v.color === c && (!size || v.size === size) && v.available);

  if (state === 'loading') return <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-2"><Skeleton className="aspect-square h-auto" /><div className="space-y-4"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-6 w-1/3" /><Skeleton className="h-32" /></div></div>;
  if (state === 'error') return <div className="mx-auto max-w-3xl px-4 py-10"><ErrorBlock message={error} onRetry={load} /><Link to="/loja" className="mt-4 inline-block text-gold">Voltar para a loja</Link></div>;

  const addToCart = () => {
    if (!variant?.available) return;
    add({ variantId: variant.id, productId: p.id, name: p.name, size, color, image: p.images[0]?.thumbUrl ?? null, unitPrice: p.finalPrice }, qty);
    toast.success(`${p.name} (${size}, ${color}) no carrinho.`);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <Link to="/loja" className="flex items-center gap-1 text-sm text-zinc-400 hover:text-gold"><ChevronLeft className="h-4 w-4" />Loja</Link>
      <div className="mt-4 grid gap-8 md:grid-cols-2">
        <div>
          <div className="aspect-square overflow-hidden rounded-xl border border-amber-900/30 bg-zinc-900">
            {p.images[img] ? <img src={p.images[img].url} alt={p.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Shirt className="h-16 w-16 text-zinc-700" /></div>}
          </div>
          {p.images.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {p.images.map((im, i) => (
                <button key={im.id} onClick={() => setImg(i)} aria-label={`Foto ${i + 1}`} aria-pressed={img === i} className={`h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 ${img === i ? 'border-gold' : 'border-transparent'}`}>
                  <img src={im.thumbUrl} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-5">
          <div>
            <p className="text-xs uppercase tracking-wide text-zinc-500">{p.category}</p>
            <h1 className="mt-1 text-3xl font-bold">{p.name}</h1>
            <PriceTag product={p} className="mt-2 text-lg" />
          </div>
          {p.description && <p className="whitespace-pre-line text-zinc-300">{p.description}</p>}
          <div><p className="label">Tamanho</p><div className="flex flex-wrap gap-2">{p.sizes.map((s) => <Choice key={s} value={s} selected={size === s} ok={sizeOk(s)} onPick={setSize} />)}</div></div>
          <div><p className="label">Cor</p><div className="flex flex-wrap gap-2">{p.colors.map((c) => <Choice key={c} value={c} selected={color === c} ok={colorOk(c)} onPick={setColor} />)}</div></div>
          {online && <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center rounded-md border border-zinc-700" role="group" aria-label="Quantidade">
              <button className="px-3 py-2 disabled:opacity-40" onClick={() => setQty(qty - 1)} disabled={qty <= 1} aria-label="Diminuir"><Minus className="h-4 w-4" /></button>
              <span className="w-10 text-center" aria-live="polite">{qty}</span>
              <button className="px-3 py-2 disabled:opacity-40" onClick={() => setQty(qty + 1)} disabled={qty >= MAX_QTY} aria-label="Aumentar"><Plus className="h-4 w-4" /></button>
            </div>
            <button className="btn-gold" onClick={addToCart} disabled={!variant?.available}><ShoppingBag className="h-5 w-5" />Adicionar ao carrinho</button>
          </div>}
          <p className="text-sm text-zinc-400" aria-live="polite">
            {!p.inStock ? 'Produto esgotado.' : !size || !color ? 'Escolha tamanho e cor.' : !variant || !variant.available ? 'Essa combinação está esgotada.' : variant.low ? 'Últimas unidades!' : 'Disponível.'}
          </p>
          {online
            ? <p className="text-xs text-zinc-500">O estoque é conferido de novo ao finalizar a compra. Retirada na barbearia.</p>
            : <InPerson text="Compra e pagamento direto na barbearia. Chame no WhatsApp para separar o seu." whatsappMessage={`Olá! Tenho interesse em ${p.name}${size ? `, tamanho ${size}` : ''}${color ? `, cor ${color}` : ''}.`} />}
        </div>
      </div>
    </div>
  );
}
