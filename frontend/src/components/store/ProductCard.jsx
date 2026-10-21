import { Link } from 'react-router-dom';
import { Shirt } from 'lucide-react';
import { brl } from '../../services/calendar';

export function PriceTag({ product, className = '' }) {
  return (
    <p className={className}>
      {product.promoPrice != null && <span className="mr-2 text-sm text-zinc-500 line-through">{brl(product.price)}</span>}
      <span className="font-serif text-xl text-gold">{brl(product.finalPrice)}</span>
    </p>
  );
}

export default function ProductCard({ product }) {
  const img = product.images[0];
  return (
    <Link to={`/loja/${product.id}`} className="panel group block overflow-hidden !p-0 transition-colors hover:border-gold/60">
      <div className="relative aspect-square bg-zinc-900">
        {img ? <img src={img.thumbUrl} alt={product.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
          : <div className="flex h-full items-center justify-center"><Shirt className="h-12 w-12 text-zinc-700" aria-hidden="true" /></div>}
        {product.promoPrice != null && <span className="absolute left-2 top-2 rounded-full bg-gold px-2 py-0.5 text-xs font-semibold text-zinc-950">Promoção</span>}
        {!product.inStock && <span className="absolute inset-x-0 bottom-0 bg-black/75 py-1 text-center text-sm text-zinc-200">Esgotado</span>}
      </div>
      <div className="p-4">
        <p className="text-xs uppercase tracking-wide text-zinc-500">{product.category}</p>
        <h3 className="mt-1 font-semibold">{product.name}</h3>
        <PriceTag product={product} className="mt-1" />
      </div>
    </Link>
  );
}
