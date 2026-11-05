import { Link } from 'react-router-dom';
import { useShop, hoursLabel } from '../context/ShopContext';

export default function Footer() {
  const { shop } = useShop();
  return (
    <footer className="border-t border-amber-900/30 bg-zinc-950 px-4 py-8 text-center text-sm text-zinc-500">
      {shop && (
        <>
          <p className="font-serif text-lg text-zinc-300">{shop.name}</p>
          {shop.address && <p className="mt-1">{shop.address}</p>}
          <p>{hoursLabel(shop)}</p>
        </>
      )}
      <p className="mt-3"><Link to="/privacidade" className="underline transition-colors hover:text-gold">Política de privacidade</Link></p>
    </footer>
  );
}
