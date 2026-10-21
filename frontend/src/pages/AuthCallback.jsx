import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { homePath } from '../routes/PrivateRoute';

// Destino do login social: o backend redireciona para /auth/callback#token=...
export default function AuthCallback() {
  const { completeSocialLogin } = useAuth();
  const navigate = useNavigate();
  const ran = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    window.history.replaceState(null, '', window.location.pathname); // tira o token da barra de endereço
    if (!token) { navigate(`/login?error=${encodeURIComponent('Login social cancelado.')}`, { replace: true }); return; }
    completeSocialLogin(token)
      .then((u) => navigate(homePath(u), { replace: true }))
      .catch(() => setError('Não foi possível concluir o login. Tente novamente.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- roda uma única vez, ao voltar do provedor

  return <p className="p-16 text-center text-zinc-400">{error || 'Entrando...'}</p>;
}
