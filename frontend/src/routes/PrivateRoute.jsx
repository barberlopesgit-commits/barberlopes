import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

// Página inicial de cada perfil depois do login.
export const homePath = (user) => ({ barber: '/painel', admin: '/admin' })[user?.role] || '/dashboard';
export const homeLabel = (user) => ({ barber: 'Painel', admin: 'Administração' })[user?.role] || 'Minha conta';

export default function PrivateRoute() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

// Só organiza a navegação: quem garante o acesso de verdade é o backend (requireBarber / requireAdmin).
export function RoleRoute({ role }) {
  const { user } = useAuth();
  if (user?.role !== role) return <Navigate to={homePath(user)} replace />;
  return <Outlet />;
}
