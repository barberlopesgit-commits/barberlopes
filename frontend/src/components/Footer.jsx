import { SHOP } from '../data/shop';
export default function Footer() {
  return (
    <footer className="border-t border-amber-900/30 bg-zinc-950 px-4 py-8 text-center text-sm text-zinc-500">
      <p className="font-serif text-lg text-zinc-300">{SHOP.name}</p>
      <p className="mt-1">{SHOP.address}</p>
      <p>{SHOP.hours}</p>
    </footer>
  );
}
