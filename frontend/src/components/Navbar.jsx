import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Scissors, Menu, X, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useShop } from '../context/ShopContext';
import { homeLabel, homePath } from '../routes/PrivateRoute';
import { Skeleton } from './ui/Spinner';

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const { isAuthenticated, user, logout } = useAuth();
  const { shop } = useShop();
  const navigate = useNavigate();
  const close = () => setOpen(false);
  const link = ({ isActive }) => `transition-colors duration-300 hover:text-gold ${isActive ? 'text-gold' : 'text-zinc-300'}`;

  return (
    <header className="sticky top-0 z-40 border-b border-amber-900/30 bg-zinc-950/90 backdrop-blur">
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Link to="/" onClick={close} className="flex items-center gap-2 font-serif text-xl font-bold text-zinc-50">
          <Scissors className="h-5 w-5 text-gold" /> {shop ? shop.name : <Skeleton className="h-5 w-40" />}
        </Link>

        <div className="hidden items-center gap-6 md:flex">
          <a href="/#servicos" className="text-zinc-300 transition-colors duration-300 hover:text-gold">Serviços</a>
          <a href="/#galeria" className="text-zinc-300 transition-colors duration-300 hover:text-gold">Galeria</a>
          <a href="/#localizacao" className="text-zinc-300 transition-colors duration-300 hover:text-gold">Localização</a>
          {isAuthenticated && <NavLink to={homePath(user)} className={link}>{homeLabel(user)}</NavLink>}
          <button className="btn-gold !py-2" onClick={() => navigate('/agendar')}>Agende seu horário</button>
          {isAuthenticated ? (
            <button onClick={logout} aria-label="Sair" title={`Sair (${user?.name})`} className="text-zinc-400 transition-colors hover:text-gold"><LogOut className="h-5 w-5" /></button>
          ) : (
            <NavLink to="/login" className={link}>Entrar</NavLink>
          )}
        </div>

        <button className="md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </nav>

      {open && (
        <div className="flex flex-col gap-4 border-t border-amber-900/30 px-4 py-4 md:hidden">
          <a href="/#servicos" onClick={close}>Serviços</a>
          <a href="/#galeria" onClick={close}>Galeria</a>
          <a href="/#localizacao" onClick={close}>Localização</a>
          {isAuthenticated && <Link to={homePath(user)} onClick={close}>{homeLabel(user)}</Link>}
          <Link to="/agendar" onClick={close} className="btn-gold">Agende seu horário</Link>
          {isAuthenticated ? <button onClick={() => { logout(); close(); }} className="text-left text-zinc-400">Sair</button> : <Link to="/login" onClick={close}>Entrar</Link>}
        </div>
      )}
    </header>
  );
}
