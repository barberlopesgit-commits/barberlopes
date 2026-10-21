import { useCallback, useEffect, useMemo, useState } from 'react';
import { Trash2, Wallet, X } from 'lucide-react';
import { adminFinanceApi, errorMessage } from '../../../services/api';
import { brl, toISODate } from '../../../services/calendar';
import { useShop } from '../../../context/ShopContext';
import { useToast } from '../../../context/ToastContext';
import Modal from '../../ui/Modal';
import ConfirmDialog from '../../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../../ui/Spinner';
import { parsePrice } from '../MenuManager';
import { brDate, METHODS, PeriodFilter, presetRange } from './shared';

const C_STATUS = { pending: 'Pendente', paid: 'Paga', cancelled: 'Cancelada' };

function Rules() {
  const toast = useToast();
  const { barbers, services } = useShop();
  const [rules, setRules] = useState([]);
  const [state, setState] = useState('loading');
  const [form, setForm] = useState({ barberId: '', serviceId: '', kind: 'percent', value: '' });
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const load = useCallback(() => adminFinanceApi.rules().then((r) => { setRules(r); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    const v = parsePrice(form.value);
    if (!Number.isFinite(v) || v < 0 || (form.kind === 'percent' && v > 100)) { toast.error(form.kind === 'percent' ? 'Percentual entre 0 e 100.' : 'Informe o valor fixo.'); return; }
    setBusy(true);
    try {
      await adminFinanceApi.saveRule({ barberId: form.barberId || null, serviceId: form.serviceId || null, percent: form.kind === 'percent' ? v : null, fixed: form.kind === 'fixed' ? v : null });
      toast.success('Regra salva. Vale para os próximos atendimentos concluídos.'); setForm({ ...form, value: '' }); load();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  if (state === 'loading') return <LoadingBlock lines={1} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar as regras." onRetry={load} />;
  return (
    <section className="space-y-3">
      <h3 className="font-semibold">Regras de comissão</h3>
      <p className="text-sm text-zinc-400">Vale a mais específica: barbeiro + serviço › só barbeiro › só serviço › geral. A comissão é calculada sobre o valor bruto do serviço quando o atendimento é concluído (inclusive serviço coberto pelo VIP) e não muda se a regra mudar depois.</p>
      {!rules.length && <p className="text-sm text-amber-300">Nenhuma regra: comissões serão geradas com valor zero. Comece por uma regra geral.</p>}
      <ul className="divide-y divide-zinc-800 text-sm">
        {rules.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2">
            <span>{r.barberName ?? 'Todos os barbeiros'} · {r.serviceName ?? 'Todos os serviços'}: <strong>{r.label}</strong></span>
            <button className="text-zinc-500 hover:text-red-400" onClick={() => setRemoving(r)} aria-label="Remover regra"><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2 rounded-lg border border-zinc-800 p-3 text-sm">
        <div><label className="label" htmlFor="cr-b">Barbeiro</label><select id="cr-b" className="input !py-1.5" value={form.barberId} onChange={(e) => setForm({ ...form, barberId: e.target.value })}><option value="">Todos</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div><label className="label" htmlFor="cr-s">Serviço</label><select id="cr-s" className="input !py-1.5" value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}><option value="">Todos</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label className="label" htmlFor="cr-k">Tipo</label><select id="cr-k" className="input !py-1.5" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="percent">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></div>
        <div><label className="label" htmlFor="cr-v">{form.kind === 'percent' ? '%' : 'R$'}</label><input id="cr-v" className="input !w-28 !py-1.5" inputMode="decimal" required value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder={form.kind === 'percent' ? '40' : '15,00'} /></div>
        <button className="btn-gold !py-1.5" disabled={busy}>{busy ? <Spinner /> : null}Salvar regra</button>
      </form>
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Remover regra?" confirmLabel="Remover"
        message="Comissões já geradas não mudam. Os próximos atendimentos usam a próxima regra mais específica."
        onConfirm={async () => { await adminFinanceApi.removeRule(removing.id); toast.success('Regra removida.'); load(); }} />
    </section>
  );
}

function PayModal({ barberName, items, onClose, onPaid, barberId }) {
  const [form, setForm] = useState({ paidOn: toISODate(new Date()), method: 'PIX', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = items.reduce((s, c) => s + c.commission, 0);
  const submit = async (e) => {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try { onPaid(await adminFinanceApi.payCommissions({ barberId, ids: items.map((c) => c.id), ...form, notes: form.notes || undefined })); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Pagar comissões de ${barberName}`} busy={busy} size="max-w-md"
      footer={<><button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="pay-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Registrando...</> : `Registrar pagamento de ${brl(total)}`}</button></>}>
      <form id="pay-form" onSubmit={submit} className="space-y-3">
        <p className="text-sm text-zinc-300">{items.length} comissão(ões), total <strong>{brl(total)}</strong>. Registra que você pagou o barbeiro (o sistema não faz a transferência).</p>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="py-date">Pago em</label><input id="py-date" type="date" className="input" value={form.paidOn} onChange={(e) => setForm({ ...form, paidOn: e.target.value })} /></div>
          <div><label className="label" htmlFor="py-m">Forma</label><select id="py-m" className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </div>
        <div><label className="label" htmlFor="py-n">Observações</label><input id="py-n" className="input" maxLength={300} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function CommissionsManager() {
  const toast = useToast();
  const { barbers } = useShop();
  const [period, setPeriod] = useState({ preset: 'month', ...presetRange('month') });
  const [barberId, setBarberId] = useState('');
  const [status, setStatus] = useState('pending');
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [selected, setSelected] = useState(new Set());
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');
  const [payouts, setPayouts] = useState([]);

  const load = useCallback(() => {
    setState('loading'); setSelected(new Set());
    Promise.all([adminFinanceApi.commissions({ from: period.from, to: period.to, ...(barberId && { barberId }), ...(status && { status }) }), adminFinanceApi.payouts()])
      .then(([d, p]) => { setData(d); setPayouts(p); setState('ready'); }).catch((err) => setState(errorMessage(err)));
  }, [period.from, period.to, barberId, status]);
  useEffect(() => { load(); }, [load]);
  const pendingShown = useMemo(() => (data?.commissions ?? []).filter((c) => c.status === 'pending'), [data]);
  const chosen = pendingShown.filter((c) => selected.has(c.id));
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-8">
      <Rules />
      <section className="space-y-3">
        <h3 className="font-semibold">Comissões</h3>
        <PeriodFilter value={period} onChange={setPeriod}>
          <div><label className="label" htmlFor="cm-b">Barbeiro</label><select id="cm-b" className="input !py-1.5" value={barberId} onChange={(e) => setBarberId(e.target.value)}><option value="">Todos</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><label className="label" htmlFor="cm-s">Situação</label><select id="cm-s" className="input !py-1.5" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todas</option>{Object.entries(C_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </PeriodFilter>
        {state === 'loading' && <LoadingBlock lines={3} />}
        {state !== 'loading' && state !== 'ready' && <ErrorBlock message={state} onRetry={load} />}
        {state === 'ready' && (
          <>
            <p className="text-sm text-zinc-400">No período: pendentes <strong>{brl(data.totals.pending)}</strong> · pagas <strong>{brl(data.totals.paid)}</strong></p>
            {pendingShown.length > 0 && (barberId
              ? <button className="btn-gold !py-2" disabled={!chosen.length} onClick={() => setPaying(true)}><Wallet className="h-4 w-4" />Pagar selecionadas ({chosen.length}) · {brl(chosen.reduce((s, c) => s + c.commission, 0))}</button>
              : <p className="text-sm text-zinc-500">Escolha um barbeiro no filtro para registrar o pagamento das comissões dele.</p>)}
            {!data.commissions.length ? <div className="panel text-zinc-400">Nenhuma comissão com esses filtros.</div> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <caption className="sr-only">Comissões do período</caption>
                  <thead><tr className="border-b border-zinc-800 text-left text-zinc-400">
                    <th className="py-2 font-normal">{barberId && pendingShown.length > 0 && <input type="checkbox" aria-label="Selecionar todas as pendentes" checked={chosen.length === pendingShown.length} onChange={(e) => setSelected(new Set(e.target.checked ? pendingShown.map((c) => c.id) : []))} />}</th>
                    <th className="py-2 font-normal">Data</th><th className="py-2 font-normal">Barbeiro</th><th className="py-2 font-normal">Serviço · cliente</th><th className="py-2 text-right font-normal">Bruto</th><th className="py-2 text-right font-normal">Comissão</th><th className="py-2 text-right font-normal">Restante</th><th className="py-2 font-normal">Situação</th><th /></tr></thead>
                  <tbody>{data.commissions.map((c) => (
                    <tr key={c.id} className={`border-b border-zinc-900 ${c.status === 'cancelled' ? 'opacity-50' : ''}`}>
                      <td className="py-2">{barberId && c.status === 'pending' && <input type="checkbox" aria-label={`Selecionar ${c.service} de ${brDate(c.date)}`} checked={selected.has(c.id)} onChange={() => toggle(c.id)} />}</td>
                      <td className="py-2">{brDate(c.date)} {c.time}</td><td className="py-2">{c.barberName}</td>
                      <td className="py-2">{c.service} · {c.client}<span className="block text-xs text-zinc-500">{c.rule}</span></td>
                      <td className="py-2 text-right tabular-nums">{brl(c.base)}</td><td className="py-2 text-right font-semibold tabular-nums">{brl(c.commission)}</td><td className="py-2 text-right tabular-nums">{brl(c.remaining)}</td>
                      <td className="py-2">{C_STATUS[c.status]}{c.paidOn ? ` em ${brDate(c.paidOn)}` : ''}{c.cancelReason ? ` (${c.cancelReason})` : ''}</td>
                      <td className="py-2">{c.status === 'pending' && <button className="text-zinc-500 hover:text-red-400" onClick={() => { setReason(''); setCancelling(c); }} aria-label={`Cancelar comissão de ${c.service}`}><X className="h-4 w-4" /></button>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
      <section>
        <h3 className="mb-2 font-semibold">Pagamentos de comissão registrados</h3>
        {!payouts.length ? <p className="text-sm text-zinc-500">Nenhum ainda.</p> : (
          <ul className="divide-y divide-zinc-800 text-sm">{payouts.map((p) => <li key={p.id} className="flex justify-between py-2"><span>{brDate(p.paidOn)} · {p.barberName} · {p.count} comissão(ões){p.method ? ` · ${METHODS[p.method] ?? p.method}` : ''}</span><strong>{brl(p.total)}</strong></li>)}</ul>
        )}
      </section>
      {paying && <PayModal barberId={barberId} barberName={barbers.find((b) => b.id === barberId)?.name ?? ''} items={chosen} onClose={() => setPaying(false)}
        onPaid={(p) => { setPaying(false); toast.success(`Pagamento de ${brl(p.total)} registrado.`); load(); }} />}
      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="Cancelar comissão?" size="max-w-md"
        footer={<><button className="btn-outline !py-2" onClick={() => setCancelling(null)}>Voltar</button>
          <button className="inline-flex items-center gap-2 rounded-md bg-red-600 px-5 py-2 font-semibold text-white hover:bg-red-500 disabled:opacity-50" disabled={reason.trim().length < 3}
            onClick={async () => { try { await adminFinanceApi.cancelCommission(cancelling.id, reason.trim()); setCancelling(null); toast.success('Comissão cancelada.'); load(); } catch (err) { toast.error(errorMessage(err)); } }}>Cancelar comissão</button></>}>
        {cancelling && <div className="space-y-3 text-sm"><p>{cancelling.service} · {cancelling.barberName} · {brl(cancelling.commission)}</p>
          <div><label className="label" htmlFor="cc-r">Motivo (ajuste)</label><input id="cc-r" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: atendimento estornado" /></div></div>}
      </Modal>
    </div>
  );
}
