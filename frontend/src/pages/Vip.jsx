import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Crown, Info } from 'lucide-react';
import { usePageTitle } from '../hooks/usePageTitle';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { errorMessage, vipApi } from '../services/api';
import { brl } from '../services/calendar';
import Modal from '../components/ui/Modal';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';
import { IncludedServices, RENEWAL_NOTE } from '../components/vip/vipStatus';
import InPerson, { useOnlinePayments } from '../components/InPerson';

const maskCpf = (v) => v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

function SubscribeModal({ plan, needsCpf, onClose }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ cpf: '', phone: user.phone || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      await vipApi.subscribe({ planId: plan.id, cpf: needsCpf ? form.cpf : undefined, phone: form.phone });
      toast.success('Assinatura criada! Pague a primeira mensalidade para liberar os benefícios.');
      navigate('/minha-assinatura');
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Assinar ${plan.name}`} busy={busy}
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="vip-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Criando assinatura...</> : `Assinar por ${brl(plan.price)}/mês`}</button>
      </>}>
      <form id="vip-form" onSubmit={submit} className="space-y-4">
        <p className="flex gap-2 rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300"><Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" />{RENEWAL_NOTE}</p>
        {needsCpf && (
          <div>
            <label className="label" htmlFor="vip-cpf">CPF</label>
            <input id="vip-cpf" className="input" inputMode="numeric" required value={form.cpf} onChange={(e) => setForm({ ...form, cpf: maskCpf(e.target.value) })} placeholder="000.000.000-00" />
            <p className="mt-1 text-xs text-zinc-500">Exigido pelo meio de pagamento (Asaas). Não fica guardado no nosso sistema.</p>
          </div>
        )}
        <div><label className="label" htmlFor="vip-phone">Celular (avisos de mensalidade)</label><input id="vip-phone" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
        {plan.rules && <div><p className="label">Regras de utilização</p><p className="whitespace-pre-line text-sm text-zinc-400">{plan.rules}</p></div>}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function Vip() {
  usePageTitle('Clube VIP', 'Clube VIP da Barbearia Lopes: planos mensais de corte e barba com vantagens para assinantes.');
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [plans, setPlans] = useState([]);
  const [me, setMe] = useState(null);
  const [state, setState] = useState('loading');
  const [chosen, setChosen] = useState(null);
  const online = useOnlinePayments();

  const load = useCallback(async () => {
    setState('loading');
    try {
      const [p, m] = await Promise.all([vipApi.plans(), isAuthenticated ? vipApi.me() : Promise.resolve(null)]);
      setPlans(p); setMe(m); setState('ready');
    } catch { setState('error'); }
  }, [isAuthenticated]);
  useEffect(() => { load(); }, [load]);

  const open = me?.subscription && me.subscription.status !== 'cancelled';
  const choose = (p) => { if (!isAuthenticated) navigate('/login', { state: { from: '/vip' } }); else setChosen(p); };

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="flex items-center gap-3 text-3xl font-bold"><Crown className="h-8 w-8 text-gold" />Plano VIP</h1>
      <p className="mt-2 max-w-2xl text-zinc-400">Assine e tenha seus serviços favoritos incluídos todo mês.</p>
      {open && <div className="panel mt-6 flex flex-wrap items-center justify-between gap-3 border-gold/50"><p>Você já assina o <strong>{me.subscription.planName}</strong>.</p><Link to="/minha-assinatura" className="btn-gold !py-2">Ver minha assinatura</Link></div>}
      <div className="mt-8">
        {state === 'loading' && <LoadingBlock label="Carregando planos..." lines={2} />}
        {state === 'error' && <ErrorBlock message="Não foi possível carregar os planos." onRetry={load} />}
        {state === 'ready' && !plans.length && <div className="panel text-zinc-400">Nenhum plano disponível no momento.</div>}
        {state === 'ready' && plans.length > 0 && (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {plans.map((p) => (
              <article key={p.id} className="panel flex flex-col gap-4">
                <div>
                  <h2 className="text-2xl font-bold">{p.name}</h2>
                  <p className="mt-1"><span className="font-serif text-3xl text-gold">{brl(p.price)}</span><span className="text-zinc-400">/mês</span></p>
                  {p.description && <p className="mt-2 text-sm text-zinc-400">{p.description}</p>}
                </div>
                <IncludedServices services={p.services} />
                {p.benefits.length > 0 && <ul className="space-y-1 text-sm text-zinc-300">{p.benefits.map((b) => <li key={b}>★ {b}</li>)}</ul>}
                {p.rules && <details className="text-sm text-zinc-400"><summary className="cursor-pointer text-zinc-300">Regras de utilização</summary><p className="mt-2 whitespace-pre-line">{p.rules}</p></details>}
                {online
                  ? <button className="btn-gold mt-auto" disabled={open || (me && !me.enabled)} onClick={() => choose(p)}>{open ? 'Você já é assinante' : 'Assinar'}</button>
                  : <div className="mt-auto"><InPerson text="Assinatura e pagamento direto na barbearia." whatsappMessage={`Olá! Quero assinar o plano ${p.name}.`} /></div>}
              </article>
            ))}
          </div>
        )}
      </div>
      {online && <p className="mt-6 flex gap-2 text-sm text-zinc-500"><Info className="mt-0.5 h-4 w-4 shrink-0" />{RENEWAL_NOTE}</p>}
      {chosen && <SubscribeModal plan={chosen} needsCpf={me?.needsCpf} onClose={() => setChosen(null)} />}
    </div>
  );
}
