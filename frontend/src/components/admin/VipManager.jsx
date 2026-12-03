import { useCallback, useEffect, useMemo, useState } from 'react';
import { Crown, Eye, HandCoins, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { adminManageApi, adminVipApi, errorMessage, receptionApi } from '../../services/api';
import { METHODS, SellerFields } from './ComandaModal';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useShop } from '../../context/ShopContext';
import { useContent } from '../../context/ContentContext';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import { formatPrice, parsePrice } from './MenuManager';
import { brDate, IncludedServices, PAY_STATUS, RENEWAL_NOTE, SUB_STATUS, SubBadge } from '../vip/vipStatus';

const PLAN_STATUS = { active: 'À venda', inactive: 'Fora do site', archived: 'Arquivado' };

function PlanModal({ plan, services, onClose, onSaved }) {
  const editing = !!plan?.id;
  const [form, setForm] = useState({
    name: plan?.name ?? '', description: plan?.description ?? '', price: plan ? formatPrice(plan.price) : '',
    benefits: (plan?.benefits ?? []).join('\n'), rules: plan?.rules ?? '', status: plan?.status ?? 'inactive',
  });
  // Serviços incluídos: { [serviceId]: '' (ilimitado) | número }
  const [included, setIncluded] = useState(() => Object.fromEntries((plan?.services ?? []).map((s) => [s.serviceId, s.quantityPerCycle == null ? '' : String(s.quantityPerCycle)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const toggle = (id) => setIncluded((x) => { const n = { ...x }; if (id in n) delete n[id]; else n[id] = '1'; return n; });

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    const price = parsePrice(form.price);
    if (!Number.isFinite(price) || price < 5) { setError('Informe a mensalidade (mínimo R$ 5,00, regra do meio de pagamento).'); return; }
    const svc = Object.entries(included).map(([serviceId, q]) => ({ serviceId, quantityPerCycle: q === '' ? null : Number(q) }));
    if (svc.some((s) => s.quantityPerCycle != null && !(Number.isInteger(s.quantityPerCycle) && s.quantityPerCycle >= 1))) { setError('Quantidade por mês: número inteiro (1 ou mais) ou vazio para ilimitado.'); return; }
    setBusy(true); setError('');
    try {
      const data = { name: form.name.trim(), description: form.description.trim(), price, rules: form.rules.trim(), status: form.status,
        benefits: form.benefits.split('\n').map((b) => b.trim()).filter(Boolean), services: svc };
      onSaved(editing ? await adminVipApi.updatePlan(plan.id, data) : await adminVipApi.createPlan(data), editing);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar plano VIP' : 'Novo plano VIP'} busy={busy} size="max-w-2xl"
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="plan-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Salvar plano'}</button>
      </>}>
      <form id="plan-form" onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="pl-name">Nome</label><input id="pl-name" className="input" required minLength={2} maxLength={80} value={form.name} onChange={set('name')} placeholder="Ex.: VIP Imperial" /></div>
          <div><label className="label" htmlFor="pl-price">Mensalidade (R$)</label><input id="pl-price" className="input" inputMode="decimal" required value={form.price} onChange={set('price')} placeholder="99,90" />
            {editing && <p className="mt-1 text-xs text-zinc-500">Novo valor vale para novas adesões; quem já assina mantém o valor contratado.</p>}</div>
        </div>
        <div><label className="label" htmlFor="pl-desc">Descrição</label><textarea id="pl-desc" className="input" rows={2} maxLength={1000} value={form.description} onChange={set('description')} /></div>
        <fieldset>
          <legend className="label">Serviços incluídos por mês</legend>
          <ul className="space-y-2">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3">
                <label className="flex w-48 items-center gap-2"><input type="checkbox" checked={s.id in included} onChange={() => toggle(s.id)} />{s.name}</label>
                {s.id in included && (
                  <label className="flex items-center gap-2 text-sm text-zinc-400">Quantidade/mês
                    <input type="number" min={1} max={100} className="input !w-24 !py-1.5" value={included[s.id]} placeholder="ilimitado" onChange={(e) => setIncluded({ ...included, [s.id]: e.target.value })} aria-label={`Quantidade por mês de ${s.name} (vazio = ilimitado)`} />
                  </label>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-zinc-500">Deixe a quantidade vazia para ilimitado.</p>
        </fieldset>
        <div><label className="label" htmlFor="pl-ben">Benefícios (um por linha, aparecem no site)</label><textarea id="pl-ben" className="input" rows={3} value={form.benefits} onChange={set('benefits')} placeholder={'Prioridade no agendamento\n10% na loja'} /></div>
        <div><label className="label" htmlFor="pl-rules">Regras de utilização</label><textarea id="pl-rules" className="input" rows={3} maxLength={2000} value={form.rules} onChange={set('rules')} placeholder="Ex.: uso pessoal e intransferível; serviços não usados não acumulam." /></div>
        <div><label className="label" htmlFor="pl-status">Situação</label>
          <select id="pl-status" className="input" value={form.status} onChange={set('status')}>{Object.entries(PLAN_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <p className="text-xs text-zinc-500">{RENEWAL_NOTE}</p>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

// Renovação paga no balcão (enquanto o pagamento online está desligado): mais um mês depois do período pago
// (ou a partir de hoje, se venceu). Lança em VIP · Mensalidade; comissão de venda só se o admin digitar o %.
function RenewInPerson({ s, onDone }) {
  const toast = useToast();
  const [barbers, setBarbers] = useState([]);
  const [form, setForm] = useState({ price: formatPrice(s.price), method: '', sellerBarberId: '', commissionPct: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { adminManageApi.comandaCatalog().then((c) => setBarbers(c.barbers)).catch(() => {}); }, []);
  const submit = async (e) => {
    e.preventDefault();
    const price = parsePrice(form.price);
    const pct = form.sellerBarberId && form.commissionPct !== '' ? Number(String(form.commissionPct).replace(',', '.')) : 0;
    if (!Number.isFinite(price) || price < 0) { setError('Valor inválido.'); return; }
    if (!form.method) { setError('Escolha a forma de pagamento.'); return; }
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { setError('Comissão inválida (0 a 100%).'); return; }
    setBusy(true); setError('');
    try {
      await adminManageApi.createSale({ userId: s.customer.id, method: form.method, items: [{ kind: 'vip', planId: s.planId, unitPrice: price, sellerBarberId: form.sellerBarberId || null, commissionPct: pct }] });
      toast.success(`Plano renovado: ${brl(price)} em ${METHODS[form.method]}.`);
      onDone();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-amber-900/40 p-4">
      <p className="font-semibold">Renovar no balcão</p>
      <p className="text-xs text-zinc-500">Soma um mês {s.paidUntil && s.paidUntil >= new Date().toISOString().slice(0, 10) ? `depois de ${brDate(s.paidUntil)}` : 'a partir de hoje'}. Dá para pagar o mês atual e o próximo.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className="label">Valor recebido</span><input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
        <label><span className="label">Forma de pagamento</span>
          <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="">Escolha</option>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <SellerFields form={form} setForm={setForm} barbers={barbers} />
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <button className="btn-gold !py-2 text-sm" disabled={busy}>{busy ? <><Spinner />Renovando...</> : 'Confirmar renovação'}</button>
    </form>
  );
}

// Venda do plano no balcão para um cliente já cadastrado (sem precisar de atendimento): ativa um mês na hora.
function SellVipModal({ plans, onClose, onSold }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [client, setClient] = useState(null);
  const [barbers, setBarbers] = useState([]);
  const [form, setForm] = useState({ planId: '', price: '', method: '', sellerBarberId: '', commissionPct: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const forSale = plans.filter((p) => p.status !== 'archived');
  useEffect(() => { adminManageApi.comandaCatalog().then((c) => setBarbers(c.barbers)).catch(() => {}); }, []);
  useEffect(() => {
    if (client || q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => receptionApi.search(q.trim()).then(setResults).catch((err) => setError(errorMessage(err))), 300);
    return () => clearTimeout(t);
  }, [q, client]);
  const submit = async (e) => {
    e.preventDefault();
    const price = parsePrice(form.price);
    const pct = form.sellerBarberId && form.commissionPct !== '' ? Number(String(form.commissionPct).replace(',', '.')) : 0;
    if (!client) { setError('Escolha o cliente.'); return; }
    if (!form.planId) { setError('Escolha o plano.'); return; }
    if (!Number.isFinite(price) || price < 0) { setError('Valor inválido.'); return; }
    if (!form.method) { setError('Escolha a forma de pagamento.'); return; }
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { setError('Comissão inválida (0 a 100%).'); return; }
    setBusy(true); setError('');
    try {
      await adminManageApi.createSale({ userId: client.id, method: form.method, items: [{ kind: 'vip', planId: form.planId, unitPrice: price, sellerBarberId: form.sellerBarberId || null, commissionPct: pct }] });
      toast.success(`Plano ativado para ${client.name}.`);
      onSold();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} busy={busy} title="Vender plano no balcão" size="max-w-xl"
      footer={<><button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="sell-vip" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Ativando...</> : 'Receber e ativar'}</button></>}>
      <form id="sell-vip" onSubmit={submit} className="space-y-4 text-sm">
        {!client ? (
          <div>
            <label className="label" htmlFor="sv-q">Cliente (nome, e-mail ou WhatsApp)</label>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input id="sv-q" className="input !pl-9" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Digite pelo menos 2 letras" /></div>
            {results && (results.length ? (
              <ul className="mt-2 divide-y divide-zinc-800 rounded-lg border border-zinc-800">
                {results.map((c) => <li key={c.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-zinc-900" onClick={() => setClient(c)}>
                  <span className="font-semibold">{c.name}</span> <span className="text-zinc-500">· {c.phone || c.email}</span></button></li>)}
              </ul>
            ) : <p className="mt-2 text-zinc-500">Nenhum cliente encontrado. Cadastre na Recepção primeiro.</p>)}
          </div>
        ) : (
          <p className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 px-3 py-2"><span><strong>{client.name}</strong> <span className="text-zinc-500">· {client.phone || client.email}</span></span>
            <button type="button" className="text-gold underline" onClick={() => { setClient(null); setQ(''); }}>trocar</button></p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">Plano</span>
            <select className="input" value={form.planId} onChange={(e) => { const p = forSale.find((x) => x.id === e.target.value); setForm({ ...form, planId: e.target.value, price: p ? formatPrice(p.price) : '' }); }}>
              <option value="">Escolha</option>{forSale.map((p) => <option key={p.id} value={p.id}>{p.name} · {brl(p.price)}/mês</option>)}</select></label>
          <label><span className="label">Valor recebido</span><input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
          <label className="sm:col-span-2"><span className="label">Forma de pagamento</span>
            <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="">Escolha</option>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <SellerFields form={form} setForm={setForm} barbers={barbers} />
        <p className="text-xs text-zinc-500">O plano ativa na hora por um mês. A cada corte do plano, o caixa já mostra o valor descontado e o uso conta sozinho; o cliente acompanha em “Meu VIP”. Se ele já tiver este plano, use “Renovar no balcão” nos detalhes da assinatura.</p>
        {error && <p role="alert" className="text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

function SubscriptionModal({ id, onClose, onChanged }) {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const reload = useCallback(() => adminVipApi.subscription(id).then(setS).catch((err) => toast.error(errorMessage(err))), [id, toast]);
  useEffect(() => { reload(); }, [reload]);
  const refresh = async () => {
    setBusy(true);
    try { const u = await adminVipApi.refresh(id); setS((x) => ({ ...x, ...u })); onChanged(); toast.success('Mensalidades atualizadas com o Asaas.'); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Assinatura VIP" size="max-w-2xl">
      {!s ? <LoadingBlock lines={2} /> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-lg font-semibold">{s.customer.name} · {s.planName}</p><SubBadge status={s.status} /></div>
          <p className="text-zinc-400">{s.customer.email}{s.customer.phone ? ` · ${s.customer.phone.replace(/^55/, '')}` : ''} · {brl(s.price)}/mês · desde {new Date(s.createdAt).toLocaleDateString('pt-BR')}</p>
          <p>Pago até: <strong>{brDate(s.paidUntil)}</strong> · Próximo vencimento: {brDate(s.nextDueDate)}{s.cancelReason ? ` · ${s.cancelReason}` : ''}</p>
          {s.usage && <p>Uso no mês: {s.usage.services.map((u) => `${u.name} ${u.used}${u.included == null ? '' : `/${u.included}`}`).join(' · ')}</p>}
          <div><p className="label">Mensalidades</p>
            <ul className="divide-y divide-zinc-800">{s.payments.map((p) => <li key={p.id} className="flex justify-between py-1.5"><span>Vence {brDate(p.dueDate)}</span><span>{brl(p.amount)} · {PAY_STATUS[p.status] ?? p.status}{p.confirmedAt ? ` em ${new Date(p.confirmedAt).toLocaleDateString('pt-BR')}` : ''}{p.inPerson ? ` no balcão (${METHODS[p.method] ?? p.method})` : ''}</span></li>)}</ul></div>
          <div><p className="label">Serviços usados pelo plano</p>
            {s.usageHistory.length ? <ul className="divide-y divide-zinc-800">{s.usageHistory.map((u) => <li key={u.id} className="flex justify-between py-1.5"><span>{brDate(u.date)} {u.time} · {u.service}</span><span>{brl(u.covered)}</span></li>)}</ul> : <p className="text-zinc-500">Nenhum ainda.</p>}</div>
          <div className="flex flex-wrap gap-2">
            {s.inPerson && s.status !== 'cancelled' && !renewing && <button className="btn-gold !py-2 text-sm" onClick={() => setRenewing(true)}><HandCoins className="h-4 w-4" />Renovar no balcão</button>}
            {!s.inPerson && <button className="btn-outline !py-2 text-sm" onClick={refresh} disabled={busy}>{busy ? <Spinner /> : <RefreshCw className="h-4 w-4" />}Verificar pagamentos</button>}
            {s.status !== 'cancelled' && <button className="btn-outline !py-2 text-sm" onClick={() => setCancelling(true)}><X className="h-4 w-4" />Cancelar assinatura</button>}
          </div>
          {renewing && <RenewInPerson s={s} onDone={() => { setRenewing(false); reload(); onChanged(); }} />}
          <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger title="Cancelar assinatura?" confirmLabel="Cancelar assinatura" cancelLabel="Voltar"
            message={s.inPerson ? 'A assinatura é encerrada. O período já pago continua valendo.' : 'A assinatura é encerrada no Asaas (mensalidades em aberto são canceladas). O período já pago continua valendo.'}
            onConfirm={async () => { const u = await adminVipApi.cancel(id); setS((x) => ({ ...x, ...u })); onChanged(); toast.success('Assinatura cancelada.'); }} />
        </div>
      )}
    </Modal>
  );
}

export default function VipManager() {
  const toast = useToast();
  const { services } = useShop();
  const { vip: publicVip } = useContent();
  const [plans, setPlans] = useState([]);
  const [subs, setSubs] = useState([]);
  const [state, setState] = useState('loading');
  const [filter, setFilter] = useState('active');
  const [planModal, setPlanModal] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [selling, setSelling] = useState(false);

  const load = useCallback(async () => {
    try { const [p, s] = await Promise.all([adminVipApi.plans(), adminVipApi.subscriptions()]); setPlans(p); setSubs(s); setState('ready'); }
    catch { setState('error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const refresh = async () => { await load(); publicVip.reload(); };
  const shown = useMemo(() => subs.filter((s) => s.status === filter), [subs, filter]);

  if (state === 'loading') return <LoadingBlock label="Carregando plano VIP..." lines={3} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar o plano VIP." onRetry={load} />;

  return (
    <div className="space-y-10">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="flex items-center gap-2 text-xl font-semibold"><Crown className="h-5 w-5 text-gold" />Planos</h2><p className="mt-1 text-sm text-zinc-400">{RENEWAL_NOTE}</p></div>
          <button className="btn-gold !py-2" onClick={() => setPlanModal({})}><Plus className="h-4 w-4" />Novo plano</button>
        </div>
        {!plans.length && <div className="panel mt-4 text-zinc-400">Nenhum plano criado.</div>}
        <ul className="mt-4 grid gap-4 md:grid-cols-2">
          {plans.map((p) => (
            <li key={p.id} className="panel space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-lg font-semibold">{p.name}</p><span className="text-xs text-zinc-400">{PLAN_STATUS[p.status]}</span></div>
              <p className="font-serif text-2xl text-gold">{brl(p.price)}<span className="text-sm text-zinc-400">/mês</span></p>
              <IncludedServices services={p.services} />
              <p className="text-xs text-zinc-500">Assinantes: {Object.entries(p.subscribers).map(([k, v]) => `${SUB_STATUS[k]?.[0] ?? k} ${v}`).join(' · ') || 'nenhum'}</p>
              <div className="flex gap-2">
                <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setPlanModal(p)}><Pencil className="h-4 w-4" />Editar</button>
                <button className="btn-outline !px-2 !py-1.5 text-sm" onClick={() => setRemoving(p)} aria-label={`Excluir ${p.name}`}><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Assinantes</h2>
          <button className="btn-gold !py-2" onClick={() => setSelling(true)} disabled={!plans.some((p) => p.status !== 'archived')}><HandCoins className="h-4 w-4" />Vender plano no balcão</button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Filtrar assinaturas">
          {Object.entries(SUB_STATUS).map(([k, [label]]) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
              className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>{label} ({subs.filter((s) => s.status === k).length})</button>
          ))}
        </div>
        {!shown.length && <div className="panel mt-4 text-zinc-400">Nenhuma assinatura nesta situação.</div>}
        <ul className="mt-4 space-y-2">
          {shown.map((s) => (
            <li key={s.id} className="panel flex flex-wrap items-center justify-between gap-3 !py-3">
              <div>
                <p className="font-semibold">{s.customer.name} <span className="ml-2"><SubBadge status={s.status} /></span></p>
                <p className="text-sm text-zinc-400">{s.planName} · {brl(s.price)}/mês · pago até {brDate(s.paidUntil)} · {s.inPerson ? 'paga no balcão' : `próximo vencimento ${brDate(s.nextDueDate)}`}</p>
              </div>
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setViewing(s.id)}><Eye className="h-4 w-4" />Detalhes</button>
            </li>
          ))}
        </ul>
      </section>

      {planModal && <PlanModal plan={planModal.id ? planModal : null} services={services} onClose={() => setPlanModal(null)}
        onSaved={(_, editing) => { setPlanModal(null); toast.success(editing ? 'Plano atualizado.' : 'Plano criado.'); refresh(); }} />}
      {selling && <SellVipModal plans={plans} onClose={() => setSelling(false)} onSold={() => { setSelling(false); setFilter('active'); load(); }} />}
      {viewing && <SubscriptionModal id={viewing} onClose={() => setViewing(null)} onChanged={load} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="Excluir plano?" confirmLabel="Excluir"
        message={removing ? `"${removing.name}" será apagado. Se já teve assinantes, arquive em vez de excluir.` : ''}
        onConfirm={async () => { await adminVipApi.removePlan(removing.id); toast.success('Plano excluído.'); await refresh(); }} />
    </div>
  );
}
