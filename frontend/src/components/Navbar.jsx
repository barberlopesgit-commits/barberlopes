import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, ShoppingBag } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useShop } from '../context/ShopContext';
import { useContent } from '../context/ContentContext';
import { useCart } from '../context/CartContext';
import { homeLabel, homePath } from '../routes/PrivateRoute';

// Rola até a seção da página inicial. O deslocamento do cabeçalho fixo vem do scroll-margin (scroll-mt-24) de cada seção;
// a rolagem suave é desligada para quem prefere menos movimento.
export function scrollToSection(id) {
  const el = document.getElementById(id);
  if (!el) return false;
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  return true;
}

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const { isAuthenticated, user, logout } = useAuth();
  const { shop } = useShop();
  const { has } = useContent();
  const { count } = useCart();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const close = () => setOpen(false);
  const link = ({ isActive }) => `whitespace-nowrap transition-colors duration-300 hover:text-gold ${isActive ? 'text-gold' : 'text-zinc-300'}`;

  // Seções da página inicial (só a barbearia) e páginas próprias de cardápio, loja e eventos.
  // Só aparecem os links do que tem conteúdo.
  const sections = [
    { id: 'servicos', label: 'Serviços' },
    { id: 'espaco', label: 'Nosso espaço' },
    has.galeria && { id: 'galeria', label: 'Trabalhos' },
    shop?.address && { id: 'localizacao', label: 'Localização' },
  ].filter(Boolean);
  const pages = [
    has.cardapio && { to: '/cardapio', label: 'Cardápio' },
    has.loja && { to: '/loja', label: 'Loja' },
    has.eventos && { to: '/eventos', label: 'Eventos' },
  ].filter(Boolean);
  const pageLinks = (mobile) => pages.map((p) => (mobile
    ? <NavLink key={p.to} to={p.to} onClick={close} className={({ isActive }) => `py-1 ${isActive ? 'text-gold' : ''}`}>{p.label}</NavLink>
    : <NavLink key={p.to} to={p.to} className={link}>{p.label}</NavLink>));

  // Na página inicial rola direto (mesmo clicando de novo no mesmo link); em outra página, navega para "/#id".
  const goTo = (id) => (e) => {
    close();
    if (pathname === '/' && scrollToSection(id)) { e.preventDefault(); window.history.replaceState(null, '', `#${id}`); }
  };
  // Carrinho sempre à mão quando tem itens (ou na própria loja).
  const cartLink = shop?.onlinePayments !== false && (count > 0 || pathname.startsWith('/loja')) && (
    <Link to="/carrinho" onClick={close} className="relative text-zinc-300 transition-colors hover:text-gold" aria-label={`Carrinho com ${count} item(ns)`}>
      <ShoppingBag className="h-6 w-6" />
      {count > 0 && <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1 text-xs font-bold text-zinc-950">{count}</span>}
    </Link>
  );
  const sectionLinks = (cls) => sections.map((s) => <Link key={s.id} to={`/#${s.id}`} onClick={goTo(s.id)} className={cls}>{s.label}</Link>);

  return (
    <header className="sticky top-0 z-40 border-b border-amber-900/30 bg-zinc-950/90 backdrop-blur">
      <nav className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-4 py-4" aria-label="Principal">
        <Link to="/" onClick={close} className="flex shrink-0 items-center gap-2 font-serif text-xl font-bold text-zinc-50">
          <img src="/brand/barbearia-lopes-sm.webp" alt={shop?.name ?? 'Barbearia Lopes'} width="240" height="147" className="h-10 w-auto" />
        </Link>

        <div className="hidden items-center gap-4 xl:flex 2xl:gap-6">
          {sectionLinks('whitespace-nowrap text-zinc-300 transition-colors duration-300 hover:text-gold')}
          {pageLinks(false)}
          {has.vip && <NavLink to="/vip" className={link}>Plano VIP</NavLink>}
          {isAuthenticated && <NavLink to={homePath(user)} className={link}>{homeLabel(user)}</NavLink>}
          <button className="btn-gold shrink-0 whitespace-nowrap !py-2" onClick={() => navigate('/agendar')}>Agende seu horário</button>
          {cartLink}
          {isAuthenticated ? (
            <button onClick={logout} aria-label="Sair" title={`Sair (${user?.name})`} className="-m-2 rounded-md p-2 text-zinc-400 transition-colors hover:text-gold"><LogOut className="h-5 w-5" /></button>
          ) : (
            <NavLink to="/login" className={link}>Entrar</NavLink>
          )}
        </div>

        <div className="flex items-center gap-4 xl:hidden">
          {cartLink}
          <button onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open} aria-controls="menu-mobile">
            {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </nav>

      {open && (
        <div id="menu-mobile" className="flex max-h-[calc(100vh-4.5rem)] flex-col gap-4 overflow-y-auto border-t border-amber-900/30 px-4 py-4 xl:hidden">
          {sectionLinks('py-1')}
          {pageLinks(true)}
          {has.vip && <Link to="/vip" onClick={close} className="py-1">Plano VIP</Link>}
          {isAuthenticated && <Link to={homePath(user)} onClick={close}>{homeLabel(user)}</Link>}
          <Link to="/agendar" onClick={close} className="btn-gold">Agende seu horário</Link>
          {isAuthenticated ? <button onClick={() => { logout(); close(); }} className="text-left text-zinc-400">Sair</button> : <Link to="/login" onClick={close}>Entrar</Link>}
        </div>
      )}
    </header>
  );
}
