import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, CheckCircle2, MessageCircle, Pencil, Search, ShieldCheck, UserPlus, X, Zap } from 'lucide-react';
import { appointmentApi, errorMessage, receptionApi } from '../../services/api';
import { brl, formatDateBR, toISODate } from '../../services/calendar';
import { useShop } from '../../context/ShopContext';
import { useToast } from '../../context/ToastContext';
import { Spinner } from '../ui/Spinner';
import CouponField from '../booking/CouponField';
import { VipNote } from '../admin/VipBadges';
import EmailTypoHint from '../ui/EmailTypoHint';
import { emailTypo } from '../../services/emailTypo';

const EMPTY = { name: '', phone: '', email: '' };
const today = () => toISODate(new Date());
// 19995551234 -> (19) 99555-1234
const fmtPhone = (p) => (p ? p.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : 'Sem WhatsApp');

// Cartão do cliente escolhido: dados, correção de nome/WhatsApp/e-mail e confirmação do contato por código.
function ClientCard({ client, onChange, onClear }) {
  const toast = useToast();
  const [edit, setEdit] = useState(null);
  const [sent, setSent] = useState(null); // { whatsapp, email } do último envio
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0); // segundos até poder reenviar
  const [busy, setBusy] = useState('');
  useEffect(() => { if (!wait) return undefined; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(''); }
  };
  const sendCode = () => run('code', async () => {
    const r = await receptionApi.sendCode(client.id);
    setSent(r); setCode(''); setWait(r.resendAfterSeconds);
    toast.success('Código enviado. Peça para o cliente informar os 6 números.');
  });
  const verify = (e) => { e.preventDefault(); run('verify', async () => { onChange(await receptionApi.verify(client.id, code)); setSent(null); toast.success('Contato confirmado.'); }); };
  const save = (e) => {
    e.preventDefault();
    if (edit.email && emailTypo(edit.email)) { toast.error('Confira o e-mail antes de salvar.'); return; }
    run('save', async () => { onChange(await receptionApi.update(client.id, edit)); setEdit(null); toast.success('Dados atualizados.'); });
  };

  return (
    <div className="panel space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-zinc-50">{client.name}</p>
          <p className="text-sm text-zinc-400">{fmtPhone(client.phone)} · {client.email}</p>
          {client.nextAppointment && <p className="mt-1 text-sm text-amber-300">Já tem horário: {formatDateBR(client.nextAppointment.date)} às {client.nextAppointment.time} com {client.nextAppointment.barberName}</p>}
        </div>
        <div className="flex gap-2">
          {!edit && <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setEdit({ name: client.name, phone: client.phone, ...(client.newAtCounter && { email: client.email }) })}><Pencil className="h-4 w-4" />Corrigir</button>}
          <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={onClear}><X className="h-4 w-4" />Trocar cliente</button>
        </div>
      </div>

      {edit && (
        <form onSubmit={save} className={`grid gap-3 sm:items-start ${edit.email != null ? 'sm:grid-cols-[1fr_1fr_1fr_auto]' : 'sm:grid-cols-[1fr_1fr_auto]'}`}>
          <label><span className="label">Nome</span><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required /></label>
          <label><span className="label">WhatsApp com DDD</span><input className="input" inputMode="tel" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} required /></label>
          {edit.email != null && <label><span className="label">E-mail</span><input className="input" type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} required />
            <EmailTypoHint value={edit.email} onFix={(v) => setEdit({ ...edit, email: v })} /></label>}
          <div className="flex gap-2 sm:mt-6"><button className="btn-gold !py-3" disabled={busy === 'save'}>{busy === 'save' ? <Spinner /> : 'Salvar'}</button><button type="button" className="btn-outline !py-3" onClick={() => setEdit(null)}>Cancelar</button></div>
          <p className="text-xs text-zinc-500 sm:col-span-full">{edit.email != null ? 'Trocar o WhatsApp ou o e-mail pede uma nova confirmação do contato.' : 'O e-mail deste cliente não muda pela recepção: ele já entra no site com ele (só ele troca, pelo perfil). Trocar o WhatsApp pede uma nova confirmação.'}</p>
        </form>
      )}

      {client.verified ? (
        <p className="flex items-center gap-2 text-sm text-green-400"><ShieldCheck className="h-4 w-4" />Contato confirmado</p>
      ) : !client.newAtCounter ? (
        <p className="flex items-center gap-2 text-sm text-zinc-400"><ShieldCheck className="h-4 w-4" />Cliente com conta própria: não precisa confirmar o contato.</p>
      ) : (
        <div className="rounded-lg border border-amber-900/40 bg-zinc-950/40 p-4">
          <p className="text-sm text-zinc-300"><strong>Cliente novo (cadastrado no balcão):</strong> confirme o contato para garantir que o WhatsApp e o e-mail estão certos, porque é por eles que chegam a confirmação e os lembretes. Envie o código e digite o número que ele informar. Não impede o agendamento.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className="btn-outline !py-2 text-sm" onClick={sendCode} disabled={busy === 'code' || wait > 0}>
              {busy === 'code' ? <Spinner /> : <MessageCircle className="h-4 w-4" />}{sent ? (wait ? `Reenviar em ${wait}s` : 'Reenviar código') : 'Enviar código'}
            </button>
            {sent && <span className="text-xs text-zinc-400">Enviado: {sent.whatsapp ? 'WhatsApp ✓' : 'WhatsApp ✗'} · {sent.email ? 'e-mail ✓' : 'e-mail ✗'}</span>}
          </div>
          {sent && (
            <form onSubmit={verify} className="mt-3 flex flex-wrap gap-2">
              <input className="input max-w-[11rem] text-center text-lg tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000"
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label="Código informado pelo cliente" />
              <button className="btn-gold !py-2" disabled={code.length !== 6 || busy === 'verify'}>{busy === 'verify' ? <Spinner /> : 'Confirmar'}</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

// Busca por nome, e-mail ou WhatsApp e cadastro rápido (sem senha).
function FindClient({ onPick }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => {
      setLoading(true);
      receptionApi.search(q.trim()).then(setResults).catch((err) => toast.error(errorMessage(err))).finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q, toast]);

  const create = async (e) => {
    e.preventDefault();
    if (emailTypo(form.email)) { toast.error('Confira o e-mail antes de cadastrar.'); return; }
    setSaving(true);
    try { onPick(await receptionApi.create(form)); toast.success('Cliente cadastrado.'); }
    catch (err) {
      const existingId = err?.response?.data?.existingId;
      if (existingId) { // e-mail já cadastrado: abre o cadastro que existe
        const found = (await receptionApi.search(form.email).catch(() => [])).find((c) => c.id === existingId);
        if (found) { onPick(found); toast.success('Este cliente já tinha cadastro. Selecionamos o dele.'); return; }
      }
      toast.error(errorMessage(err));
    } finally { setSaving(false); }
  };

  if (form) return (
    <form onSubmit={create} className="panel grid gap-3 sm:grid-cols-3">
      <p className="font-semibold text-zinc-100 sm:col-span-3">Novo cliente</p>
      <label><span className="label">Nome</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} autoFocus /></label>
      <label><span className="label">WhatsApp com DDD</span><input className="input" inputMode="tel" placeholder="(19) 99999-9999" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required /></label>
      <label><span className="label">E-mail</span><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        <EmailTypoHint value={form.email} onFix={(v) => setForm({ ...form, email: v })} /></label>
      <p className="text-xs text-zinc-500 sm:col-span-3">Sem senha: se depois o cliente quiser entrar no site, ele usa “Esqueci minha senha” ou “Entrar com Google” com este e-mail.</p>
      <div className="flex gap-2 sm:col-span-3">
        <button className="btn-gold" disabled={saving}>{saving ? <><Spinner />Salvando...</> : 'Cadastrar'}</button>
        <button type="button" className="btn-outline" onClick={() => setForm(null)}>Voltar</button>
      </div>
    </form>
  );

  return (
    <div className="panel space-y-3">
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-[14rem] flex-1">
          <span className="sr-only">Buscar cliente</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input className="input !pl-9" placeholder="Nome, WhatsApp ou e-mail do cliente" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </label>
        <button className="btn-gold" onClick={() => setForm({ ...EMPTY, ...(q.includes('@') ? { email: q.trim() } : /\d{4}/.test(q) ? { phone: q.trim() } : { name: q.trim() }) })}><UserPlus className="h-4 w-4" />Novo cliente</button>
      </div>
      {loading && <p className="flex items-center gap-2 text-sm text-zinc-400"><Spinner />Buscando...</p>}
      {results && !loading && (results.length ? (
        <ul className="divide-y divide-zinc-800">
          {results.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <div className="text-sm">
                <p className="font-medium text-zinc-100">{c.name} {c.verified && <ShieldCheck className="inline h-4 w-4 text-green-400" aria-label="Contato confirmado" />}</p>
                <p className="text-zinc-400">{fmtPhone(c.phone)} · {c.email}</p>
              </div>
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => onPick(c)}>Selecionar</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-zinc-400">Nenhum cliente encontrado. Use “Novo cliente” para cadastrar.</p>)}
    </div>
  );
}

// Serviços, barbeiro, dia e horário: mesmas regras do agendamento do site (o servidor confere tudo de novo).
function BookFor({ client, onBooked }) {
  const toast = useToast();
  const { services, barbers } = useShop();
  const [serviceIds, setServiceIds] = useState([]);
  const [barberId, setBarberId] = useState('any');
  const [date, setDate] = useState(today());
  const [slots, setSlots] = useState(null);
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState('');

  const chosen = useMemo(() => serviceIds.map((id) => services.find((s) => s.id === id)).filter(Boolean), [serviceIds, services]);
  const total = chosen.reduce((t, s) => t + s.price, 0);
  const duration = chosen.reduce((t, s) => t + s.duration, 0);
  // Trocar os serviços tira o cupom (o desconto depende deles).
  const toggle = (id) => { setServiceIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])); setTime(''); setCoupon(null); };
  const [coupon, setCoupon] = useState(null);
  const couponOn = !!coupon?.applies;
  // Plano VIP do cliente: o que cobre nesses serviços na data escolhida (o desconto entra no caixa, na Comanda).
  const [vip, setVip] = useState(null);
  const vipKey = `${client.id}|${serviceIds.join(',')}|${date}`;
  useEffect(() => {
    setVip(null);
    if (!serviceIds.length) return;
    receptionApi.vipPreview({ userId: client.id, serviceIds, date }).then(setVip).catch(() => {});
  }, [vipKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sem nada escolhido, a prévia de "todos" mostra o que o plano cobre já na lista.
  const [vipAll, setVipAll] = useState(null);
  useEffect(() => {
    const ids = services.filter((s) => !s.kids).map((s) => s.id);
    const chunks = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ids.slice(i * 5, i * 5 + 5)); // até 5 serviços por consulta
    Promise.all(chunks.map((c) => receptionApi.vipPreview({ userId: client.id, serviceIds: c, date })))
      .then((rs) => setVipAll(rs[0]?.vip ? { vip: { ...rs[0].vip, services: Object.assign({}, ...rs.map((r) => r.vip?.services)), partial: Object.assign({}, ...rs.map((r) => r.vip?.partial)) } } : null))
      .catch(() => {});
  }, [client.id, date, services]);
  const stateOf = (id) => vip?.vip?.services?.[id] ?? vipAll?.vip?.services?.[id];
  const plan = vip?.vip ?? vipAll?.vip;
  const toPay = Math.max(0, (couponOn ? coupon.total : total) - (vip?.covered ?? 0));

  useEffect(() => {
    if (!serviceIds.length) { setSlots(null); return undefined; }
    let alive = true;
    setSlots(undefined);
    appointmentApi.availability({ date, barberId, serviceIds })
      .then((s) => { if (alive) setSlots(s); })
      .catch((err) => { if (alive) { setSlots([]); toast.error(errorMessage(err)); } });
    return () => { alive = false; };
  }, [date, barberId, serviceIds, toast]);

  const fitNow = async () => {
    setBusy('fit');
    try {
      const next = await appointmentApi.nextAvailable({ barberId, serviceIds });
      if (!next) { toast.error('Não há horário livre nos próximos dias para esses serviços.'); return; }
      setBarberId(next.barberId); setDate(next.date); setTime(next.time);
      if (next.date !== today()) toast.success(`Hoje está cheio. Próximo horário: ${formatDateBR(next.date)} às ${next.time} com ${next.barberName}.`);
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(''); }
  };

  const confirm = async () => {
    setBusy('book');
    try { onBooked(await receptionApi.book({ userId: client.id, serviceIds, barberId, date, time, couponCode: couponOn ? coupon.code : undefined })); }
    catch (err) { toast.error(errorMessage(err)); setTime(''); setSlots(await appointmentApi.availability({ date, barberId, serviceIds }).catch(() => [])); }
    finally { setBusy(''); }
  };

  return (
    <div className="panel space-y-5">
      <div>
        <p className="label">Serviços</p>
        <div className="flex flex-wrap gap-2">
          {services.map((s) => (
            <button key={s.id} type="button" onClick={() => toggle(s.id)} aria-pressed={serviceIds.includes(s.id)}
              className={`rounded-md border px-3 py-2 text-sm transition-colors ${serviceIds.includes(s.id) ? 'border-gold bg-gold/15 text-gold' : 'border-zinc-700 text-zinc-300 hover:border-zinc-500'}`}>
              {s.name} <span className="text-zinc-500">· {brl(s.price)} · {s.duration} min</span>
              {stateOf(s.id) === 'covered' && <span className="ml-2 inline-block rounded-full border border-green-400/50 px-1.5 text-[11px] text-green-300">Coberto pelo VIP</span>}
              {stateOf(s.id) === 'partial' && <span className="ml-2 inline-block rounded-full border border-green-400/50 px-1.5 text-[11px] text-green-300">VIP cobre {(vip?.vip ?? vipAll?.vip)?.partial?.[s.id]?.parts.join(' + ')}</span>}
              {stateOf(s.id) === 'limit' && <span className="ml-2 inline-block rounded-full border border-amber-400/50 px-1.5 text-[11px] text-amber-300">VIP: limite do mês usado</span>}
            </button>
          ))}
        </div>
        {plan && <div className="mt-2"><VipNote vip={plan} /></div>}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label><span className="label">Barbeiro</span>
          <select className="input" value={barberId} onChange={(e) => { setBarberId(e.target.value); setTime(''); }}>
            <option value="any">Qualquer barbeiro livre</option>
            {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}{b.online === false ? ' (não aparece no site)' : ''}</option>)}
          </select>
        </label>
        <label><span className="label">Dia</span><input className="input" type="date" min={today()} value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} /></label>
        <button type="button" className="btn-outline !py-3" onClick={fitNow} disabled={!serviceIds.length || busy === 'fit'}>{busy === 'fit' ? <Spinner /> : <Zap className="h-4 w-4" />}Encaixe agora</button>
      </div>

      {serviceIds.length > 0 && (
        <div>
          <p className="label">Horário {date !== today() && `· ${formatDateBR(date)}`}</p>
          {slots === undefined ? <p className="flex items-center gap-2 text-sm text-zinc-400"><Spinner />Carregando horários...</p>
            : !slots?.length ? <p className="text-sm text-zinc-400">Sem horários livres neste dia. Tente outro dia ou o “Encaixe agora”.</p>
              : (
                <div className="flex flex-wrap gap-2">
                  {slots.map((s) => (
                    <button key={s.time} type="button" onClick={() => setTime(s.time)} aria-pressed={time === s.time}
                      className={`rounded-md border px-3 py-1.5 text-sm ${time === s.time ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-200 hover:border-gold/60'}`}>{s.time}</button>
                  ))}
                </div>
              )}
        </div>
      )}

      {serviceIds.length > 0 && <CouponField value={coupon} onChange={setCoupon} preview={(code) => receptionApi.couponPreview({ userId: client.id, code, serviceIds })} />}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4">
        <p className="text-sm text-zinc-400">
          {chosen.length ? <>{chosen.map((s) => s.name).join(' + ')} · {duration} min · {couponOn && <span className="line-through">{brl(total)}</span>} <span className="font-semibold text-gold">{brl(couponOn ? coupon.total : total)}</span>{vip?.covered > 0 && <span className="block text-green-400">VIP cobre {brl(vip.covered)}: cobrar {brl(toPay)} no caixa (o desconto entra sozinho na Comanda)</span>}</> : 'Escolha pelo menos um serviço.'}
        </p>
        <button className="btn-gold" onClick={confirm} disabled={!time || !serviceIds.length || busy === 'book'}>
          {busy === 'book' ? <><Spinner />Agendando...</> : <><CalendarCheck className="h-4 w-4" />Confirmar agendamento</>}
        </button>
      </div>
      {!client.phone && <p className="text-xs text-amber-300">Este cliente não tem WhatsApp: ele não vai receber a confirmação nem o lembrete.</p>}
    </div>
  );
}

// Balcão: 1) achar ou cadastrar o cliente, 2) confirmar o contato, 3) agendar por ele.
export default function Reception() {
  const [client, setClient] = useState(null);
  const [done, setDone] = useState(null);
  const reset = () => { setClient(null); setDone(null); };

  if (done) return (
    <div className="panel space-y-3 text-center">
      <CheckCircle2 className="mx-auto h-10 w-10 text-green-400" />
      <p className="text-lg font-semibold text-zinc-50">Agendado para {done.clientName}</p>
      <p className="text-zinc-300">{done.serviceName} · {formatDateBR(done.date)} às {done.time} com {done.barberName} · {brl(done.price)}</p>
      <p className="flex items-center justify-center gap-2 text-sm text-zinc-400"><MessageCircle className="h-4 w-4" />O cliente recebe a confirmação no WhatsApp.</p>
      <button className="btn-gold" onClick={reset}>Novo atendimento</button>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Recepção</h2>
        <p className="mt-1 text-sm text-zinc-400">Atendimento no balcão: encontre ou cadastre o cliente e marque o horário por ele. Cliente novo: confirme o contato por código.</p>
      </div>
      {client ? <ClientCard client={client} onChange={setClient} onClear={() => setClient(null)} /> : <FindClient onPick={setClient} />}
      {client && <BookFor key={client.id} client={client} onBooked={setDone} />}
    </div>
  );
}
