import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, UserMinus, UserPlus } from 'lucide-react';
import { adminManageApi, errorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

const LEVELS = [
  ['Cliente', 'Agenda horários, compra na loja, assina o VIP e vê o próprio histórico.'],
  ['Barbeiro', 'Tudo do cliente + a própria agenda, bloqueios, avisos, Google Agenda e as próprias comissões. Ligado em Equipe.'],
  ['Administrador', 'Este painel inteiro. Conta separada (não pode ser barbeiro).'],
];

// Permissões: quem é administrador. As regras são checadas no servidor em cada requisição.
export default function AdminsAdmin() {
  const toast = useToast();
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);
  const load = useCallback(() => adminManageApi.admins().then((l) => { setList(l); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { load(); }, [load]);
  const add = async (e) => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try { await adminManageApi.addAdmin(email.trim()); toast.success('Administrador adicionado. A pessoa precisa sair e entrar de novo.'); setEmail(''); load(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  if (state === 'loading') return <LoadingBlock lines={2} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os administradores." onRetry={load} />;
  return (
    <div className="space-y-6">
      <div><h2 className="text-xl font-semibold">Permissões</h2><p className="mt-1 text-sm text-zinc-400">Níveis de acesso do sistema:</p>
        <ul className="mt-2 space-y-1 text-sm">{LEVELS.map(([n, d]) => <li key={n}><strong>{n}:</strong> <span className="text-zinc-400">{d}</span></li>)}</ul></div>
      <section>
        <h3 className="mb-2 font-semibold">Administradores</h3>
        <ul className="space-y-2">
          {list.map((a) => (
            <li key={a.id} className="panel flex flex-wrap items-center justify-between gap-3 !py-3">
              <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-gold" aria-hidden="true" />{a.name} <span className="text-sm text-zinc-500">{a.email}</span>{a.you && <span className="text-xs text-gold">(você)</span>}</span>
              {!a.you && <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setRemoving(a)}><UserMinus className="h-4 w-4" />Remover acesso</button>}
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-2">
          <div className="min-w-64 flex-1"><label className="label" htmlFor="ad-email">Adicionar administrador (e-mail de uma conta já criada no site)</label>
            <input id="ad-email" type="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button className="btn-gold !py-3" disabled={busy}>{busy ? <Spinner /> : <UserPlus className="h-4 w-4" />}Adicionar</button>
        </form>
        {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      </section>
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Remover acesso de administrador?" confirmLabel="Remover acesso"
        message={removing ? `${removing.name} volta a ser cliente e a sessão aberta é encerrada na hora.` : ''}
        onConfirm={async () => { await adminManageApi.removeAdmin(removing.id); toast.success('Acesso removido.'); load(); }} />
    </div>
  );
}
