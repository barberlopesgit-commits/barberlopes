import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { storeApi } from '../services/api';
import ProductCard from '../components/store/ProductCard';
import { usePageTitle } from '../hooks/usePageTitle';
import { ErrorBlock, Skeleton } from '../components/ui/Spinner';

const FILTERS = ['category', 'size', 'color', 'q'];

// Catálogo completo. Os filtros ficam na URL (dá para compartilhar o link) e são aplicados no servidor.
export default function Store() {
  usePageTitle('Loja', 'Loja da Barbearia Lopes: veja os produtos disponíveis e retire na barbearia.');
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) || '']));
  const [q, setQ] = useState(filters.q);
  const [data, setData] = useState({ products: [], facets: { categories: [], sizes: [], colors: [] } });
  const [state, setState] = useState('loading');
  const key = params.toString();

  const load = useCallback(() => {
    setState('loading');
    const f = Object.fromEntries(FILTERS.map((k) => [k, new URLSearchParams(key).get(k)]).filter(([, v]) => v));
    storeApi.products(f).then((d) => { setData(d); setState('ready'); }).catch(() => setState('error'));
  }, [key]);
  useEffect(() => { load(); }, [load]);
  // Busca por texto com pequena espera para não chamar a API a cada letra.
  useEffect(() => {
    const t = setTimeout(() => { if (q !== (params.get('q') || '')) setFilter('q', q.trim()); }, 400);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps -- só reage ao texto digitado

  function setFilter(k, v) {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  }
  const { facets } = data;
  const active = FILTERS.some((k) => filters[k]);
  const select = (k, label, options) => (
    <div>
      <label className="label" htmlFor={`f-${k}`}>{label}</label>
      <select id={`f-${k}`} className="input !py-2" value={filters[k]} onChange={(e) => setFilter(k, e.target.value)}>
        <option value="">Todos</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="flex items-center gap-4 text-3xl font-bold"><img src="/brand/galeria-lopes.webp" alt="Galeria Lopes" width="320" height="250" className="h-16 w-auto" /><span>Loja</span></h1>
      <p className="mt-1 text-zinc-400">Retirada na barbearia. Pagamento por Pix.</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor="f-q">Buscar</label>
          <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <input id="f-q" type="search" className="input !py-2 !pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do produto" /></div>
        </div>
        {select('category', 'Categoria', facets.categories)}
        {select('size', 'Tamanho', facets.sizes)}
        {select('color', 'Cor', facets.colors)}
      </div>
      {active && <button className="mt-2 text-sm text-gold hover:underline" onClick={() => { setQ(''); setParams({}, { replace: true }); }}>Limpar filtros</button>}

      <div className="mt-8" aria-live="polite">
        {state === 'loading' && <div role="status" className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4"><span className="sr-only">Carregando produtos...</span>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[3/4] h-auto" />)}</div>}
        {state === 'error' && <ErrorBlock message="Não foi possível carregar os produtos." onRetry={load} />}
        {state === 'ready' && !data.products.length && <div className="panel text-zinc-400">{active ? 'Nenhum produto com esses filtros.' : 'Nenhum produto à venda no momento.'}</div>}
        {state === 'ready' && data.products.length > 0 && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">{data.products.map((p) => <ProductCard key={p.id} product={p} />)}</div>
        )}
      </div>
    </div>
  );
}
