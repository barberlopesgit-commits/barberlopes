import { Link } from 'react-router-dom';
import { Scissors, Clock } from 'lucide-react';
import { SERVICES, GALLERY, SHOP } from '../data/shop';
import MapSection from '../components/MapSection';

const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function Home() {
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

      <section id="galeria" className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-3xl font-bold">Trabalhos recentes</h2>
        <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3">
          {GALLERY.map((g) => (
            <div key={g.src} className="wood aspect-square overflow-hidden rounded-xl border border-amber-900/30">
              <img src={g.src} alt={g.alt} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 hover:scale-110" />
            </div>
          ))}
        </div>
      </section>

      <section id="servicos" className="wood">
        <div className="mx-auto max-w-4xl px-4 py-16">
          <h2 className="text-3xl font-bold">Serviços e preços</h2>
          <p className="mt-2 text-zinc-400">O pagamento é feito na barbearia, depois do atendimento.</p>
          <ul className="mt-8 divide-y divide-amber-900/30">
            {SERVICES.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-4 py-5">
                <div>
                  <h3 className="text-xl font-semibold">{s.name}</h3>
                  <p className="mt-1 text-zinc-400">{s.description}</p>
                  <p className="mt-1 flex items-center gap-1 text-sm text-zinc-500"><Clock className="h-3.5 w-3.5" />{s.duration} min</p>
                </div>
                <span className="font-serif text-2xl text-gold">{brl(s.price)}</span>
              </li>
            ))}
          </ul>
          <Link to="/agendar" className="btn-gold mt-6">Agende seu horário</Link>
        </div>
      </section>

      <MapSection />
    </>
  );
}
