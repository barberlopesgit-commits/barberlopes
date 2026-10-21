import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShoppingBag } from 'lucide-react';
import { ordersApi } from '../services/api';
import { brl } from '../services/calendar';
import { StatusBadge } from '../components/store/orderStatus';
import { ErrorBlock, LoadingBlock } from '../components/ui/Spinner';

// Histórico de compras do cliente (também usado como aba no "Minha conta").
export function OrdersList() {
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const load = useCallback(() => { setState('loading'); ordersApi.list().then((l) => { setList(l); setState('ready'); }).catch(() => setState('error')); }, []);
  useEffect(() => { load(); }, [load]);
  if (state === 'loading') return <LoadingBlock label="Carregando compras..." lines={2} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar suas compras." onRetry={load} />;
  if (!list.length) return <div className="panel"><p className="text-zinc-400">Você ainda não fez compras na loja.</p><Link to="/loja" className="btn-gold mt-4"><ShoppingBag className="h-4 w-4" />Ver a loja</Link></div>;
  return (
    <ul className="space-y-3">
      {list.map((o) => (
        <li key={o.id}>
          <Link to={`/pedidos/${o.id}`} className="panel flex flex-wrap items-center justify-between gap-3 !py-3 transition-colors hover:border-gold/60">
            <div>
              <p className="font-semibold">Pedido #{o.number} <span className="ml-2"><StatusBadge status={o.status} /></span></p>
              <p className="text-sm text-zinc-400">{new Date(o.createdAt).toLocaleDateString('pt-BR')} · {o.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}</p>
            </div>
            <span className="font-serif text-lg text-gold">{brl(o.total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function MyOrders() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-6 text-3xl font-bold">Minhas compras</h1>
      <OrdersList />
    </div>
  );
}
