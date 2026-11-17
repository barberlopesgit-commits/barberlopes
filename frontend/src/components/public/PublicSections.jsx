import { useState } from 'react';
import { CalendarDays, Clock, MapPin, Mic2, Ticket, Users, UtensilsCrossed } from 'lucide-react';
import { useContent } from '../../context/ContentContext';
import { brl, formatDateBR } from '../../services/calendar';
import { ErrorBlock, Skeleton } from '../ui/Spinner';
import DemoBadge, { isDemo } from '../ui/DemoBadge';
import RegistrationModal, { feeText, spotsText } from '../events/RegistrationModal';
import Modal from '../ui/Modal';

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

// Cardápio com fotos grandes: cada item é um cartão com a foto em destaque, o preço sobre a foto e a foto ampliada ao clicar.
function MenuCard({ item: i, onOpen }) {
  return (
    <li className={`group flex flex-col overflow-hidden rounded-2xl border border-amber-900/30 bg-zinc-950/70 shadow-lg shadow-black/30 transition-all duration-300 hover:-translate-y-1 hover:border-gold/50 ${i.available ? '' : 'opacity-60'}`}>
      <button type="button" onClick={() => i.image && onOpen(i)} disabled={!i.image} aria-label={i.image ? `Ver foto ampliada: ${i.name}` : undefined}
        className="relative block aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-zinc-800 to-zinc-950 text-left disabled:cursor-default">
        {i.image
          ? <img src={i.image.url} srcSet={`${i.image.thumbUrl} 600w, ${i.image.url} 1200w`} sizes="(min-width: 1024px) 380px, (min-width: 640px) 50vw, 100vw"
              alt={i.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
          : <div className="flex h-full items-center justify-center"><UtensilsCrossed className="h-12 w-12 text-gold/30" aria-hidden="true" /></div>}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent" aria-hidden="true" />
        <span className="absolute bottom-3 right-3 rounded-full bg-gold px-3 py-1 font-serif text-lg font-semibold text-zinc-950 shadow">{brl(i.price)}</span>
        {!i.available && <span className="absolute left-3 top-3 rounded-full bg-zinc-950/90 px-3 py-1 text-xs text-zinc-300">Indisponível no momento</span>}
      </button>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <h3 className="text-lg font-semibold">{i.name} <DemoBadge id={i.id} className="ml-1 align-middle" /></h3>
        {i.description && <p className="text-sm leading-relaxed text-zinc-400">{i.description}</p>}
      </div>
    </li>
  );
}

export function MenuSection() {
  const { menu, has } = useContent();
  const [tab, setTab] = useState(null);
  const [zoom, setZoom] = useState(null);
  const cats = menu.data ?? [];
  const current = cats.find((c) => c.id === tab) ?? cats[0];
  return (
    <section id="cardapio" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <SectionTitle as="h1" logo={['/brand/espetinhos-lopes.webp', 'Espetinhos Lopes', 320, 317]} sub="Espetinhos, lanches e bebidas para acompanhar o corte ou o evento.">Cardápio</SectionTitle>
      <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-4 py-2 text-sm text-zinc-200"><UtensilsCrossed className="h-4 w-4 text-gold" aria-hidden="true" />Peça no balcão. O pagamento é feito na barbearia.</p>
      {menu.status === 'loading' && <GridSkeleton n={6} className="h-72" />}
      {menu.status === 'error' && <div className="mt-8"><ErrorBlock message="Não foi possível carregar o cardápio agora." onRetry={menu.reload} /></div>}
      {menu.status === 'ready' && !has.cardapio && <Empty>O cardápio ainda está sendo preparado. Volte em breve!</Empty>}
      {current && menu.status !== 'error' && (
        <>
          {cats.length > 1 && (
            <div className="sticky top-[72px] z-10 -mx-4 mt-8 flex gap-2 overflow-x-auto bg-zinc-950/90 px-4 py-3 backdrop-blur" role="tablist" aria-label="Categorias do cardápio">
              {cats.map((c) => (
                <button key={c.id} role="tab" aria-selected={c.id === current.id} onClick={() => setTab(c.id)}
                  className={`whitespace-nowrap rounded-full border px-5 py-2 text-sm font-medium transition-colors ${c.id === current.id ? 'border-gold bg-gold text-zinc-950' : 'border-amber-900/40 text-zinc-300 hover:border-gold/60'}`}>
                  {c.name} <span className={c.id === current.id ? 'text-zinc-800' : 'text-zinc-500'}>({c.items.length})</span>
                </button>
              ))}
            </div>
          )}
          <h2 className="mt-8 font-serif text-2xl text-gold">{current.name}</h2>
          <ul className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-3" role="tabpanel" aria-label={current.name}>
            {current.items.map((i) => <MenuCard key={i.id} item={i} onOpen={setZoom} />)}
          </ul>
          {cats.some((c) => c.items.some((i) => isDemo(i.id))) && <DemoNote />}
        </>
      )}
      {zoom && (
        <Modal open onClose={() => setZoom(null)} title={zoom.name} size="max-w-3xl">
          <img src={zoom.image.url} alt={zoom.name} className="max-h-[55vh] w-full rounded-lg object-contain" />
          <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
            {zoom.description ? <p className="max-w-xl text-sm text-zinc-300">{zoom.description}</p> : <span />}
            <span className="font-serif text-2xl text-gold">{brl(zoom.price)}</span>
          </div>
        </Modal>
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
