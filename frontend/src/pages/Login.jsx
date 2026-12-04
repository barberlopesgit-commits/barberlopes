import { useState } from 'react';
import { useLocation, Navigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { errorMessage } from '../services/api';
import { homePath } from '../routes/PrivateRoute';
import PasswordInput from '../components/ui/PasswordInput';
import { Spinner } from '../components/ui/Spinner';
import EmailTypoHint from '../components/ui/EmailTypoHint';

const GoogleIcon = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
    <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9a6.1 6.1 0 1 1 0-12.2c1.9 0 3.1.8 3.8 1.5l2.6-2.5A9.9 9.9 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.8 0-.7-.1-1.2-.2-2z" />
  </svg>
);

export default function Login() {
  const { login, register, socialLogin, isAuthenticated, user } = useAuth();
  const from = useLocation().state?.from;
  const home = homePath(user);
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', acceptsPromos: false });
  const [error, setError] = useState(new URLSearchParams(window.location.search).get('error') || '');
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) return <Navigate to={from || home} replace />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const run = async (fn) => {
    setError(''); setLoading(true);
    try { await fn(); }
    catch (err) { setError(errorMessage(err, 'Não foi possível entrar. Tente novamente.')); }
    finally { setLoading(false); }
  };
  const submit = (e) => { e.preventDefault(); run(() => (mode === 'login' ? login(form) : register(form))); };
 
  return (
    <div className="wood flex min-h-[80vh] items-center justify-center px-4 py-12">
      <div className="panel w-full max-w-md bg-zinc-950/80 p-8">
        <h1 className="text-3xl font-bold">{mode === 'login' ? 'Entrar na sua conta' : 'Criar conta'}</h1>
        <button type="button" onClick={() => run(() => socialLogin('google'))} disabled={loading}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 py-3 text-sm transition-all duration-300 hover:border-gold disabled:opacity-50">
          <GoogleIcon />Continuar com Google
        </button>
        <p className="my-5 text-center text-sm text-zinc-500">ou use seu e-mail</p>

        <form onSubmit={submit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div><label className="label" htmlFor="name">Nome completo</label><input id="name" required className="input" value={form.name} onChange={set('name')} /></div>
              <div><label className="label" htmlFor="phone">Celular</label><input id="phone" required className="input" placeholder="(11) 99999-9999" value={form.phone} onChange={set('phone')} /></div>
            </>
          )}
          <div><label className="label" htmlFor="email">E-mail</label><input id="email" type="email" required className="input" value={form.email} onChange={set('email')} />
            {mode !== 'login' && <EmailTypoHint value={form.email} onFix={(v) => setForm({ ...form, email: v })} />}</div>
          <div>
            <div className="flex items-center justify-between"><label className="label" htmlFor="password">Senha</label>
              {mode === 'login' && <Link to="/recuperar-senha" state={{ email: form.email }} className="mb-1 py-1 text-sm text-zinc-400 hover:text-gold">Esqueci minha senha</Link>}</div>
            <PasswordInput id="password" required minLength={8} value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </div>
          {mode === 'register' && (
            <label className="flex items-start gap-3 text-sm text-zinc-300">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#d4af37]" checked={form.acceptsPromos} onChange={(e) => setForm({ ...form, acceptsPromos: e.target.checked })} />
              <span>Quero receber convites e promoções da barbearia pelo WhatsApp. Dá para desligar quando quiser, no Perfil.</span>
            </label>
          )}
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <button className="btn-gold w-full" disabled={loading}>{loading ? <><Spinner />Aguarde...</> : mode === 'login' ? 'Entrar' : 'Criar conta'}</button>
        </form>

        <button className="mt-4 w-full py-1 text-center text-sm text-zinc-400 transition-colors hover:text-gold" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'Ainda não tem conta? Cadastre-se' : 'Já tem conta? Entrar'}
        </button>
        <p className="mt-4 text-center text-xs text-zinc-600">A senha precisa ter 8 ou mais caracteres.</p>
        <p className="mt-2 text-center text-xs text-zinc-500">Veja como usamos os seus dados na <Link to="/privacidade" className="underline hover:text-gold">Política de privacidade</Link>.</p>
      </div>
    </div>
  );
}
