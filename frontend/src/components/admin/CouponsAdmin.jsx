import { useCallback, useEffect, useState } from 'react';
import { Plus, TicketPercent, Trash2 } from 'lucide-react';
import { couponsApi, errorMessage } from '../../services/api';
import { brl, formatDateBR, toISODate } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

const EMPTY = { code: '', kind: 'percent', value: '', validUntil: '', maxUses: '' };
const off = (c) => (c.kind === 'percent' ? `${c.value}%` : brl(c.value));

function status(c) {
  if (!c.active) return ['Desativado', 'text-zinc-500'];
  if (c.expired) return ['Vencido', 'text-zinc-500'];
  if (c.maxUses != null && c.uses >= c.maxUses) return ['Esgotado', 'text-amber-300'];
  return ['Ativo', 'text-green-400'];
}

// Cupons de desconto: o cliente usa no agendamento pelo site, e a recepção ao marcar por ele.
export default function CouponsAdmin() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(() => {
    setError('');
    couponsApi.list().then(setList).catch((err) => setError(errorMessage(err)));
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await couponsApi.create({ code: form.code, kind: form.kind, value: Number(String(form.value).replace(',', '.')), validUntil: form.validUntil || null, maxUses: form.maxUses ? Number(form.maxUses) : null });
      toast.success('Cupom criado.'); setForm(null); load();
    } catch (err) { toast.error(errorMessage(err)); } finally { setSaving(false); }
  };
  const toggle = async (c) => {
    setBusyId(c.id);
    try { await couponsApi.update(c.id, { active: !c.active }); toast.success(c.active ? 'Cupom desativado.' : 'Cupom ativado.'); load(); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusyId(null); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Cupons</h2>
          <p className="mt-1 text-sm text-zinc-400">O cliente digita o cupom ao agendar pelo site, ou a recepção aplica ao marcar por ele. Cada cliente usa cada cupom uma vez, e o cupom não soma com o desconto de retorno: vale o maior.</p>
        </div>
        {!form && <button className="btn-gold" onClick={() => setForm(EMPTY)}><Plus className="h-4 w-4" />Novo cupom</button>}
      </div>

      {form && (
        <form onSubmit={create} className="panel grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <label className="lg:col-span-2"><span className="label">Código</span>
            <input className="input uppercase" placeholder="PRIMEIROCORTE" maxLength={30} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\s/g, '') })} required autoFocus />
          </label>
          <label><span className="label">Tipo</span>
            <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="percent">Percentual (%)</option>
              <option value="amount">Valor (R$)</option>
            </select>
          </label>
          <label><span className="label">{form.kind === 'percent' ? 'Desconto (%)' : 'Desconto (R$)'}</span>
            <input className="input" inputMode="decimal" placeholder={form.kind === 'percent' ? '50' : '15,00'} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} required />
          </label>
          <span className="hidden lg:block" />
          <label><span className="label">Válido até (opcional)</span><input className="input" type="date" min={toISODate(new Date())} value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></label>
          <label><span className="label">Limite de usos (opcional)</span><input className="input" type="number" min={1} placeholder="Sem limite" value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} /></label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <button className="btn-gold" disabled={saving}>{saving ? <><Spinner />Salvando...</> : 'Criar cupom'}</button>
            <button type="button" className="btn-outline" onClick={() => setForm(null)}>Cancelar</button>
          </div>
          <p className="text-xs text-zinc-500 sm:col-span-2 lg:col-span-5">Depois de criado, o código e o desconto não mudam (para outro valor, crie outro cupom). Validade e ativação podem ser alteradas.</p>
        </form>
      )}

      {error ? <ErrorBlock message={error} onRetry={load} /> : !list ? <LoadingBlock lines={3} /> : !list.length ? (
        <div className="panel text-center text-zinc-400"><TicketPercent className="mx-auto mb-2 h-8 w-8 text-gold" />Nenhum cupom ainda. Crie o primeiro em “Novo cupom”.</div>
      ) : (
        <ul className="panel divide-y divide-zinc-800 !p-0">
          {list.map((c) => {
            const [label, color] = status(c);
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="font-semibold text-zinc-50">{c.code} <span className="ml-1 text-gold">{off(c)}</span> <span className={`ml-2 text-xs ${color}`}>{label}</span></p>
                  <p className="text-sm text-zinc-400">
                    {c.uses} uso(s){c.maxUses != null ? ` de ${c.maxUses}` : ''} · {c.validUntil ? `válido até ${formatDateBR(c.validUntil)}` : 'sem validade'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={busyId === c.id} onClick={() => toggle(c)}>{busyId === c.id ? <Spinner /> : c.active ? 'Desativar' : 'Ativar'}</button>
                  {c.uses === 0 && <button className="btn-outline !border-red-400/50 !px-3 !py-1.5 text-sm !text-red-300" onClick={() => setRemoving(c)} aria-label={`Apagar ${c.code}`}><Trash2 className="h-4 w-4" /></button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title={removing ? `Apagar o cupom ${removing.code}?` : ''} confirmLabel="Apagar"
        message="O cupom ainda não foi usado. Depois de apagado, ninguém consegue usar este código."
        onConfirm={async () => { await couponsApi.remove(removing.id); toast.success('Cupom apagado.'); load(); }} />
    </div>
  );
}
