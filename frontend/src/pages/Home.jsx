import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import { useContent } from '../context/ContentContext';
import { brl } from '../services/calendar';
import MapSection from '../components/MapSection';
import { GallerySection, SpaceSection } from '../components/public/PublicSections';
import { ErrorBlock, LoadingBlock } from '../components/ui/Spinner';
import { scrollToSection } from '../components/Navbar';

export default function Home() {
  const { services, status, reload } = useShop();
  const { gallery } = useContent();
  const { hash } = useLocation();
  const navigate = useNavigate();

  // Chegando de outra página por um link "/#servicos": rola até a seção quando ela já existir
  // (as seções carregam da API, então tenta de novo quando o conteúdo termina de carregar).
  // Cardápio, loja e eventos agora têm página própria: links antigos (/#eventos) levam até ela.
  useEffect(() => {
    const moved = { '#cardapio': '/cardapio', '#loja': '/loja', '#eventos': '/eventos' }[hash];
    if (moved) navigate(moved, { replace: true });
    else if (hash) scrollToSection(hash.slice(1));
  }, [hash, gallery.status, navigate]);

  return (
    <>
      <section className="relative overflow-hidden bg-black">
        {/* Foto real do salão, escurecida para o texto ficar legível. */}
        <img src="/img/espaco/salao-1-1280.webp" srcSet="/img/espaco/salao-1-640.webp 640w, /img/espaco/salao-1-1280.webp 1280w" sizes="100vw"
          alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" />
        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-black/40 to-black/60" />
        <div className="relative mx-auto flex max-w-6xl flex-col items-center px-4 py-20 text-center md:py-28">
          <h1><img src="/brand/barbearia-lopes.webp" alt="Barbearia Lopes: premium na periferia" width="560" height="343" className="h-auto w-72 md:w-[26rem]" /></h1>
          <p className="mt-6 max-w-xl text-lg text-zinc-200">Corte, barba e um espaço feito pra você ficar à vontade. Escolha o serviço, o barbeiro e o horário em menos de um minuto.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link to="/agendar" className="btn-gold text-lg">Agende seu horário</Link>
            <a href="#servicos" className="btn-outline text-lg">Ver serviços e preços</a>
          </div>
        </div>
      </section>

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

      {/* Página inicial só da barbearia: serviços e preços, o espaço, trabalhos recentes e o mapa logo acima do rodapé. */}
      <SpaceSection />
      <GallerySection />
      <MapSection />
    </>
  );
}
