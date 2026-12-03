import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, CalendarPlus, MessageCircle, CheckCircle2, Check, Clock, CalendarSearch, Baby, Minus, Plus, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { closedReason, useShop } from '../context/ShopContext';
import { appointmentApi, errorMessage, userApi, vipApi } from '../services/api';
import { buildCalendarEvent, googleCalendarUrl, whatsappLink, formatDateBR, toISODate, brl } from '../services/calendar';
import { ErrorBlock, LoadingBlock, Skeleton, Spinner } from '../components/ui/Spinner';
import CouponField from '../components/booking/CouponField';

// Fluxo: os serviços do cliente → crianças junto (se a barbearia tiver corte infantil) → dia e horário → barbeiro(s) →
// confirmar. O horário vem antes do barbeiro: só aparecem barbeiros livres naquele horário. Com crianças, o adulto e
// as crianças são atendidos ao mesmo tempo, cada um com o seu barbeiro (as crianças com quem corta infantil).
const ANY = { id: 'any', name: 'Sem preferência', role: 'Qualquer barbeiro livre neste horário' };
const MAX_SERVICES = 5; // mesmo limite do backend (serviços diferentes)
const MAX_KIDS = 5; // crianças no serviço infantil, mesmo limite do backend
const PERIODS = [['Manhã', (t) => t < '12:00'], ['Tarde', (t) => t >= '12:00' && t < '18:00'], ['Noite', (t) => t >= '18:00']];
const minutes = (n) => (n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? String(n % 60).padStart(2, '0') : ''}` : `${n} min`);
const discounted = (price, pct) => Math.round((Math.round(price * 100) * (100 - pct)) / 100) / 100; // mesmo arredondamento do servidor

const Option = ({ selected, onClick, children, role = 'button', ...rest }) => (
  <button type="button" onClick={onClick} {...rest} className={`w-full rounded-xl border p-4 text-left transition-all duration-300 ${selected ? 'border-gold bg-gold/10' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'} disabled:cursor-not-allowed disabled:opacity-40`} role={role}>{children}</button>
);
const KidsBadge = () => <span className="flex shrink-0 items-center gap-1 rounded-full border border-sky-400/50 bg-sky-400/10 px-3 py-1 text-sm font-semibold text-sky-300"><Baby className="h-4 w-4" />Corte infantil</span>;

// Foto do perfil do barbeiro; sem foto, as iniciais. "Sem preferência" mostra um ícone.
function BarberPhoto({ b }) {
  const box = 'h-16 w-16 shrink-0 rounded-full border-2 border-gold/60';
  if (b.id === 'any') return <span className={`${box} flex items-center justify-center bg-zinc-900 text-gold`}><Users className="h-7 w-7" aria-hidden="true" /></span>;
  if (b.photo) return <img src={b.photo} alt="" loading="lazy" referrerPolicy="no-referrer" className={`${box} object-cover`} />;
  const initials = b.name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  return <span className={`${box} flex items-center justify-center bg-zinc-900 text-lg font-semibold text-gold`} aria-hidden="true">{initials}</span>;
}

function BarberList({ list, selected, onPick, disabledId, disabledNote }) {
  return list.map((b) => (
    <Option key={b.id} selected={selected === b.id} disabled={b.id === disabledId} onClick={() => onPick(b.id)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3"><BarberPhoto b={b} /><div><p className="font-semibold">{b.name}</p><p className="text-sm text-zinc-400">{b.id === disabledId ? disabledNote : b.role}</p></div></div>
        {b.kids && <KidsBadge />}
      </div>
    </Option>
  ));
}

export default function Booking() {
  const { user } = useAuth();
  const { shop, services, status, reload } = useShop();
  const kidsService = services.find((s) => s.kids);
  const adultServices = services.filter((s) => !s.kids);
  const STEPS = kidsService ? ['Serviços', 'Crianças', 'Data e hora', 'Barbeiro', 'Confirmar'] : ['Serviços', 'Data e hora', 'Barbeiro', 'Confirmar'];
  const [step, setStep] = useState(0);
  const stepName = STEPS[step];
  const go = (name) => setStep(STEPS.indexOf(name));

  const [serviceIds, setServiceIds] = useState([]); // serviços do adulto
  const [wantsKids, setWantsKids] = useState(null); // resposta da pergunta das crianças
  const [kids, setKids] = useState(0);
  const [barberId, setBarberId] = useState(null);
  const [kidsBarberId, setKidsBarberId] = useState(null);
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [slots, setSlots] = useState([]);
  const [slotsState, setSlotsState] = useState('idle'); // idle | loading | ready | error
  const [suggestion, setSuggestion] = useState(null); // próximo horário livre quando o dia não tem vaga: { state, slot }
  const wantedTime = useRef(null); // horário a selecionar quando a lista do dia sugerido chegar
  const [free, setFree] = useState({ parent: [], kids: [] }); // barbeiros livres no horário escolhido
  const [barbersState, setBarbersState] = useState('idle');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null); // lista de atendimentos criados
  const [error, setError] = useState('');

  // Desconto (convite de 15 dias ou campanha): o servidor aplica na reserva; aqui só mostra.
  const [discount, setDiscount] = useState(null);
  useEffect(() => { userApi.me().then((u) => setDiscount(u.returnDiscount ?? null)).catch(() => {}); }, []);
  // Plano VIP do cliente: mostra o que o plano cobre (o caixa desconta sozinho ao concluir). Só a prévia:
  // quem decide é o servidor, na conclusão, com a data do atendimento e a quantidade do mês.
  const [vip, setVip] = useState(null);
  useEffect(() => { vipApi.me().then((d) => setVip(d.subscription?.status === 'active' && d.subscription.usage ? d.subscription : null)).catch(() => {}); }, []);
  const vipState = (id) => {
    // O item do plano que cobre: o próprio serviço ou um combo que o inclui (direto tem preferência).
    const items = (vip?.usage.services ?? []).filter((x) => (x.covers ?? [x.serviceId]).includes(id)).sort((x, y) => (y.serviceId === id) - (x.serviceId === id));
    const u = items.find((x) => x.included == null || x.used < x.included) ?? items[0];
    if (!u || (date && vip.paidUntil && date > vip.paidUntil)) return null;
    return u.included == null || u.used < u.included ? 'covered' : 'limit';
  };
  // Combo agendado e o plano cobre só parte dele (plano com corte, agendou "Cabelo e barba"): desconta o avulso da parte.
  const vipParts = (s) => {
    if (vipState(s.id) || !s.includes?.length) return null;
    let left = s.price; const parts = [];
    for (const pid of s.includes) {
      const p = services.find((x) => x.id === pid);
      if (!p || vipState(pid) !== 'covered' || left <= 0) continue;
      const v = Math.min(p.price, left); left -= v; parts.push({ name: p.name, value: v });
    }
    return parts.length ? { names: parts.map((p) => p.name).join(' + '), value: parts.reduce((t, p) => t + p.value, 0) } : null;
  };
  const vipBadge = (s) => {
    const st = vipState(s.id); const part = vipParts(s);
    if (st === 'covered') return <span className="ml-2 inline-block rounded-full border border-green-400/50 px-2 py-0.5 text-xs font-normal text-green-300">Coberto pelo seu VIP</span>;
    if (part) return <span className="ml-2 inline-block rounded-full border border-green-400/50 px-2 py-0.5 text-xs font-normal text-green-300">Seu VIP cobre {part.names} ({brl(part.value)})</span>;
    if (st === 'limit') return <span className="ml-2 inline-block rounded-full border border-amber-400/50 px-2 py-0.5 text-xs font-normal text-amber-300">VIP: limite do mês já usado</span>;
    return null;
  };
  // Cupom (só no agendamento normal, sem família): prévia do servidor; trocar os serviços tira o cupom.
  const [coupon, setCoupon] = useState(null);
  const servicesKey = serviceIds.join(',');
  useEffect(() => { setCoupon(null); }, [servicesKey]);

  const chosen = serviceIds.map((id) => services.find((x) => x.id === id)).filter(Boolean).map((s) => ({ ...s, label: s.name }));
  const family = kids > 0 && !!kidsService;
  const kidsLine = family && { ...kidsService, label: kids > 1 ? `${kids}x ${kidsService.name}` : kidsService.name, price: kidsService.price * kids, duration: kidsService.duration * kids };
  const adultDuration = chosen.reduce((t, s) => t + s.duration, 0);
  const kidsDuration = kidsLine ? kidsLine.duration : 0;
  // O desconto vai para o atendimento do adulto; sem adulto, para o das crianças.
  const withDiscount = (lines, applies) => lines.reduce((t, s) => t + (applies && discount ? discounted(s.price, discount.percent) : s.price), 0);
  const adultTotal = withDiscount(chosen, true);
  const kidsTotal = kidsLine ? withDiscount([kidsLine], !chosen.length) : 0;
  const total = adultTotal + kidsTotal;
  const fullTotal = chosen.reduce((t, s) => t + s.price, 0) + (kidsLine?.price ?? 0);
  const couponOn = !family && !!coupon?.applies;
  const linePrice = (s) => (discount && !couponOn ? discounted(s.price, discount.percent) : s.price);
  const vipCovers = chosen.reduce((t, s) => t + (vipState(s.id) === 'covered' ? linePrice(s) : Math.min(linePrice(s), vipParts(s)?.value ?? 0)), 0);
  const toPay = Math.max(0, (couponOn ? coupon.total : total) - vipCovers);
  const vipNote = vipCovers > 0 && <span className="text-sm text-green-400">Seu VIP cobre {brl(vipCovers)}: você paga {brl(toPay)} na barbearia</span>;
  const vipLate = vip && date && vip.paidUntil && date > vip.paidUntil && chosen.some((s) => vip.usage.services.some((u) => (u.covers ?? [u.serviceId]).includes(s.id)))
    && <span className="text-sm text-amber-300">Seu plano VIP está pago até {formatDateBR(vip.paidUntil)}: nesta data o serviço é cobrado normalmente, a menos que você renove antes.</span>;
  const discountNote = discount && !couponOn && <span className="text-sm text-green-400">{discount.percent}% de desconto (até {formatDateBR(toISODate(new Date(discount.until)))})</span>;
  const labels = [...chosen.map((s) => s.label), ...(kidsLine ? [kidsLine.label] : [])].join(' + ');
  // Serviços de um atendimento só (sem família ou só as crianças)
  const singleIds = chosen.length ? serviceIds : Array(kids).fill(kidsService?.id);
  const singleDuration = chosen.length ? adultDuration : kidsDuration;
  const twoBarbers = family && chosen.length > 0;

  const toggleService = (id) => setServiceIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < MAX_SERVICES ? [...ids, id] : ids));

  // Dias dentro da janela de agendamento, sem os dias fechados (semana ou feriado) configurados no servidor.
  const dates = useMemo(() => {
    if (!shop) return [];
    const out = [];
    for (let i = 0; i <= shop.bookingWindowDays; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      if (!closedReason(shop, toISODate(d))) out.push(d);
    }
    return out;
  }, [shop]);

  const key = `${serviceIds.join(',')}|${kids}`;
  const loadSlots = useCallback(() => {
    if (!date || (!serviceIds.length && !kids)) return;
    setSlotsState('loading'); setTime(null); setSuggestion(null);
    // A lista vem pronta do servidor: só inícios em que tudo cabe (com crianças: os dois barbeiros livres juntos).
    const req = kids > 0 && kidsService
      ? appointmentApi.familyAvailability({ date, serviceIds, kidsServiceId: kidsService.id, kids })
      : appointmentApi.availability({ date, barberId: 'any', serviceIds });
    req.then((s) => {
      setSlots(s); setSlotsState('ready');
      if (s.some((x) => x.time === wantedTime.current)) setTime(wantedTime.current);
      wantedTime.current = null;
    }).catch(() => setSlotsState('error'));
  }, [date, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const findNext = () => {
    setSuggestion({ state: 'loading' });
    appointmentApi.nextAvailable({ barberId: 'any', serviceIds: singleIds })
      .then((slot) => setSuggestion({ state: 'ready', slot }))
      .catch(() => setSuggestion({ state: 'error' }));
  };
  const pickSuggestion = ({ date: d, time: t }) => { wantedTime.current = t; if (d === date) loadSlots(); else setDate(d); };

  // Horário escolhido: busca quem está livre para começar nele.
  const loadBarbers = useCallback(() => {
    setBarbersState('loading'); setBarberId(null); setKidsBarberId(null);
    const req = family
      ? appointmentApi.familyBarbersAt({ date, time, serviceIds, kidsServiceId: kidsService.id, kids })
      : appointmentApi.barbersAt({ date, time, serviceIds }).then((parent) => ({ parent, kids: [] }));
    req.then((r) => { setFree(r); setBarbersState('ready'); }).catch(() => setBarbersState('error'));
  }, [date, time, key, family]); // eslint-disable-line react-hooks/exhaustive-deps
  const toBarbers = () => { go('Barbeiro'); loadBarbers(); };

  const confirm = async () => {
    if (submitting) return;
    setSubmitting(true); setError('');
    try {
      setDone(family
        ? (await appointmentApi.createFamily({ serviceIds, kidsServiceId: kidsService.id, kids, barberId: barberId ?? 'any', kidsBarberId: kidsBarberId ?? 'any', date, time })).appointments
        : [await appointmentApi.create({ serviceIds, barberId, date, time, couponCode: couponOn ? coupon.code : undefined })]);
    } catch (err) {
      setError(errorMessage(err, 'Não foi possível confirmar. Escolha outro horário e tente de novo.'));
      if (err.response?.status === 409) loadSlots(); // horário foi ocupado: atualiza a lista de horários
    } finally { setSubmitting(false); }
  };

  if (done) {
    const first = done[0];
    const msg = `Olá! Agendei ${done.map((a) => `${a.serviceName} com ${a.barberName}`).join(' e ')} para ${formatDateBR(first.date)} às ${first.time}. Nome: ${user.name}.`;
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto h-16 w-16 text-gold" />
        <h1 className="mt-4 text-3xl font-bold">Horário confirmado</h1>
        {done.map((a) => <p key={a.id} className="mt-2 text-zinc-300">{a.serviceName} com {a.barberName}<span className="block text-zinc-400">{formatDateBR(a.date)}, das {a.time} às {a.endTime}</span></p>)}
        <p className="mt-2 text-zinc-400">Total: {brl(done.reduce((t, a) => t + a.price, 0))} (pague na barbearia)</p>
        <p className="mt-2 text-sm text-zinc-500">{user.phone ? 'Você receberá a confirmação e um lembrete no WhatsApp.' : 'Cadastre seu celular no perfil para receber lembretes no WhatsApp.'}</p>
        <div className="mt-8 flex flex-col gap-3">
          {done.map((a) => {
            const ev = buildCalendarEvent({ clientName: user.name, serviceName: a.serviceName, barberName: a.barberName, date: a.date, time: a.time, duration: a.duration, location: shop?.address });
            return <a key={a.id} className="btn-gold" target="_blank" rel="noreferrer" href={googleCalendarUrl(ev, shop?.timezone)}><CalendarPlus className="h-5 w-5" />Google Agenda{done.length > 1 ? `: ${a.serviceName}` : ''}</a>;
          })}
          {shop?.whatsapp && <a className="btn-outline" target="_blank" rel="noreferrer" href={whatsappLink(shop.whatsapp, msg)}><MessageCircle className="h-5 w-5" />Avisar no WhatsApp</a>}
          <Link to="/dashboard" className="text-sm text-zinc-400 hover:text-gold">Ver meus agendamentos</Link>
        </div>
      </div>
    );
  }

  const slot = slots.find((s) => s.time === time);
  const endTime = slot?.endTime;
  const summary = (chosen.length > 0 || family) && (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-zinc-400">
      <span>{labels}</span>
      <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{twoBarbers ? `você ${minutes(adultDuration)} · crianças ${minutes(kidsDuration)}` : minutes(singleDuration)}</span>
      {(discount || couponOn) && <span className="text-zinc-500 line-through">{brl(fullTotal)}</span>}
      <span className="font-semibold text-gold">{brl(couponOn ? coupon.total : total)}</span>
      {discountNote}
      {vipNote}
    </p>
  );
  // Com só um barbeiro infantil livre, ele fica com as crianças e sai das opções do adulto (o mesmo horário).
  const kidsPick = kidsBarberId && kidsBarberId !== 'any' ? kidsBarberId : free.kids.length === 1 ? free.kids[0].id : null;
  const parentPick = barberId && barberId !== 'any' ? barberId : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-bold">Agende seu horário</h1>
      <ol className="mt-6 flex gap-2 text-sm">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={`flex-1 border-t-2 pt-2 ${i <= step ? 'border-gold text-gold' : 'border-zinc-800 text-zinc-600'}`}>{s}</li>
        ))}
      </ol>
      {step > 0 && <div className="mt-4">{summary}</div>}

      <div className="mt-6 space-y-3">
        {status === 'loading' && <LoadingBlock label="Carregando serviços..." lines={4} />}
        {status === 'error' && <ErrorBlock message="Não foi possível carregar os serviços e barbeiros." onRetry={reload} />}

        {status === 'ready' && stepName === 'Serviços' && (
          <>
            <p className="text-sm text-zinc-400">Escolha os seus serviços (até {MAX_SERVICES}). Eles são feitos em sequência pelo mesmo barbeiro.{kidsService ? ' Se for trazer crianças, você informa no próximo passo.' : ''}</p>
            <div className="space-y-3" role="group" aria-label="Serviços">
              {adultServices.map((s) => {
                const on = serviceIds.includes(s.id);
                return (
                  <Option key={s.id} selected={on} role="checkbox" aria-checked={on} onClick={() => toggleService(s.id)} disabled={!on && serviceIds.length >= MAX_SERVICES}>
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${on ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-600'}`}>{on && <Check className="h-4 w-4" />}</span>
                        <div><p className="font-semibold">{s.name}
                          {vipBadge(s)}</p>
                          <p className="text-sm text-zinc-400">{s.description ? `${s.description} · ` : ''}{minutes(s.duration)}</p></div>
                      </div>
                      <span className="shrink-0 font-serif text-xl text-gold">{brl(s.price)}</span>
                    </div>
                  </Option>
                );
              })}
            </div>
            <div className="sticky bottom-4 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-zinc-950/95 p-4 shadow-xl">
              {chosen.length ? summary : <p className="text-sm text-zinc-500">{kidsService ? 'Nenhum serviço para você (só crianças? continue).' : 'Nenhum serviço escolhido.'}</p>}
              <button className="btn-gold !py-2" disabled={!chosen.length && !kidsService} onClick={() => { setTime(null); go(kidsService ? 'Crianças' : 'Data e hora'); }}>Continuar</button>
            </div>
          </>
        )}

        {stepName === 'Crianças' && kidsService && (
          <div className="panel space-y-4">
            <p className="flex items-center gap-2 text-lg font-semibold"><Baby className="h-5 w-5 text-sky-300" />Vai trazer crianças para cortar junto?</p>
            <p className="text-sm text-zinc-400">As crianças são atendidas ao mesmo tempo que você, pelo barbeiro de corte infantil. {kidsService.name}: {brl(kidsService.price)} e {minutes(kidsService.duration)} por criança.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={wantsKids === true} onClick={() => { setWantsKids(true); setKids((n) => n || 1); }} className={`rounded-full border px-5 py-2 ${wantsKids === true ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 hover:border-gold/60'}`}>Sim</button>
              <button type="button" aria-pressed={wantsKids === false} disabled={!chosen.length} onClick={() => { setWantsKids(false); setKids(0); }} className={`rounded-full border px-5 py-2 disabled:opacity-40 ${wantsKids === false ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 hover:border-gold/60'}`}>Não, só eu</button>
            </div>
            {wantsKids && (
              <div className="flex items-center gap-3">
                <span>Quantas crianças?</span>
                <div className="flex items-center gap-2" role="group" aria-label={`Quantidade de crianças: ${kids}`}>
                  <button type="button" className="rounded-md border border-zinc-600 p-1.5 hover:border-gold disabled:opacity-40" aria-label="Uma criança a menos" disabled={kids <= 1} onClick={() => setKids(kids - 1)}><Minus className="h-4 w-4" /></button>
                  <span className="w-6 text-center text-lg font-semibold" aria-live="polite">{kids}</span>
                  <button type="button" className="rounded-md border border-zinc-600 p-1.5 hover:border-gold disabled:opacity-40" aria-label="Uma criança a mais" disabled={kids >= MAX_KIDS} onClick={() => setKids(kids + 1)}><Plus className="h-4 w-4" /></button>
                </div>
                <span className="text-sm text-zinc-400">até {MAX_KIDS}</span>
              </div>
            )}
            {!chosen.length && <p className="text-sm text-zinc-500">Você não escolheu serviço para você: o agendamento será só das crianças.</p>}
            <button className="btn-gold" disabled={wantsKids === null || (wantsKids && !kids)} onClick={() => { setTime(null); go('Data e hora'); }}>Continuar</button>
          </div>
        )}

        {stepName === 'Barbeiro' && (
          <>
            <p className="text-sm text-zinc-400">Livres em {date && formatDateBR(date)}, a partir das {time}:</p>
            {barbersState === 'loading' && <LoadingBlock label="Buscando barbeiros livres..." lines={3} />}
            {barbersState === 'error' && <ErrorBlock message="Não foi possível buscar os barbeiros." onRetry={loadBarbers} />}
            {barbersState === 'ready' && ((family ? free.kids.length && (!chosen.length || free.parent.length) : free.parent.length) ? (
              family ? (
                <>
                  {chosen.length > 0 && (
                    <section className="space-y-3">
                      <h2 className="font-semibold">Seu barbeiro <span className="text-sm font-normal text-zinc-400">({chosen.map((s) => s.label).join(' + ')}, das {time} às {endTime})</span></h2>
                      <BarberList list={[ANY, ...free.parent]} selected={barberId} onPick={setBarberId} disabledId={kidsPick} disabledNote="Vai atender as crianças neste horário" />
                    </section>
                  )}
                  <section className="space-y-3">
                    <h2 className="font-semibold">Barbeiro das crianças <span className="text-sm font-normal text-zinc-400">({kidsLine.label}, das {time} às {slot?.kidsEndTime ?? endTime})</span></h2>
                    <BarberList list={[{ ...ANY, role: 'Qualquer barbeiro de corte infantil livre' }, ...free.kids]} selected={kidsBarberId} onPick={setKidsBarberId} disabledId={parentPick} disabledNote="Escolhido para você neste horário" />
                  </section>
                  <button className="btn-gold" disabled={(chosen.length > 0 && !barberId) || !kidsBarberId} onClick={() => go('Confirmar')}>Continuar</button>
                </>
              ) : <BarberList list={[ANY, ...free.parent]} selected={barberId} onPick={(id) => { setBarberId(id); go('Confirmar'); }} />
            ) : (
              <div className="panel space-y-3">
                <p className="text-zinc-300">Este horário acabou de ser ocupado.</p>
                <button className="btn-outline !py-2" onClick={() => { go('Data e hora'); loadSlots(); }}>Escolher outro horário</button>
              </div>
            ))}
          </>
        )}

        {stepName === 'Data e hora' && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {dates.map((d) => {
                const iso = toISODate(d);
                return (
                  <button key={iso} onClick={() => setDate(iso)} aria-pressed={date === iso} className={`min-w-[4.5rem] rounded-xl border px-3 py-3 transition-all duration-300 ${date === iso ? 'border-gold bg-gold text-zinc-950' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'}`}>
                    <span className="block text-xs">{d.toLocaleDateString('pt-BR', { weekday: 'short' })}</span>
                    <span className="block text-xl font-semibold">{d.getDate()}</span>
                    <span className="block text-xs">{d.toLocaleDateString('pt-BR', { month: 'short' })}</span>
                  </button>
                );
              })}
            </div>
            {!date && <p className="text-zinc-500">Escolha um dia para ver os horários.</p>}
            {slotsState === 'loading' && (
              <div role="status" className="grid grid-cols-4 gap-2 sm:grid-cols-6"><span className="sr-only">Buscando horários...</span>{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-11" />)}</div>
            )}
            {slotsState === 'error' && <ErrorBlock message="Não foi possível buscar os horários." onRetry={loadSlots} />}
            {slotsState === 'ready' && (slots.length ? (
              <div className="space-y-4">
                {PERIODS.map(([label, test]) => {
                  const list = slots.filter((s) => test(s.time));
                  if (!list.length) return null;
                  return (
                    <fieldset key={label}>
                      <legend className="mb-2 text-sm text-zinc-400">{label}</legend>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                        {list.map(({ time: t, endTime: e }) => (
                          <button key={t} onClick={() => setTime(t)} aria-pressed={time === t} aria-label={`${t} às ${e}`} className={`rounded-md border py-2 leading-tight transition-all duration-300 ${time === t ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 hover:border-gold'}`}>
                            <span className="block font-semibold">{t}</span>
                            <span className={`block text-xs ${time === t ? 'text-zinc-800' : 'text-zinc-500'}`}>até {e}</span>
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  );
                })}
                <p className="text-xs text-zinc-500">{twoBarbers ? 'Só aparecem os horários em que um barbeiro está livre para você e outro, de corte infantil, para as crianças, ao mesmo tempo.' : `Só aparecem os horários em que cabe o atendimento completo (${minutes(singleDuration)}), sem encostar em outro cliente.`}</p>
              </div>
            ) : (
              <div className="panel space-y-3">
                <p className="text-zinc-300">Nenhum horário livre neste dia{twoBarbers ? ' para você e as crianças juntos' : ` para ${minutes(singleDuration)} de atendimento`}.</p>
                {!twoBarbers && (
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-outline !py-2" onClick={findNext} disabled={suggestion?.state === 'loading'}>
                      {suggestion?.state === 'loading' ? <><Spinner />Procurando...</> : <><CalendarSearch className="h-4 w-4" />Ver o próximo horário livre</>}
                    </button>
                  </div>
                )}
                {twoBarbers && <p className="text-sm text-zinc-400">Tente outro dia.</p>}
                {suggestion?.state === 'error' && <p className="text-sm text-red-400">Não foi possível procurar agora. Tente outro dia.</p>}
                {suggestion?.state === 'ready' && (suggestion.slot ? (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Próximo livre: <strong>{formatDateBR(suggestion.slot.date)}</strong>, das {suggestion.slot.time} às {suggestion.slot.endTime}.</span>
                    <button className="font-semibold text-gold underline" onClick={() => pickSuggestion(suggestion.slot)}>Escolher este</button>
                  </p>
                ) : <p className="text-sm text-zinc-400">Não há horário livre para esses serviços nos próximos {shop?.bookingWindowDays} dias. Tente menos serviços ou fale com a barbearia.</p>)}
              </div>
            ))}
            {time && endTime && (
              <div className="panel mt-4" aria-live="polite">
                <p className="font-semibold">Seu agendamento</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  <div><dt className="text-zinc-500">Início</dt><dd className="text-lg font-semibold text-gold">{time}</dd></div>
                  <div><dt className="text-zinc-500">{twoBarbers ? 'Você termina' : 'Término previsto'}</dt><dd className="text-lg font-semibold text-gold">{endTime}</dd></div>
                  {twoBarbers
                    ? <div><dt className="text-zinc-500">Crianças terminam</dt><dd className="text-lg font-semibold text-gold">{slot?.kidsEndTime}</dd></div>
                    : <div><dt className="text-zinc-500">Duração estimada</dt><dd className="text-lg">{minutes(singleDuration)}</dd></div>}
                  <div className="col-span-2 sm:col-span-1"><dt className="text-zinc-500">Serviços</dt><dd>{labels}</dd></div>
                </dl>
              </div>
            )}
            <button className="btn-gold mt-4" disabled={!date || !time} onClick={toBarbers}>Continuar</button>
          </>
        )}

        {stepName === 'Confirmar' && (chosen.length > 0 || family) && (
          <div className="panel space-y-3">
            <p><span className="text-zinc-500">Cliente:</span> {user.name}</p>
            <p><span className="text-zinc-500">Quando:</span> {formatDateBR(date)}, a partir das {time}</p>
            {chosen.length > 0 && (
              <div>
                <p className="text-zinc-500">{family ? 'Você' : 'Serviços'} <span className="text-sm">· {[ANY, ...free.parent].find((b) => b.id === barberId)?.name} · das {time} às {endTime}</span></p>
                <ul className="mt-1 space-y-1 pl-4">{chosen.map((s) => <li key={s.id} className="flex justify-between gap-4"><span>{s.label} <span className="text-sm text-zinc-500">({minutes(s.duration)})</span>{vipBadge(s)}</span><span>{brl(linePrice(s))}</span></li>)}</ul>
              </div>
            )}
            {family && (
              <div>
                <p className="text-zinc-500">Crianças <span className="text-sm">· {[ANY, ...free.kids].find((b) => b.id === kidsBarberId)?.name} · das {time} às {slot?.kidsEndTime ?? endTime}</span></p>
                <ul className="mt-1 space-y-1 pl-4"><li className="flex justify-between gap-4"><span>{kidsLine.label} <span className="text-sm text-zinc-500">({minutes(kidsLine.duration)})</span></span><span>{brl(kidsTotal)}</span></li></ul>
              </div>
            )}
            {!family && <CouponField value={coupon} onChange={setCoupon} preview={(code) => appointmentApi.couponPreview({ code, serviceIds })} />}
            <p className="border-t border-amber-900/30 pt-2 text-lg"><span className="text-zinc-500">Total:</span> {(discount || couponOn) && <span className="text-zinc-500 line-through">{brl(fullTotal)}</span>} <span className="font-semibold text-gold">{brl(couponOn ? coupon.total : total)}</span> <span className="text-sm text-zinc-500">(pague na barbearia)</span></p>
            {discountNote}
            {vipNote && <p>{vipNote}</p>}
            {vipLate && <p>{vipLate}</p>}
            {error && (
              <div role="alert" className="text-sm text-red-400">
                <p>{error}</p>
                <button className="mt-1 underline hover:text-gold" onClick={() => { setError(''); go('Data e hora'); }}>Escolher outro horário</button>
              </div>
            )}
            <button className="btn-gold mt-2 w-full" onClick={confirm} disabled={submitting}>{submitting ? <><Spinner />Confirmando...</> : 'Confirmar agendamento'}</button>
          </div>
        )}
      </div>

      {step > 0 && !submitting && <button className="mt-6 flex items-center gap-1 text-sm text-zinc-400 hover:text-gold" onClick={() => { setError(''); setStep(step - 1); }}><ChevronLeft className="h-4 w-4" />Voltar</button>}
    </div>
  );
}
