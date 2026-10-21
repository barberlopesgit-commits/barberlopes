import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Scissors, Clock } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import { brl } from '../services/calendar';
import { galleryApi } from '../services/api';
import MapSection from '../components/MapSection';
import { ErrorBlock, LoadingBlock, Skeleton } from '../components/ui/Spinner';

// Fotos vêm do banco (administráveis no painel). Galeria vazia: a seção não aparece.
function Gallery() {
  const [items, setItems] = useState([]);
  const [state, setState] = useState('loading');
  const load = useCallback(() => {
    setState('loading');
    galleryApi.list().then((g) => { setItems(g); setState('ready'); }).catch(() => setState('error'));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (state === 'ready' && !items.length) return null;
  return (
    <section id="galeria" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <h2 className="text-3xl font-bold">Trabalhos recentes</h2>
      <div className="mt-8">
        {state === 'error' && <ErrorBlock message="Não foi possível carregar as fotos agora." onRetry={load} />}
        {state !== 'error' && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {state === 'loading' && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-square h-auto rounded-xl" />)}
            {items.map((g) => (
              <div key={g.id} className="wood aspect-square overflow-hidden rounded-xl border border-amber-900/30">
                <img src={g.thumbUrl} alt={g.alt} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 hover:scale-110" />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function Home() {
  const { services, status, reload } = useShop();
  return (
    <>
      <section className="wood relative overflow-hidden">
        <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=1600&q=60')] bg-cover bg-center opacity-20" />
        <div className="relative mx-auto max-w-6xl px-4 py-28 md:py-40">
          <Scissors className="h-8 w-8 text-gold" />
          <h1 className="mt-6 max-w-2xl text-4xl font-extrabold leading-tight md:text-6xl">Tradição na navalha, precisão em cada corte.</h1>
          <p className="mt-6 max-w-xl text-lg text-zinc-300">Escolha o serviço, o barbeiro e o horário em menos de um minuto. Sem filas e sem espera.</p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link to="/agendar" className="btn-gold text-lg">Agende seu horário</Link>
            <a href="#servicos" className="btn-outline text-lg">Ver serviços e preços</a>
          </div>
        </div>
      </section>

      <Gallery />

      <section id="servicos" className="wood scroll-mt-24">
        <div className="mx-auto max-w-4xl px-4 py-16">
          <h2 className="text-3xl font-bold">Serviços e preços</h2>
          <p className="mt-2 text-zinc-400">O pagamento é feito na barbearia, depois do atendimento.</p>
          <div className="mt-8">
            {status === 'loading' && <LoadingBlock label="Carregando serviços..." />}
            {status === 'error' && <ErrorBlock message="Não foi possível carregar os serviços agora." onRetry={reload} />}
            {status === 'ready' && !services.length && <p className="text-zinc-400">Nenhum serviço disponível no momento.</p>}
            {status === 'ready' && services.length > 0 && (
              <ul className="divide-y divide-amber-900/30">
                {services.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-4 py-5">
                    <div>
                      <h3 className="text-xl font-semibold">{s.name}</h3>
                      {s.description && <p className="mt-1 text-zinc-400">{s.description}</p>}
                      <p className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><Clock className="h-3.5 w-3.5" />{s.duration} min</p>
                    </div>
                    <span className="font-serif text-2xl text-gold">{brl(s.price)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link to="/agendar" className="btn-gold mt-6">Agende seu horário</Link>
        </div>
      </section>

      <MapSection />
    </>
  );
}
