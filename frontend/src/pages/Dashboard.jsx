import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, CalendarDays, History, User, Trash2, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { appointmentApi, userApi } from '../services/api';
import { formatDateBR } from '../services/calendar';
import ReminderBanner from '../components/ReminderBanner';

const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const TABS = [
  { id: 'appointments', label: 'Meus agendamentos', icon: CalendarDays },
  { id: 'history', label: 'Histórico de cortes', icon: History },
  { id: 'profile', label: 'Perfil', icon: User },
];

function Profile() {
  const { user, updateUser } = useAuth();
  const [form, setForm] = useState({ name: user.name, email: user.email, phone: user.phone || '', password: '', currentPassword: '' });
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const pick = (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { setAvatar(reader.result); setFile(f); };
    reader.readAsDataURL(f);
  };
  const save = async (e) => {
    e.preventDefault(); setSaving(true); setSaved(false); setError('');
    try {
      let avatarUrl = user.avatar;
      if (file) avatarUrl = (await userApi.uploadAvatar(file, avatar)).avatar;
      const { password, currentPassword, ...rest } = form;
      await updateUser({ ...rest, avatar: avatarUrl, ...(password ? { password } : {}), ...(currentPassword ? { currentPassword } : {}) });
      setForm({ ...form, password: '', currentPassword: '' }); setFile(null); setSaved(true);
    } catch (err) { setError(err.response?.data?.message || 'Não foi possível salvar.'); }
    finally { setSaving(false); }
  };

  return (
    <form onSubmit={save} className="panel max-w-xl space-y-4">
      <div className="flex items-center gap-4">
        <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-gold bg-zinc-800">
          {avatar ? <img src={avatar} alt="Foto de perfil" className="h-full w-full object-cover" /> : <User className="m-6 h-12 w-12 text-zinc-500" />}
        </div>
        <label className="btn-outline cursor-pointer !py-2"><Camera className="h-4 w-4" />Trocar foto<input type="file" accept="image/*" className="sr-only" onChange={pick} /></label>
      </div>
      <div><label className="label" htmlFor="pn">Nome</label><input id="pn" className="input" value={form.name} onChange={set('name')} required /></div>
      <div><label className="label" htmlFor="pe">E-mail</label><input id="pe" type="email" className="input" value={form.email} onChange={set('email')} required /></div>
      <div><label className="label" htmlFor="pp">Celular</label><input id="pp" className="input" placeholder="(11) 99999-9999" value={form.phone} onChange={set('phone')} /></div>
      <div><label className="label" htmlFor="pw">Nova senha</label><input id="pw" type="password" minLength={8} className="input" placeholder="Deixe em branco para manter a atual" value={form.password} onChange={set('password')} /></div>
      {(form.password || form.email !== user.email) && (
        <div><label className="label" htmlFor="pcw">Senha atual (para confirmar a troca)</label><input id="pcw" type="password" className="input" value={form.currentPassword} onChange={set('currentPassword')} /></div>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="flex items-center gap-3">
        <button className="btn-gold" disabled={saving}>{saving ? 'Salvando...' : 'Salvar alterações'}</button>
        {saved && <span className="flex items-center gap-1 text-sm text-green-400"><Check className="h-4 w-4" />Alterações salvas</span>}
      </div>
    </form>
  );
}

function Appointments({ items, reload }) {
  const [confirming, setConfirming] = useState(null);
  const upcoming = items.filter((a) => a.status === 'confirmed');
  const cancelled = items.filter((a) => a.status === 'cancelled');
  const cancel = async (id) => { await appointmentApi.cancel(id); setConfirming(null); reload(); };

  if (!items.length) return <div className="panel"><p>Você ainda não tem agendamentos.</p><Link to="/agendar" className="btn-gold mt-4">Agende seu horário</Link></div>;
  return (
    <div className="space-y-3">
      {upcoming.map((a) => (
        <div key={a.id} className="panel flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold">{a.serviceName}</h3>
            <p className="capitalize text-zinc-400">{formatDateBR(a.date)} às {a.time}</p>
            <p className="text-sm text-zinc-500">Com {a.barberName} · {brl(a.price)}</p>
          </div>
          {confirming === a.id ? (
            <div className="flex items-center gap-2">
              <span className="text-sm">Cancelar este horário?</span>
              <button className="rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white" onClick={() => cancel(a.id)}>Sim, cancelar</button>
              <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => setConfirming(null)}>Manter</button>
            </div>
          ) : (
            <button className="btn-outline !py-2" onClick={() => setConfirming(a.id)}><Trash2 className="h-4 w-4" />Cancelar</button>
          )}
        </div>
      ))}
      {!upcoming.length && <p className="text-zinc-400">Nenhum horário ativo no momento.</p>}
      {cancelled.length > 0 && <p className="pt-4 text-sm text-zinc-500">Cancelados: {cancelled.map((a) => `${a.serviceName} (${a.time})`).join(', ')}</p>}
    </div>
  );
}

function CutHistory({ items }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((h) => (
        <article key={h.id} className="panel overflow-hidden !p-0">
          {h.image && <img src={h.image} alt={h.service} loading="lazy" className="h-40 w-full object-cover" />}
          <div className="p-4">
            <h3 className="font-semibold">{h.service}</h3>
            <p className="text-sm text-zinc-400">{new Date(h.date + 'T00:00').toLocaleDateString('pt-BR')} · {h.barber} · {brl(h.price)}</p>
            <p className="mt-2 text-sm text-zinc-500">{h.notes}</p>
          </div>
        </article>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const [tab, setTab] = useState('appointments');
  const [appts, setAppts] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [a, h] = await Promise.all([appointmentApi.list(), appointmentApi.history()]);
    setAppts(a); setHistory(h); setLoading(false);
  };
  useEffect(() => { load(); }, []);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold">Olá, {user.name.split(' ')[0]}</h1>
      <div className="mt-6 flex gap-2 overflow-x-auto border-b border-amber-900/30" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 transition-colors duration-300 ${tab === id ? 'border-gold text-gold' : 'border-transparent text-zinc-400 hover:text-zinc-200'}`}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>
      <div className="mt-6">
        {loading ? <p className="text-zinc-500">Carregando...</p> : (
          <>
            {tab === 'appointments' && <><ReminderBanner appointments={appts} phone={user.phone} /><Appointments items={appts} reload={load} /></>}
            {tab === 'history' && <CutHistory items={history} />}
            {tab === 'profile' && <Profile />}
          </>
        )}
      </div>
    </div>
  );
}
