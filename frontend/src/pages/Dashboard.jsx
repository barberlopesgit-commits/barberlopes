import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Camera, CalendarDays, History, User, Trash2, Smartphone, ShoppingBag, Crown, Mic2 } from 'lucide-react';
import { OrdersList } from './MyOrders';
import { SubscriptionPanel } from './MySubscription';
import { RegistrationsList } from './Registration';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useShop } from '../context/ShopContext';
import { appointmentApi, errorMessage, userApi } from '../services/api';
import { formatDateBR, brl } from '../services/calendar';
import ReminderBanner from '../components/ReminderBanner';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import PasswordInput from '../components/ui/PasswordInput';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';

const TABS = [
  { id: 'appointments', label: 'Meus agendamentos', icon: CalendarDays },
  { id: 'history', label: 'Histórico de cortes', icon: History },
  { id: 'orders', label: 'Compras', icon: ShoppingBag },
  { id: 'registrations', label: 'Inscrições', icon: Mic2 },
  { id: 'vip', label: 'Plano VIP', icon: Crown },
  { id: 'profile', label: 'Perfil', icon: User },
];
const MAX_AVATAR = 2 * 1024 * 1024; // mesmo limite do backend
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// Perfil da conta: o mesmo para cliente, barbeiro (Painel → Meu perfil) e administrador (Administração → Meu perfil).
export function Profile() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ name: user.name, email: user.email, phone: user.phone || '', password: '', currentPassword: '' });
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const pick = (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!AVATAR_TYPES.includes(f.type)) { setError('Use uma imagem JPG, PNG ou WEBP.'); return; }
    if (f.size > MAX_AVATAR) { setError('A imagem precisa ter no máximo 2 MB.'); return; }
    setError('');
    const reader = new FileReader();
    reader.onload = () => { setAvatar(reader.result); setFile(f); };
    reader.readAsDataURL(f);
  };
  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    try {
      if (file) {
        setSaving('Enviando foto...');
        const { avatar: url } = await userApi.uploadAvatar(file, avatar);
        setAvatar(url); setFile(null);
      }
      setSaving('Salvando...');
      const { password, currentPassword, ...rest } = form;
      await updateUser({ ...rest, ...(password ? { password } : {}), ...(currentPassword ? { currentPassword } : {}) });
      setForm((f) => ({ ...f, password: '', currentPassword: '' }));
      toast.success('Perfil atualizado.');
    } catch (err) { setError(errorMessage(err, 'Não foi possível salvar.')); }
    finally { setSaving(''); }
  };

  return (
    <form onSubmit={save} className="panel max-w-xl space-y-4">
      <div className="flex items-center gap-4">
        <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-gold bg-zinc-800">
          {avatar ? <img src={avatar} alt="Foto de perfil" className="h-full w-full object-cover" /> : <User className="m-6 h-12 w-12 text-zinc-500" />}
        </div>
        <label className="btn-outline cursor-pointer !py-2"><Camera className="h-4 w-4" />Trocar foto<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={pick} disabled={!!saving} /></label>
      </div>
      {file && <p className="text-xs text-zinc-500">Prévia da nova foto. Ela só é enviada quando você salvar.</p>}
      <div><label className="label" htmlFor="pn">Nome</label><input id="pn" className="input" value={form.name} onChange={set('name')} required /></div>
      <div><label className="label" htmlFor="pe">E-mail</label><input id="pe" type="email" className="input" value={form.email} onChange={set('email')} required /></div>
      <div><label className="label" htmlFor="pp">Celular (WhatsApp)</label><input id="pp" className="input" placeholder="(11) 99999-9999" value={form.phone} onChange={set('phone')} /></div>
      <div><label className="label" htmlFor="pw">Nova senha</label><PasswordInput id="pw" minLength={8} placeholder="Deixe em branco para manter a atual" value={form.password} onChange={set('password')} autoComplete="new-password" /></div>
      {(form.password || form.email !== user.email) && (
        <div><label className="label" htmlFor="pcw">Senha atual (para confirmar a troca)</label><PasswordInput id="pcw" value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" /></div>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <button className="btn-gold" disabled={!!saving}>{saving ? <><Spinner />{saving}</> : 'Salvar alterações'}</button>
    </form>
  );
}

// Convites e promoções por WhatsApp (retorno de 15 dias e campanhas): o cliente decide. Avisos do que ele contratou continuam.
function ReturnMessages() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const change = async (e) => {
    const on = e.target.checked;
    setSaving(true);
    try { await updateUser({ returnMessages: on }); toast.success(on ? 'Você vai receber convites e promoções.' : 'Você não receberá mais convites e promoções.'); }
    catch (err) { toast.error(errorMessage(err)); } finally { setSaving(false); }
  };
  return (
    <section className="panel" aria-labelledby="msg-title">
      <h2 id="msg-title" className="font-semibold">Mensagens no WhatsApp</h2>
      <label className="mt-3 flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#d4af37]" checked={user.returnMessages !== false} disabled={saving} onChange={change} />
        <span>Quero receber convites e promoções da barbearia, como o convite para voltar cerca de 15 dias depois de cada atendimento e campanhas com desconto.</span>
      </label>
      <p className="mt-2 text-xs text-zinc-500">Os avisos de agendamentos, pedidos e inscrições continuam sendo enviados.</p>
    </section>
  );
}

// Exclusão da conta: confirma de propósito, porque não dá para desfazer.
function DeleteAccount() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await userApi.deleteAccount({ confirm, ...(user.hasPassword ? { password } : {}) });
      toast.success('Sua conta foi excluída.');
      navigate('/', { replace: true });
      logout();
    } catch (err) { setError(errorMessage(err, 'Não foi possível excluir a conta.')); setBusy(false); }
  };
  if (!open) return <button type="button" className="text-sm text-red-300 underline hover:text-red-200" onClick={() => setOpen(true)}>Excluir minha conta</button>;
  return (
    <form onSubmit={submit} className="panel space-y-4 border-red-400/40">
      <h2 className="font-semibold text-red-300">Excluir minha conta</h2>
      <p className="text-sm text-zinc-300">Seu acesso, nome, e-mail, celular e foto serão apagados, e isso <strong>não pode ser desfeito</strong>. Os registros de atendimentos e compras continuam na barbearia sem identificar você, porque são exigidos para a contabilidade.</p>
      <p className="text-sm text-zinc-400">Se tiver horário marcado, pedido em andamento ou plano VIP, resolva isso antes.</p>
      {user.hasPassword && <div><label className="label" htmlFor="del-pw">Sua senha</label><PasswordInput id="del-pw" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></div>}
      <div><label className="label" htmlFor="del-confirm">Digite EXCLUIR para confirmar</label><input id="del-confirm" className="input" required autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-outline !border-red-400/60 !py-2 !text-red-300" disabled={busy || confirm !== 'EXCLUIR'}>{busy ? <><Spinner />Excluindo...</> : 'Excluir definitivamente'}</button>
        <button type="button" className="btn-outline !py-2" disabled={busy} onClick={() => { setOpen(false); setError(''); setConfirm(''); setPassword(''); }}>Manter minha conta</button>
      </div>
    </form>
  );
}

// Texto do prazo (padrão: 2 horas), vindo do servidor em /api/shop.
const limitText = (min = 120) => (min % 60 === 0 ? `${min / 60} hora${min === 60 ? '' : 's'}` : `${min} minutos`);

function Appointments({ items, reload }) {
  const toast = useToast();
  const { shop } = useShop();
  const [cancelling, setCancelling] = useState(null);
  const upcoming = items.filter((a) => a.status === 'confirmed');
  const cancelled = items.filter((a) => a.status === 'cancelled');
  const cancel = async () => {
    await appointmentApi.cancel(cancelling.id); // se falhar, o ConfirmDialog mostra o erro e continua aberto
    toast.success('Agendamento cancelado.');
    reload();
  };

  if (!items.length) return <div className="panel"><p>Você ainda não tem agendamentos.</p><Link to="/agendar" className="btn-gold mt-4">Agende seu horário</Link></div>;
  return (
    <div className="space-y-3">
      {upcoming.map((a) => (
        <div key={a.id} className="panel flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold">{a.serviceName}</h3>
            <p className="text-zinc-400">{formatDateBR(a.date)}, {a.time}{a.endTime ? ` às ${a.endTime}` : ""}</p>
            <p className="text-sm text-zinc-500">Com {a.barberName} · {brl(a.price)}</p>
          </div>
          {a.canCancel !== false
            ? <button className="btn-outline !py-2" onClick={() => setCancelling(a)}><Trash2 className="h-4 w-4" />Cancelar</button>
            : <p className="max-w-xs text-sm text-zinc-400">Cancelamento pelo site só até {limitText(shop?.cancelLimitMinutes)} antes.{' '}
                {shop?.whatsapp ? <a className="text-gold hover:underline" href={`https://wa.me/${shop.whatsapp}`} target="_blank" rel="noreferrer">Fale com a barbearia</a> : 'Fale com a barbearia.'}</p>}
        </div>
      ))}
      {upcoming.length > 0 && <p className="text-xs text-zinc-500">Você pode cancelar pelo site até {limitText(shop?.cancelLimitMinutes)} antes do horário. O pagamento é feito na barbearia, depois do atendimento.</p>}
      {!upcoming.length && <p className="text-zinc-400">Nenhum horário ativo no momento. <Link to="/agendar" className="text-gold hover:underline">Agendar agora</Link></p>}
      {cancelled.length > 0 && <p className="pt-4 text-sm text-zinc-500">Cancelados: {cancelled.map((a) => `${a.serviceName} (${a.date.split('-').reverse().join('/')} ${a.time})`).join(', ')}</p>}
      <ConfirmDialog open={!!cancelling} onClose={() => setCancelling(null)} onConfirm={cancel} danger
        title="Cancelar agendamento?" confirmLabel="Sim, cancelar" cancelLabel="Manter horário"
        message={cancelling ? `${cancelling.serviceName} com ${cancelling.barberName}, ${formatDateBR(cancelling.date)} às ${cancelling.time}. O horário fica livre para outra pessoa.` : ''} />
    </div>
  );
}

function CutHistory({ items }) {
  if (!items.length) return <div className="panel"><p className="text-zinc-400">Seus atendimentos concluídos aparecem aqui.</p></div>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((h) => (
        <article key={h.id} className="panel overflow-hidden !p-0">
          {h.image && <img src={h.image} alt={h.service} loading="lazy" className="h-40 w-full object-cover" />}
          <div className="p-4">
            <h3 className="font-semibold">{h.service}</h3>
            <p className="text-sm text-zinc-400">{new Date(h.date + 'T00:00').toLocaleDateString('pt-BR')} · {h.barber} · {brl(h.price)}</p>
            {h.notes && <p className="mt-2 text-sm text-zinc-500">{h.notes}</p>}
          </div>
        </article>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const initialTab = useLocation().state?.tab; // links como "Minhas inscrições" abrem direto na aba
  const [tab, setTab] = useState(TABS.some((t) => t.id === initialTab) ? initialTab : 'appointments');
  const [appts, setAppts] = useState([]);
  const [history, setHistory] = useState([]);
  const [status, setStatus] = useState('loading');

  const load = useCallback(async () => {
    try {
      const [a, h] = await Promise.all([appointmentApi.list(), appointmentApi.history()]);
      setAppts(a); setHistory(h); setStatus('ready');
    } catch { setStatus('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold">Olá, {user.name.split(' ')[0]}</h1>
      {!user.phone && tab !== 'profile' && (
        <div className="panel mt-4 flex flex-wrap items-center justify-between gap-3 border-gold/40">
          <p className="flex items-center gap-2 text-sm"><Smartphone className="h-4 w-4 text-gold" />Cadastre seu celular para receber confirmações e lembretes no WhatsApp.</p>
          <button className="btn-outline !py-2" onClick={() => setTab('profile')}>Cadastrar celular</button>
        </div>
      )}
      <div className="mt-6 flex gap-2 overflow-x-auto border-b border-amber-900/30" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 transition-colors duration-300 ${tab === id ? 'border-gold text-gold' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>
      <div className="mt-6">
        {tab === 'vip' ? <SubscriptionPanel /> : tab === 'orders' ? <OrdersList /> : tab === 'registrations' ? <RegistrationsList /> : tab === 'profile' ? <div className="max-w-xl space-y-4"><Profile />{user.role === 'client' && <><ReturnMessages /><DeleteAccount /></>}</div> : (
          <>
            {status === 'loading' && <LoadingBlock />}
            {status === 'error' && <ErrorBlock message="Não foi possível carregar seus agendamentos." onRetry={() => { setStatus('loading'); load(); }} />}
            {status === 'ready' && tab === 'appointments' && <><ReminderBanner appointments={appts} phone={user.phone} /><Appointments items={appts} reload={load} /></>}
            {status === 'ready' && tab === 'history' && <CutHistory items={history} />}
          </>
        )}
      </div>
    </div>
  );
}
