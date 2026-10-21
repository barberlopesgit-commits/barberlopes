import { Navigation, MapPin, Clock } from 'lucide-react';
import { useShop, hoursLabel } from '../context/ShopContext';

export default function MapSection() {
  const { shop } = useShop();
  if (!shop?.address) return null;
  const q = encodeURIComponent(shop.address);
  return (
    <section id="localizacao" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-16">
      <h2 className="text-3xl font-bold">Como chegar</h2>
      <div className="mt-8 grid gap-6 md:grid-cols-5">
        <div className="space-y-4 md:col-span-2">
          <p className="flex gap-3"><MapPin className="mt-1 h-5 w-5 shrink-0 text-gold" />{shop.address}</p>
          <p className="flex gap-3"><Clock className="mt-1 h-5 w-5 shrink-0 text-gold" />{hoursLabel(shop)}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            <a className="btn-gold" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${q}`}><Navigation className="h-4 w-4" />Abrir no Google Maps</a>
            <a className="btn-outline" target="_blank" rel="noreferrer" href={`https://waze.com/ul?q=${q}&navigate=yes`}>Abrir no Waze</a>
          </div>
        </div>
        <iframe title="Mapa da barbearia" className="h-80 w-full rounded-xl border border-amber-900/30 md:col-span-3"
          loading="lazy" src={`https://www.google.com/maps?q=${q}&output=embed`} />
      </div>
    </section>
  );
}
