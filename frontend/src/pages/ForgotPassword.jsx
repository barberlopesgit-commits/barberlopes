import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { KeyRound, MailCheck, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { authApi, errorMessage } from '../services/api';
import { homePath } from '../routes/PrivateRoute';
import PasswordInput from '../components/ui/PasswordInput';
import { Spinner } from '../components/ui/Spinner';

const STEPS = ['E-mail', 'Código', 'Nova senha'];
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// Relógio que atualiza a cada segundo enquanto a página estiver aberta (prazos do código e do reenvio).
function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

export default function ForgotPassword() {
  const { resetPassword } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const now = useNow();
  const location = useLocation();
  const [step, setStep] = useState(0);
  const [email, setEmail] = useState(location.state?.email ?? '');
  const [code, setCode] = useState('');
  const [form, setForm] = useState({ password: '', confirmPassword: '' });
  const [resetToken, setResetToken] = useState('');
  const [deadlines, setDeadlines] = useState({ code: 0, resend: 0, token: 0 });
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const sendCode = () => run(async () => {
    const r = await authApi.forgotPassword(email.trim());
    setDeadlines((d) => ({ ...d, code: Date.now() + r.expiresInMinutes * 60000, resend: Date.now() + r.resendAfterSeconds * 1000 }));
    setInfo(r.message); setCode(''); setStep(1);
  });
  const verify = (e) => { e.preventDefault(); run(async () => {
    const { resetToken: t } = await authApi.verifyResetCode(email.trim(), code);
    setResetToken(t); setDeadlines((d) => ({ ...d, token: Date.now() + 10 * 60000 })); setStep(2);
  }); };
  const save = (e) => { e.preventDefault(); run(async () => {
    if (form.password !== form.confirmPassword) throw new Error('As senhas não conferem.');
    const user = await resetPassword({ resetToken, ...form });
    toast.success('Senha alterada. Você já está conectado; as outras sessões foram encerradas.');
    navigate(homePath(user), { replace: true });
  }); };

  const codeExpired = step === 1 && now >= deadlines.code;
  const tokenExpired = step === 2 && now >= deadlines.token;
  const canResend = now >= deadlines.resend;

  return (
    <div className="wood flex min-h-[80vh] items-center justify-center px-4 py-12">
      <div className="panel w-full max-w-md bg-zinc-950/80 p-8">
        <h1 className="text-3xl font-bold">Recuperar senha</h1>
        <ol className="mt-5 flex gap-2 text-sm">
          {STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={`flex-1 border-t-2 pt-2 ${i <= step ? 'border-gold text-gold' : 'border-zinc-800 text-zinc-600'}`}>{s}</li>)}
        </ol>

        {step === 0 && (
          <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); sendCode(); }}>
            <p className="text-sm text-zinc-400">Informe o e-mail da sua conta. Enviaremos um código de 6 números para você criar uma nova senha.</p>
            <div><label className="label" htmlFor="fp-email">E-mail</label><input id="fp-email" type="email" required autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <button className="btn-gold w-full" disabled={busy}>{busy ? <><Spinner />Enviando...</> : 'Enviar código'}</button>
          </form>
        )}

        {step === 1 && (
          <form className="mt-6 space-y-4" onSubmit={verify}>
            <p className="flex gap-2 text-sm text-zinc-300"><MailCheck className="h-5 w-5 shrink-0 text-gold" />{info}</p>
            <div>
              <label className="label" htmlFor="fp-code">Código de verificação</label>
              <input id="fp-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus
                className="input text-center font-mono text-2xl tracking-[0.5em]" value={code} disabled={codeExpired}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-describedby="fp-code-help" />
              <p id="fp-code-help" className={`mt-1 text-xs ${codeExpired ? 'text-red-400' : 'text-zinc-500'}`} aria-live="polite">
                {codeExpired ? 'O código expirou. Peça um novo.' : `Expira em ${mmss(deadlines.code - now)}.`}
              </p>
            </div>
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <button className="btn-gold w-full" disabled={busy || codeExpired || code.length !== 6}>{busy ? <><Spinner />Conferindo...</> : <><ShieldCheck className="h-5 w-5" />Confirmar código</>}</button>
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <button type="button" className="text-zinc-400 hover:text-gold disabled:cursor-not-allowed disabled:opacity-50" disabled={!canResend || busy} onClick={sendCode}>
                {canResend ? 'Enviar outro código' : `Reenviar em ${mmss(deadlines.resend - now)}`}
              </button>
              <button type="button" className="text-zinc-400 hover:text-gold" onClick={() => { setStep(0); setError(''); }}>Trocar e-mail</button>
            </div>
          </form>
        )}

        {step === 2 && (
          <form className="mt-6 space-y-4" onSubmit={save}>
            <p className="flex gap-2 text-sm text-zinc-300"><KeyRound className="h-5 w-5 shrink-0 text-gold" />Código confirmado. Escolha a nova senha{tokenExpired ? '' : ` (prazo: ${mmss(deadlines.token - now)})`}.</p>
            <div><label className="label" htmlFor="fp-pw">Nova senha</label><PasswordInput id="fp-pw" required minLength={8} maxLength={128} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
            <div><label className="label" htmlFor="fp-pw2">Repita a nova senha</label><PasswordInput id="fp-pw2" required minLength={8} maxLength={128} autoComplete="new-password" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} /></div>
            <p className="text-xs text-zinc-500">Mínimo de 8 caracteres. Ao salvar, você sai de todos os outros aparelhos.</p>
            {tokenExpired && <p role="alert" className="text-sm text-red-400">O prazo acabou. <button type="button" className="underline" onClick={() => { setStep(0); setError(''); }}>Peça um novo código</button>.</p>}
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <button className="btn-gold w-full" disabled={busy || tokenExpired}>{busy ? <><Spinner />Salvando...</> : 'Salvar nova senha'}</button>
          </form>
        )}

        <p className="mt-6 text-center text-sm"><Link to="/login" className="text-zinc-400 hover:text-gold">Voltar para o login</Link></p>
      </div>
    </div>
  );
}
