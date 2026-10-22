import { useState } from 'react';
import { CalendarDays, Clock, MapPin, Mic2, Ticket, Users, UtensilsCrossed } from 'lucide-react';
import { useContent } from '../../context/ContentContext';
import { brl, formatDateBR } from '../../services/calendar';
import { ErrorBlock, Skeleton } from '../ui/Spinner';
import DemoBadge, { isDemo } from '../ui/DemoBadge';
import RegistrationModal, { feeText, spotsText } from '../events/RegistrationModal';

// Em página própria (/cardapio, /eventos) o título é o h1 da página.
// logo: [arquivo, texto alternativo, largura, altura] no lugar do ícone (ex.: Espetinhos Lopes no cardápio).
const SectionTitle = ({ icon: Icon, logo, children, sub, as: H = 'h2' }) => (
  <div>
    <H className="flex items-center gap-4 text-3xl font-bold">
      {logo ? <img src={logo[0]} alt={logo[1]} width={logo[2]} height={logo[3]} className="h-20 w-auto" /> : Icon && <Icon className="h-7 w-7 text-gold" aria-hidden="true" />}
      <span>{children}</span>
    </H>
    {sub && <p className="mt-2 text-zinc-400">{sub}</p>}
  </div>
);
const GridSkeleton = ({ n = 3, className = 'h-48' }) => (
  <div role="status" className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><span className="sr-only">Carregando...</span>{Array.from({ length: n }, (_, i) => <Skeleton key={i} className={className} />)}</div>
);

/* ---------- Cardápio ---------- */
const Empty = ({ children }) => <p className="panel mt-8 text-zinc-400">{children}</p>;

export function MenuSection() {
  const { menu, has } = useContent();
  const [tab, setTab] = useState(null);
  const cats = menu.data ?? [];
  const current = cats.find((c) => c.id === tab) ?? cats[0];
  return (
    <section id="cardapio" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <SectionTitle as="h1" logo={['/brand/espetinhos-lopes.webp', 'Espetinhos Lopes', 320, 317]} sub="Espetinhos, lanches e bebidas para acompanhar o corte ou o evento. Peça no balcão: o pagamento é feito na barbearia.">Cardápio</SectionTitle>
      {menu.status === 'loading' && <GridSkeleton n={6} className="h-28" />}
      {menu.status === 'error' && <div className="mt-8"><ErrorBlock message="Não foi possível carregar o cardápio agora." onRetry={menu.reload} /></div>}
      {menu.status === 'ready' && !has.cardapio && <Empty>O cardápio ainda está sendo preparado. Volte em breve!</Empty>}
      {current && menu.status !== 'error' && (
        <>
          {cats.length > 1 && (
            <div className="mt-6 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Categorias do cardápio">
              {cats.map((c) => (
                <button key={c.id} role="tab" aria-selected={c.id === current.id} onClick={() => setTab(c.id)}
                  className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm transition-colors ${c.id === current.id ? 'border-gold bg-gold text-zinc-950' : 'border-amber-900/40 text-zinc-300 hover:border-gold/60'}`}>{c.name}</button>
              ))}
            </div>
          )}
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="tabpanel" aria-label={current.name}>
            {current.items.map((i) => (
              <li key={i.id} className={`panel flex gap-4 !p-3 ${i.available ? '' : 'opacity-60'}`}>
                {i.image ? <img src={i.image.thumbUrl} alt={i.name} loading="lazy" className="h-24 w-24 shrink-0 rounded-lg object-cover" />
                  : <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-amber-900/30 bg-gradient-to-br from-zinc-800 to-zinc-950"><UtensilsCrossed className="h-8 w-8 text-gold/40" aria-hidden="true" /></div>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold">{i.name} <DemoBadge id={i.id} className="ml-1 align-middle" /></h3>
                    <span className="whitespace-nowrap font-serif text-lg text-gold">{brl(i.price)}</span>
                  </div>
                  {i.description && <p className="mt-1 text-sm text-zinc-400">{i.description}</p>}
                  {!i.available && <p className="mt-2 inline-block rounded-full border border-zinc-600 px-2 py-0.5 text-xs text-zinc-400">Indisponível no momento</p>}
                </div>
              </li>
            ))}
          </ul>
          {cats.some((c) => c.items.some((i) => isDemo(i.id))) && <DemoNote />}
        </>
      )}
    </section>
  );
}

const DemoNote = () => <p className="mt-4 text-xs text-zinc-500">Itens com o selo <span className="text-sky-300">Exemplo</span> são demonstrações: nomes, preços e fotos ilustrativos.</p>;

/* ---------- Eventos ---------- */
function EventCard({ e, past = false }) {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const withSignup = !past && e.registrationOpen;
  const long = e.description.length > 180;
  return (
    <article className={`panel relative flex flex-col overflow-hidden !p-0 ${past ? 'opacity-80' : ''}`}>
      <DemoBadge id={e.id} className="absolute left-2 top-2 z-10" />
      {e.poster ? <img src={e.poster.url} alt={`Cartaz: ${e.title}`} loading="lazy" className={`w-full object-cover ${past ? 'aspect-[4/3]' : 'aspect-[3/4]'}`} />
        : <div className={`flex w-full items-center justify-center bg-zinc-900 ${past ? 'aspect-[4/3]' : 'aspect-[3/4]'}`}><Mic2 className="h-12 w-12 text-zinc-700" aria-hidden="true" /></div>}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="text-xl font-semibold">{e.title}</h3>
        <p className="flex items-center gap-2 text-sm text-zinc-300"><CalendarDays className="h-4 w-4 text-gold" />{formatDateBR(e.date)}</p>
        <p className="flex items-center gap-2 text-sm text-zinc-300"><Clock className="h-4 w-4 text-gold" />{e.startTime}{e.endTime ? ` às ${e.endTime}` : ''}</p>
        <p className="flex items-center gap-2 text-sm text-zinc-300"><MapPin className="h-4 w-4 text-gold" />{e.location}</p>
        {withSignup
          ? <p className="flex items-center gap-2 text-sm text-zinc-300"><Ticket className="h-4 w-4 text-gold" />Inscrição: <strong className="text-gold">{feeText(e)}</strong></p>
          : e.priceInfo && <p className="flex items-center gap-2 text-sm text-zinc-300"><Ticket className="h-4 w-4 text-gold" />{e.priceInfo}</p>}
        {withSignup && spotsText(e) && <p className="flex items-center gap-2 text-sm text-zinc-300"><Users className="h-4 w-4 text-gold" />{spotsText(e)}</p>}
        {e.lineup.length > 0 && (
          <div><p className="text-xs uppercase tracking-wide text-zinc-500">Atrações</p><p className="text-sm">{e.lineup.join(' · ')}</p></div>
        )}
        {e.description && !past && (
          <p className="whitespace-pre-line text-sm text-zinc-400">{long && !open ? `${e.description.slice(0, 180)}…` : e.description}
            {long && <button className="ml-1 text-gold hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'ver menos' : 'ver mais'}</button>}</p>
        )}
        {withSignup && (
          <button className={`mt-auto w-full ${e.registration === 'open' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setDetails(true)}>
            {e.registration === 'open' ? 'Ver detalhes e inscrever-se' : e.registration === 'full' ? 'Esgotado · ver detalhes' : 'Inscrições encerradas'}
          </button>
        )}
      </div>
      {details && <RegistrationModal event={e} onClose={() => setDetails(false)} />}
    </article>
  );
}

export function EventsSection() {
  const { events } = useContent();
  const { upcoming = [], past = [] } = events.data ?? {};
  return (
    <section id="eventos" className="wood scroll-mt-24">
      <div className="mx-auto max-w-6xl px-4 py-16">
        <SectionTitle as="h1" icon={Mic2} sub="Rap, batalhas de rima e encontros na barbearia.">Eventos</SectionTitle>
        {events.status === 'loading' && <GridSkeleton className="aspect-[3/4] h-auto" />}
        {events.status === 'error' && <div className="mt-8"><ErrorBlock message="Não foi possível carregar os eventos agora." onRetry={events.reload} /></div>}
        {events.data && events.status !== 'error' && (
          <>
            <h3 className="mt-8 text-xl font-semibold text-gold">Próximos eventos</h3>
            {upcoming.length
              ? <div className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{upcoming.map((e) => <EventCard key={e.id} e={e} />)}</div>
              : <p className="mt-2 text-zinc-400">Nenhum evento agendado no momento. Volte em breve!</p>}
            {upcoming.some((e) => isDemo(e.id)) && <p className="mt-4 text-xs text-zinc-500">Eventos com o selo <span className="text-sky-300">Exemplo</span> são demonstrações: não são datas confirmadas.</p>}
            {past.length > 0 && (
              <>
                <h3 className="mt-12 text-xl font-semibold text-zinc-300">Eventos anteriores</h3>
                <div className="mt-4 grid gap-4 sm:grid-cols-3 lg:grid-cols-4">{past.map((e) => <EventCard key={e.id} e={e} past />)}</div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* ---------- Galeria: trabalhos recentes ---------- */
export function GallerySection() {
  const { gallery, has } = useContent();
  if (gallery.status !== 'loading' && !has.galeria) return null;
  const works = (gallery.data ?? []).filter((g) => (g.kind ?? 'work') === 'work');
  return (
    <section id="galeria" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <SectionTitle>Trabalhos recentes</SectionTitle>
      {gallery.status === 'error' && <div className="mt-8"><ErrorBlock message="Não foi possível carregar as fotos agora." onRetry={gallery.reload} /></div>}
      {gallery.status !== 'error' && (
        <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3">
          {gallery.status === 'loading' && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-square h-auto rounded-xl" />)}
          {works.map((g) => (
            <div key={g.id} className="wood aspect-square overflow-hidden rounded-xl border border-amber-900/30">
              <img src={g.thumbUrl} alt={g.alt} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 hover:scale-110" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- Nosso espaço (ambiente) ---------- */
// Fotos padrão do espaço (otimizadas em /public). Valem até o admin cadastrar fotos do tipo "Nosso espaço".
const SPACE_DEFAULT = [
  ['salao-1', 'Salão da Barbearia Lopes com as cadeiras e o teto de luzes'],
  ['galeria-1', 'Galeria Lopes: roupas à venda, mesa de sinuca e grafite na parede'],
  ['mural', 'Mural da favela ao lado da parede de tijolos'],
  ['salao-2', 'Outro ângulo do salão, com as bancadas vermelhas e os quadros'],
  ['galeria-2', 'Entrada com o grafite "O Rei Cartola", a sinuca e as roupas'],
  ['sofa', 'Espaço de espera com sofá de couro e grafite'],
].map(([n, alt]) => ({ id: n, alt, src: `/img/espaco/${n}-1280.webp`, srcSet: `/img/espaco/${n}-640.webp 640w, /img/espaco/${n}-1280.webp 1280w` }));

export function SpaceSection() {
  const { gallery } = useContent();
  const mine = (gallery.data ?? []).filter((g) => g.kind === 'space').map((g) => ({ id: g.id, alt: g.alt, src: g.url, srcSet: `${g.thumbUrl} 600w, ${g.url} 1600w` }));
  const photos = mine.length ? mine : SPACE_DEFAULT;
  return (
    <section id="espaco" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <SectionTitle sub="Barbearia, espetinho e a Galeria Lopes no mesmo lugar: chega mais.">Nosso espaço</SectionTitle>
      <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3">
        {photos.map((p, i) => (
          <figure key={p.id} className={`wood overflow-hidden rounded-xl border border-amber-900/30 ${i === 0 ? 'col-span-2 aspect-video md:row-span-2 md:aspect-auto' : 'aspect-[4/3]'}`}>
            <img src={p.src} srcSet={p.srcSet} sizes={i === 0 ? '(min-width: 768px) 66vw, 100vw' : '(min-width: 768px) 33vw, 50vw'}
              alt={p.alt} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 hover:scale-105" />
          </figure>
        ))}
      </div>
    </section>
  );
}
