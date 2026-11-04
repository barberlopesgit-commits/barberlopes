import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Link2, Pencil, Plus, Unlink } from 'lucide-react';
import { adminManageApi, errorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { useShop } from '../../context/ShopContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import HoursEditor from '../barber/HoursEditor';

function FormModal({ title, busy, onClose, onSubmit, children, error, submitLabel = 'Salvar' }) {
  return (
    <Modal open onClose={onClose} title={title} busy={busy} size="max-w-md"
      footer={<><button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="team-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : submitLabel}</button></>}>
      <form id="team-form" onSubmit={onSubmit} className="space-y-4">{children}{error && <p role="alert" className="text-sm text-red-400">{error}</p>}</form>
    </Modal>
  );
}

// Equipe: barbeiros (aparecem no agendamento) e a conta de acesso de cada um ao painel do barbeiro.
export default function TeamAdmin() {
  const toast = useToast();
  const { reload: reloadShop } = useShop();
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [edit, setEdit] = useState(null);
  const [link, setLink] = useState(null);
  const [hoursOf, setHoursOf] = useState(null); // barbeiro com o editor de horários aberto
  // Estável por barbeiro: o editor recarrega quando load muda.
  const hoursApi = useMemo(() => hoursOf && { load: () => adminManageApi.barberHours(hoursOf.id), save: (b) => adminManageApi.saveBarberHours(hoursOf.id, b) }, [hoursOf]);
  const [unlink, setUnlink] = useState(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => adminManageApi.barbers().then((l) => { setList(l); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { load(); }, [load]);
  const openEdit = (b) => { setError(''); setForm({ name: b?.name ?? '', specialty: b?.specialty ?? '', kids: b?.kids ?? false, whatsapp: b?.whatsapp ?? '', active: b?.active ?? true }); setEdit(b ?? {}); };
  const run = async (fn, ok) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); toast.success(ok); setEdit(null); setLink(null); load(); reloadShop(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  if (state === 'loading') return <LoadingBlock lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar a equipe." onRetry={load} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold">Equipe</h2><p className="mt-1 text-sm text-zinc-400">Barbeiros ativos aparecem no agendamento. A conta ligada dá acesso ao painel do barbeiro.</p></div>
        <button className="btn-gold !py-2" onClick={() => openEdit(null)}><Plus className="h-4 w-4" />Novo barbeiro</button>
      </div>
      <ul className="space-y-2">
        {list.map((b) => (
          <li key={b.id} className={`panel flex flex-wrap items-center gap-3 !py-3 ${b.active ? '' : 'opacity-60'}`}>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{b.name}{b.kids && <span className="ml-2 rounded-full border border-sky-400/50 px-2 py-0.5 text-xs font-normal text-sky-300">Corte infantil</span>}{!b.active && <span className="ml-2 text-xs font-normal text-zinc-500">inativo</span>}</p>
              <p className="text-sm text-zinc-400">{b.specialty || 'Sem especialidade'}{b.whatsapp ? ` · WhatsApp ${b.whatsapp}` : ' · sem WhatsApp para avisos'}</p>
              <p className="text-xs text-zinc-500">{b.account ? `Conta: ${b.account.email}` : 'Sem conta de acesso'}{b.googleConnected ? ' · Google Agenda conectado' : ''} · {b.futureAppointments} agendamento(s) futuro(s)</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => openEdit(b)}><Pencil className="h-4 w-4" />Editar</button>
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setHoursOf(b)}><Clock className="h-4 w-4" />Horários</button>
              {b.account
                ? <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setUnlink(b)}><Unlink className="h-4 w-4" />Desligar conta</button>
                : <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => { setError(''); setForm({ email: '' }); setLink(b); }}><Link2 className="h-4 w-4" />Ligar conta</button>}
            </div>
          </li>
        ))}
      </ul>
      {edit && (
        <FormModal title={edit.id ? `Editar ${edit.name}` : 'Novo barbeiro'} busy={busy} error={error} onClose={() => setEdit(null)}
          onSubmit={(e) => { e.preventDefault(); const data = { ...form, whatsapp: form.whatsapp || null }; run(() => (edit.id ? adminManageApi.updateBarber(edit.id, data) : adminManageApi.createBarber(data)), edit.id ? 'Barbeiro atualizado.' : 'Barbeiro cadastrado.'); }}>
          <div><label className="label" htmlFor="tb-name">Nome</label><input id="tb-name" className="input" required minLength={2} maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className="label" htmlFor="tb-spec">Especialidade</label><input id="tb-spec" className="input" maxLength={80} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} /></div>
          <div><label className="label" htmlFor="tb-wa">WhatsApp (recebe os avisos de agendamento)</label><input id="tb-wa" className="input" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="(11) 99999-9999" /></div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.kids} onChange={(e) => setForm({ ...form, kids: e.target.checked })} />Corta infantil (aparece com o selo Corte infantil no agendamento)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Ativo (aparece no agendamento)</label>
        </FormModal>
      )}
      {hoursOf && (
        <Modal open onClose={() => setHoursOf(null)} title={`Horários de ${hoursOf.name}`} size="max-w-3xl">
          <HoursEditor load={hoursApi.load} save={hoursApi.save} who={hoursOf.name} />
        </Modal>
      )}
      {link && (
        <FormModal title={`Ligar conta a ${link.name}`} busy={busy} error={error} submitLabel="Ligar conta" onClose={() => setLink(null)}
          onSubmit={(e) => { e.preventDefault(); run(() => adminManageApi.linkAccount(link.id, form.email), 'Conta ligada. A pessoa precisa sair e entrar de novo.'); }}>
          <p className="text-sm text-zinc-400">A pessoa cria a conta no site (e-mail e senha ou login social) e você informa o e-mail aqui. Ela passa a ver o painel do barbeiro.</p>
          <div><label className="label" htmlFor="tb-email">E-mail da conta</label><input id="tb-email" type="email" className="input" required value={form.email} onChange={(e) => setForm({ email: e.target.value })} /></div>
        </FormModal>
      )}
      <ConfirmDialog open={!!unlink} onClose={() => setUnlink(null)} danger title="Desligar a conta?" confirmLabel="Desligar"
        message={unlink ? `${unlink.account.email} perde o acesso ao painel do barbeiro na hora (a sessão aberta é encerrada). O cadastro de ${unlink.name} continua.` : ''}
        onConfirm={async () => { await adminManageApi.unlinkAccount(unlink.id); toast.success('Conta desligada.'); load(); }} />
    </div>
  );
}
