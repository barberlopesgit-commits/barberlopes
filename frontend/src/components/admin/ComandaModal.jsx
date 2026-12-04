import { useEffect, useMemo, useState } from 'react';
import { Crown, Package, Plus, Scissors, Search, ShoppingBag, Trash2 } from 'lucide-react';
import { adminManageApi, errorMessage, receptionApi } from '../../services/api';
import { brl } from '../../services/calendar';
import Modal from '../ui/Modal';
import { VipNote } from './VipBadges';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';

export const METHODS = { CASH: 'Dinheiro', PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito', DEBIT_CARD: 'Cartão de débito', OTHER: 'Outra' };
const num = (v) => Number(String(v ?? '').replace(',', '.'));
const pctLabel = (p) => (p ? ` · comissão ${String(p).replace('.', ',')}%` : '');

// Quem vendeu e a comissão de venda (o admin digita o %; vazio = sem comissão).
export function SellerFields({ form, setForm, barbers }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label><span className="label">Quem vendeu (opcional)</span>
        <select className="input" value={form.sellerBarberId} onChange={(e) => setForm({ ...form, sellerBarberId: e.target.value, ...(!e.target.value && { commissionPct: '' }) })}>
          <option value="">Ninguém / a casa</option>
          {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </label>
      <label><span className="label">Comissão da venda (%)</span>
        <input className="input" inputMode="decimal" placeholder="Ex.: 5, 10, 15" disabled={!form.sellerBarberId} value={form.commissionPct} onChange={(e) => setForm({ ...form, commissionPct: e.target.value })} />
      </label>
    </div>
  );
}

const EMPTY_PRODUCT = { productId: '', variantId: '', qty: '1', price: '', sellerBarberId: '', commissionPct: '' };
const EMPTY_CUSTOM = { description: '', qty: '1', price: '', sellerBarberId: '', commissionPct: '' };
const EMPTY_VIP = { planId: '', price: '', sellerBarberId: '', commissionPct: '' };
const KIND_LABEL = { product: 'Produto da loja', custom: 'Item avulso', vip: 'Plano VIP · ativa na hora, pago no balcão', event: 'Inscrição em evento · confirmada na hora' };
const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes() - (d.getMinutes() % 5)).padStart(2, '0')}`; };
const NEW_SALE = { services: [], price: 0, toCharge: 0, clientName: '' };

// Cliente da venda: busca no cadastro (o mesmo da Recepção).
export function ClientPicker({ client, setClient, customerName, setCustomerName, required, hint }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (client || q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => receptionApi.search(q.trim()).then(setResults).catch((err) => setError(errorMessage(err))), 300);
    return () => clearTimeout(t);
  }, [q, client]);
  if (client) {
    return (
      <p className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm"><span>Cliente: <strong>{client.name}</strong> <span className="text-zinc-500">· {client.phone || client.email}</span></span>
        <button type="button" className="text-gold underline" onClick={() => { setClient(null); setQ(''); }}>trocar</button></p>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <label className="label" htmlFor="ns-q">Cliente cadastrado {hint ?? (required ? <span className='text-amber-300'>(obrigatório para lançar corte já feito)</span> : '(obrigatório para corte já feito; opcional para produto e item avulso)')}</label>
      <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input id="ns-q" className="input !pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, e-mail ou WhatsApp (2 letras ou mais)" /></div>
      {results && (results.length ? (
        <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
          {results.map((c) => <li key={c.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-zinc-900" onClick={() => setClient(c)}>
            <span className="font-semibold">{c.name}</span> <span className="text-zinc-500">· {c.phone || c.email}</span></button></li>)}
        </ul>
      ) : <p className="text-zinc-500">Nenhum cliente encontrado. Cadastre na Recepção primeiro.</p>)}
      {error && <p className="text-red-400">{error}</p>}
      {!required && <label className="block"><span className="label">Ou só o nome (venda sem cadastro)</span><input className="input" maxLength={80} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Ex.: João (opcional)" /></label>}
    </div>
  );
}

// Comanda do atendimento (só o administrador): serviços a mais e itens vendidos (produto da loja ou avulso),
// tudo pago junto. Nada é gravado até "Fechar comanda": aí entra tudo de uma vez, ou nada.
// Sem atendimento (appointment vazio) vira "Nova venda": itens soltos e, com serviço, o corte no balcão
// (cliente que chegou sem agendar, por qualquer barbeiro, inclusive quem não aparece no agendamento online).
// Atendimento já concluído (status completed) abre em modo edição: vem preenchida com o que foi lançado e, ao salvar,
// o sistema refaz tudo (estoque, caixa, comissões, VIP). Os serviços agendados ficam; extras, itens e forma mudam.
export default function ComandaModal({ appointment, onClose, onDone }) {
  const isNew = !appointment;
  const isEdit = appointment?.status === 'completed';
  const base = appointment ?? NEW_SALE;
  const a = isEdit ? { ...base, services: base.services.filter((s) => !s.extra) } : base;
  const [blocked, setBlocked] = useState(null); // edição não permitida (comissão paga, VIP/evento na venda)
  const [loaded, setLoaded] = useState(!isEdit);
  const [client, setClient] = useState(null);
  const [customerName, setCustomerName] = useState('');
  const [walk, setWalk] = useState({ barberId: '', time: nowHHMM() });
  const [walkVip, setWalkVip] = useState(null); // prévia do VIP do cliente no corte no balcão
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState('');
  const [extras, setExtras] = useState([]); // ids de serviços
  const [items, setItems] = useState([]); // { kind, ..., label, total }
  const [adding, setAdding] = useState(null); // 'service' | 'product' | 'custom'
  const [form, setForm] = useState({});
  const [formError, setFormError] = useState('');
  const [method, setMethod] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const load = () => {
    setError('');
    Promise.all([adminManageApi.comandaCatalog(), isEdit ? adminManageApi.comandaOf(a.id) : null]).then(([cat, cur]) => {
      if (cur) {
        const label = (i) => {
          const p = cat.products.find((x) => x.variants.some((v) => v.id === i.variantId));
          const v = p?.variants.find((x) => x.id === i.variantId);
          return p ? `${p.name} · ${v.size} · ${v.color}` : i.description;
        };
        setBlocked(cur.blocked);
        setExtras(cur.extraServiceIds);
        setItems(cur.items.map((i) => ({ ...i, label: i.kind === 'product' ? label(i) : i.description, total: i.unitPrice * i.qty })));
        setMethod(cur.method ?? (cur.items.length ? '' : 'LATER'));
        setLoaded(true);
      }
      setCatalog(cat);
    }).catch((err) => setError(errorMessage(err)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const walkKey = isNew && client && extras.length ? `${client.id}|${extras.join(',')}` : '';
  useEffect(() => {
    setWalkVip(null);
    if (!walkKey) return;
    adminManageApi.walkInPreview({ userId: client.id, serviceIds: extras }).then(setWalkVip).catch(() => {});
  }, [walkKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const inComanda = useMemo(() => new Set([...a.services.map((s) => s.id), ...extras]), [a.services, extras]);
  const extraServices = extras.map((id) => catalog?.services.find((s) => s.id === id)).filter(Boolean);
  // Plano VIP vendido agora: os serviços do atendimento que estão no plano já entram nele (estimativa;
  // o valor exato sai no fechamento, respeitando a quantidade do mês).
  const vipItem = items.find((i) => i.kind === 'vip');
  const vipPlan = vipItem && catalog?.plans.find((p) => p.id === vipItem.planId);
  const allServices = [...a.services.map((s) => ({ id: s.id, price: s.price })), ...extraServices];
  const vipCovers = vipPlan && a.toCharge === a.price ? allServices.filter((s) => vipPlan.serviceIds.includes(s.id)).reduce((t, s) => t + s.price, 0) : 0;
  // Edição: o que o plano cobriu no fechamento, nos serviços que continuam na comanda (estimativa; o valor exato sai ao salvar).
  const coveredOf = (s) => ({ covered: s.price, partial: a.vip?.partial?.[s.id]?.covered ?? 0 }[a.vip?.services?.[s.id]] ?? 0);
  const editCovered = isEdit ? allServices.reduce((t, s) => t + coveredOf(s), 0) : 0;
  const basePrice = isEdit ? a.services.reduce((t, s) => t + s.price, 0) : (a.toCharge ?? a.price);
  const servicesTotal = basePrice + extraServices.reduce((t, s) => t + s.price, 0) - vipCovers - (walkVip?.covered ?? 0) - editCovered;
  const itemsTotal = items.reduce((t, i) => t + i.total, 0);
  const total = servicesTotal + itemsTotal;
  const product = catalog?.products.find((p) => p.id === form.productId);
  const sellerName = (id) => catalog?.barbers.find((b) => b.id === id)?.name;

  const clientName = isNew ? client?.name ?? 'o cliente' : a.clientName;
  const walkBarber = catalog?.barbers.find((b) => b.id === walk.barberId);
  const needsClient = isNew && extras.length > 0;
  const open = (kind) => { setFormError(''); setAdding(kind); setForm({ product: EMPTY_PRODUCT, custom: EMPTY_CUSTOM, vip: EMPTY_VIP }[kind] ?? { serviceId: '' }); };
  const seller = () => {
    const pct = form.sellerBarberId && form.commissionPct !== '' ? num(form.commissionPct) : 0;
    if (Number.isNaN(pct) || pct < 0 || pct > 100) throw new Error('Comissão inválida (0 a 100%).');
    return { sellerBarberId: form.sellerBarberId || null, commissionPct: pct };
  };
  const addItem = (e) => {
    e.preventDefault();
    setFormError('');
    try {
      if (adding === 'service') {
        if (!form.serviceId) throw new Error('Escolha o serviço.');
        setExtras([...extras, form.serviceId]);
      } else if (adding === 'vip') {
        const plan = catalog.plans.find((p) => p.id === form.planId);
        const price = num(form.price);
        if (!plan) throw new Error('Escolha o plano.');
        if (Number.isNaN(price) || price < 0) throw new Error('Preço inválido.');
        setItems([...items, { kind: 'vip', planId: plan.id, qty: 1, unitPrice: price, ...seller(), label: `${plan.name} (1 mês)`, total: price }]);
      } else {
        const qty = Math.floor(num(form.qty));
        const price = num(form.price);
        if (!(qty >= 1 && qty <= 50)) throw new Error('Quantidade inválida.');
        if (Number.isNaN(price) || price < 0) throw new Error('Preço inválido.');
        const s = seller();
        if (adding === 'product') {
          const v = product?.variants.find((x) => x.id === form.variantId);
          if (!v) throw new Error('Escolha o produto e o tamanho/cor.');
          const already = items.filter((i) => i.variantId === v.id).reduce((t, i) => t + i.qty, 0);
          if (qty + already > v.stock) throw new Error(`Estoque de ${product.name} ${v.size} ${v.color}: ${v.stock}.`);
          setItems([...items, { kind: 'product', variantId: v.id, qty, unitPrice: price, ...s, label: `${product.name} · ${v.size} · ${v.color}`, total: price * qty }]);
        } else {
          if (form.description.trim().length < 2) throw new Error('Descreva o item (ex.: Doce, Água, Tênis).');
          setItems([...items, { kind: 'custom', description: form.description.trim(), qty, unitPrice: price, ...s, label: form.description.trim(), total: price * qty }]);
        }
      }
      setAdding(null);
    } catch (err) { setFormError(err.message); }
  };

  const submit = async () => {
    setSubmitError('');
    if (items.length && (!method || method === 'LATER')) { setSubmitError('Escolha a forma de pagamento.'); return; }
    if (isNew && !extras.length && !items.length) { setSubmitError('Adicione um serviço ou um item.'); return; }
    if (needsClient && !client) { setSubmitError('Escolha o cliente cadastrado (corte, plano VIP e evento ficam no nome dele).'); return; }
    if (isNew && extras.length && (!walk.barberId || !walk.time)) { setSubmitError('Escolha o barbeiro e o horário do corte.'); return; }
    setBusy(true);
    try {
      const paid = method && method !== 'LATER' ? { method } : {};
      const list = items.map((i) => ({ kind: i.kind, variantId: i.variantId, planId: i.planId, description: i.description, qty: i.qty, unitPrice: i.unitPrice, sellerBarberId: i.sellerBarberId, commissionPct: i.commissionPct }));
      if (isEdit) {
        const r = await adminManageApi.editComanda(a.id, { extraServiceIds: extras, items: list, method: method || 'LATER' });
        const charge = r.toCharge + itemsTotal;
        const how = charge === 0 ? 'nada a cobrar' : paid.method ? `${brl(charge)} em ${METHODS[method]}` : `${brl(charge)} a receber`;
        onDone(`Comanda corrigida: ${how}. Caixa, comissões e estoque já atualizados.`);
      } else if (!isNew) {
        await adminManageApi.closeComanda(a.id, { extraServiceIds: extras, items: list, ...paid });
        onDone(paid.method ? `Comanda fechada: ${brl(total)} em ${METHODS[method]}.` : 'Comanda fechada. Os serviços ficaram a receber.');
      } else if (extras.length) {
        const r = await adminManageApi.walkIn({ userId: client.id, barberId: walk.barberId, time: walk.time, serviceIds: extras, items: list, ...paid });
        const charge = r.toCharge + itemsTotal;
        onDone(`Corte lançado para ${walkBarber?.name}${r.vipCovered ? ` (VIP cobriu ${brl(r.vipCovered)})` : ''}: ${charge === 0 ? 'nada a cobrar' : paid.method ? `${brl(charge)} em ${METHODS[method]}` : 'serviços a receber'}.`);
      } else {
        const r = await adminManageApi.createSale({ userId: client?.id ?? null, customerName: client ? null : customerName.trim() || null, method, items: list });
        onDone(`Venda nº ${r.number} registrada: ${brl(r.total)} em ${METHODS[method]}.`);
      }
    } catch (err) { setSubmitError(errorMessage(err)); } finally { setBusy(false); }
  };

  const Row = ({ label, sub, value, onRemove, extra }) => (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0"><p className={extra ? 'text-gold' : ''}>{extra && '+ '}{label}</p>{sub && <p className="text-xs text-zinc-500">{sub}</p>}</div>
      <div className="flex items-center gap-2"><span className="whitespace-nowrap">{brl(value)}</span>
        {onRemove && <button type="button" onClick={onRemove} className="rounded p-1 text-zinc-500 hover:text-red-300" aria-label={`Remover ${label}`}><Trash2 className="h-4 w-4" /></button>}</div>
    </li>
  );

  return (
    <Modal open onClose={onClose} busy={busy} size="max-w-2xl" title={isNew ? 'Nova venda (sem agendamento)' : `${isEdit ? 'Editar comanda' : 'Comanda'} · ${a.clientName}`}
      footer={catalog && loaded && !blocked && <>
        <select aria-label="Forma de pagamento" className="input !w-auto !py-2" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="">Forma de pagamento</option>
          {Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          {!items.length && <option value="LATER">Pagar depois (serviços a receber)</option>}
        </select>
        <button type="button" className="btn-gold !py-2" disabled={busy || (!method && !(items.length === 0 && servicesTotal === 0 && (!isNew || extras.length > 0)))} onClick={submit}>{busy ? <><Spinner />Salvando...</> : `${isNew ? 'Receber' : isEdit ? 'Salvar correção' : 'Fechar comanda'} · ${brl(total)}`}</button>
      </>}>
      {error ? <ErrorBlock message={error} onRetry={load} /> : !catalog || !loaded ? <LoadingBlock lines={4} /> : blocked ? <p role="alert" className="rounded-lg border border-amber-900/50 bg-amber-950/30 p-4 text-sm text-amber-200">{blocked}</p> : (
        <div className="space-y-4">
          {isNew ? (
            <>
              <p className="text-sm text-zinc-400">Venda no balcão sem agendamento: produto da loja e item avulso. “Lançar corte já feito” só para registrar um corte que <strong>já aconteceu</strong> sem ter sido marcado; cliente que chegou agora vai pela <strong>Recepção</strong>.</p>
              <ClientPicker client={client} setClient={setClient} customerName={customerName} setCustomerName={setCustomerName} required={needsClient} />
              {extras.length > 0 && (
                <div className="grid gap-3 rounded-lg border border-amber-900/40 p-3 text-sm sm:grid-cols-2">
                  <label><span className="label">Barbeiro que atendeu</span>
                    <select className="input" value={walk.barberId} onChange={(e) => setWalk({ ...walk, barberId: e.target.value })}>
                      <option value="">Escolha</option>
                      {catalog.barbers.map((b) => <option key={b.id} value={b.id}>{b.name}{b.online === false ? ' (fora do agendamento online)' : ''}</option>)}
                    </select></label>
                  <label><span className="label">Começou às (hoje)</span><input className="input" type="time" value={walk.time} onChange={(e) => setWalk({ ...walk, time: e.target.value })} /></label>
                  <p className="rounded-md bg-amber-950/40 px-3 py-2 text-xs text-amber-200 sm:col-span-2">Só para corte que <strong>já foi feito</strong> e não estava na agenda. Não manda aviso, não aplica cupom nem desconto de retorno. Para quem chegou agora, use a <strong>Recepção</strong> (encaixe, cupom, aviso para o cliente e o barbeiro) e cobre pela Comanda.</p>
                  {walkVip?.vip && <div className="sm:col-span-2"><VipNote vip={walkVip.vip} /></div>}
                  <p className="text-xs text-zinc-500 sm:col-span-2">Entra como atendimento concluído na agenda do barbeiro, com a comissão dele pela regra. Se o cliente for VIP, o plano cobre o que estiver nele.</p>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-sm text-zinc-400">{a.time} · Barbeiro: <strong className="text-zinc-200">{a.barberName}</strong>. {isEdit ? 'Corrija o que foi lançado (serviços a mais, itens e forma de pagamento) e salve: estoque, caixa e comissões são refeitos na hora. Os serviços agendados continuam.' : 'Adicione o que o cliente levou e feche: tudo é pago junto.'}</p>
              <VipNote vip={a.vip} />
            </>
          )}

          {(a.services.length > 0 || extras.length > 0 || items.length > 0) && <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 px-4">
            {a.services.map((s) => {
              const st = a.vip?.services?.[s.id];
              return <Row key={s.id} label={s.name} value={s.price} sub={st === 'covered' ? 'Coberto pelo VIP' : st === 'partial' ? `VIP cobre ${a.vip.partial?.[s.id]?.parts.join(' + ')}: cobra só o resto` : st === 'limit' ? 'No plano, mas o limite do mês já foi usado: cobra normal' : null} />;
            })}
            {a.toCharge != null && a.toCharge < a.price && <Row label={`Coberto pelo ${a.vip?.planName ?? 'plano VIP'}`} value={a.toCharge - a.price} />}
            {editCovered > 0 && <Row label={`Coberto pelo ${a.vip?.planName ?? 'plano VIP'} (estimativa)`} value={-editCovered} />}
            {vipCovers > 0 && <Row label={`Coberto pelo ${vipPlan.name} (vendido agora)`} value={-vipCovers} />}
            {extraServices.map((s) => <Row key={s.id} extra label={s.name} sub={isNew ? `Corte no balcão · comissão de ${walkBarber?.name ?? 'quem atendeu'} pela regra${{ covered: ' · Coberto pelo VIP', partial: ` · VIP cobre ${walkVip?.vip?.partial?.[s.id]?.parts.join(' + ')}`, limit: ' · VIP: limite do mês usado' }[walkVip?.vip?.services?.[s.id]] ?? ''}` : `Serviço a mais · comissão de ${a.barberName} pela regra`} value={s.price} onRemove={() => setExtras(extras.filter((x) => x !== s.id))} />)}
            {walkVip?.covered > 0 && <Row label={`Coberto pelo ${walkVip.vip?.planName ?? 'plano VIP'}`} value={-walkVip.covered} />}
            {items.map((i, idx) => <Row key={idx} extra label={`${i.label}${i.qty > 1 ? ` (${i.qty}x)` : ''}`} sub={`${KIND_LABEL[i.kind]}${i.sellerBarberId ? ` · vendido por ${sellerName(i.sellerBarberId)}${pctLabel(i.commissionPct)}` : ''}`} value={i.total} onRemove={() => setItems(items.filter((_, j) => j !== idx))} />)}
          </ul>}
          {!isNew && extraServices.length > 0 && <p className="text-xs text-zinc-500">Se o cliente for VIP e o serviço a mais estiver no plano, o plano cobre e o caixa recebe menos.</p>}

          {!adding && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={`btn-outline !px-3 !py-1.5 text-sm ${isNew ? 'order-last' : ''}`} onClick={() => open('service')}><Scissors className="h-4 w-4" />{isNew ? 'Lançar corte já feito' : 'Serviço'}</button>
              <button type="button" className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => open('product')} disabled={!catalog.products.length} title={catalog.products.length ? '' : 'Nenhum produto cadastrado na loja'}><Package className="h-4 w-4" />Produto da loja</button>
              <button type="button" className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => open('custom')}><ShoppingBag className="h-4 w-4" />Item avulso</button>
              {!isNew && !isEdit && <button type="button" className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => open('vip')} disabled={!catalog.plans.length || !!vipItem} title={vipItem ? 'Um plano por comanda' : catalog.plans.length ? '' : 'Nenhum plano VIP cadastrado'}><Crown className="h-4 w-4" />Plano VIP</button>}
            </div>
          )}

          {adding && (
            <form onSubmit={addItem} className="space-y-3 rounded-lg border border-amber-900/40 p-4">
              <p className="font-semibold">{{ service: isNew ? 'Lançar corte já feito' : 'Serviço a mais', product: 'Produto da loja', custom: 'Item avulso (doce, bebida, tênis...)', vip: 'Plano VIP (pago no balcão)' }[adding]}</p>
              {adding === 'vip' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label><span className="label">Plano</span>
                      <select className="input" value={form.planId} autoFocus onChange={(e) => { const p = catalog.plans.find((x) => x.id === e.target.value); setForm({ ...form, planId: e.target.value, price: p ? String(p.price).replace('.', ',') : '' }); }}>
                        <option value="">Escolha</option>
                        {catalog.plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {brl(p.price)}/mês</option>)}
                      </select>
                    </label>
                    <label><span className="label">Valor recebido</span><input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
                  </div>
                  <SellerFields form={form} setForm={setForm} barbers={catalog.barbers} />
                  <p className="text-xs text-zinc-500">Ativa um mês para {clientName} a partir de hoje (se já for VIP do mesmo plano, soma um mês ao período pago). Cada corte do plano desconta sozinho, e o cliente acompanha em “Meu VIP”.</p>
                </>
              )}
              {adding === 'service' && (
                <select className="input" aria-label="Serviço" value={form.serviceId} onChange={(e) => setForm({ serviceId: e.target.value })} autoFocus>
                  <option value="">Escolha o serviço</option>
                  {catalog.services.filter((s) => !inComanda.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name} · {brl(s.price)}</option>)}
                </select>
              )}
              {adding === 'product' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label><span className="label">Produto</span>
                    <select className="input" value={form.productId} autoFocus onChange={(e) => { const p = catalog.products.find((x) => x.id === e.target.value); setForm({ ...form, productId: e.target.value, variantId: '', price: p ? String(p.price).replace('.', ',') : '' }); }}>
                      <option value="">Escolha</option>
                      {catalog.products.map((p) => <option key={p.id} value={p.id}>{p.name} · {brl(p.price)}</option>)}
                    </select>
                  </label>
                  <label><span className="label">Tamanho e cor</span>
                    <select className="input" value={form.variantId} disabled={!product} onChange={(e) => setForm({ ...form, variantId: e.target.value })}>
                      <option value="">Escolha</option>
                      {product?.variants.map((v) => <option key={v.id} value={v.id} disabled={v.stock < 1}>{v.size} · {v.color} ({v.stock < 1 ? 'sem estoque' : `${v.stock} em estoque`})</option>)}
                    </select>
                  </label>
                </div>
              )}
              {adding === 'custom' && (
                <label className="block"><span className="label">Descrição</span><input className="input" maxLength={80} placeholder="Ex.: Doce de leite, Água, Tênis" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} autoFocus /></label>
              )}
              {['product', 'custom'].includes(adding) && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label><span className="label">Preço (unidade)</span><input className="input" inputMode="decimal" placeholder="0,00" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
                    <label><span className="label">Quantidade</span><input className="input" type="number" min={1} max={50} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></label>
                  </div>
                  <SellerFields form={form} setForm={setForm} barbers={catalog.barbers} />
                </>
              )}
              {formError && <p role="alert" className="text-sm text-red-400">{formError}</p>}
              <div className="flex gap-2">
                <button className="btn-gold !px-3 !py-1.5 text-sm"><Plus className="h-4 w-4" />Adicionar</button>
                <button type="button" className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setAdding(null)}>Voltar</button>
              </div>
            </form>
          )}

          <div className="space-y-1 rounded-lg bg-zinc-900/60 px-4 py-3 text-sm">
            <p className="flex justify-between"><span className="text-zinc-400">Serviços (Barbearia)</span><span>{brl(servicesTotal)}</span></p>
            {items.some((i) => ['product', 'custom'].includes(i.kind)) && <p className="flex justify-between"><span className="text-zinc-400">Itens vendidos (Loja, lançados à parte)</span><span>{brl(items.filter((i) => ['product', 'custom'].includes(i.kind)).reduce((t, i) => t + i.total, 0))}</span></p>}
            {vipItem && <p className="flex justify-between"><span className="text-zinc-400">Plano VIP (lançado em VIP)</span><span>{brl(vipItem.total)}</span></p>}
            <p className="flex justify-between text-base font-semibold"><span>Total a cobrar</span><span className="text-gold">{brl(total)}</span></p>
          </div>
          {submitError && <p role="alert" className="text-sm text-red-400">{submitError}</p>}
        </div>
      )}
    </Modal>
  );
}
