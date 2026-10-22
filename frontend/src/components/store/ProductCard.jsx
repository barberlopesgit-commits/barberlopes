import { Link } from 'react-router-dom';
import { Shirt } from 'lucide-react';
import { brl } from '../../services/calendar';
import DemoBadge from '../ui/DemoBadge';

export function PriceTag({ product, className = '' }) {
  return (
    <p className={className}>
      {product.promoPrice != null && <span className="mr-2 text-sm text-zinc-500 line-through">{brl(product.price)}</span>}
      <span className="font-serif text-xl text-gold">{brl(product.finalPrice)}</span>
    </p>
  );
}

// Card da vitrine: o card inteiro leva ao produto, onde se escolhe tamanho/cor e quantidade e se adiciona ao carrinho.
export default function ProductCard({ product }) {
  const img = product.images[0];
  const low = product.inStock && product.variants?.some((v) => v.available) && product.variants.filter((v) => v.available).every((v) => v.low);
  return (
    <Link to={`/loja/${product.id}`} className="panel group flex flex-col overflow-hidden !p-0 transition-colors hover:border-gold/60">
      <div className="relative aspect-square shrink-0 overflow-hidden bg-gradient-to-br from-zinc-800 to-zinc-950">
        {img ? <img src={img.thumbUrl} alt={product.name} loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
          : <div className="flex h-full items-center justify-center"><Shirt className="h-12 w-12 text-gold/30" aria-hidden="true" /></div>}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          <DemoBadge id={product.id} />
          {product.promoPrice != null && <span className="rounded-full bg-gold px-2 py-0.5 text-xs font-semibold text-zinc-950">Promoção</span>}
        </div>
        {!product.inStock && <span className="absolute inset-x-0 bottom-0 bg-black/75 py-1 text-center text-sm text-zinc-200">Esgotado</span>}
        {low && <span className="absolute inset-x-0 bottom-0 bg-black/75 py-1 text-center text-sm text-gold">Últimas unidades</span>}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <p className="text-xs uppercase tracking-wide text-zinc-500">{product.category}</p>
        <h3 className="mt-1 font-semibold">{product.name}</h3>
        {product.sizes?.length > 0 && <p className="mt-1 text-xs text-zinc-400">Tamanhos: {product.sizes.join(', ')}</p>}
        <PriceTag product={product} className="mt-1" />
        <span className={`mt-auto pt-3 text-sm font-semibold ${product.inStock ? 'text-gold group-hover:underline' : 'text-zinc-500'}`} aria-hidden="true">{product.inStock ? 'Ver e comprar →' : 'Ver produto'}</span>
      </div>
    </Link>
  );
}
