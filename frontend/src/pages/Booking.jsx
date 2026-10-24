import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, CalendarPlus, MessageCircle, CheckCircle2, Check, Clock, CalendarSearch } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { closedReason, useShop } from '../context/ShopContext';
import { appointmentApi, errorMessage } from '../services/api';
import { buildCalendarEvent, googleCalendarUrl, whatsappLink, formatDateBR, toISODate, brl } from '../services/calendar';
import { ErrorBlock, LoadingBlock, Skeleton, Spinner } from '../components/ui/Spinner';

const STEPS = ['Serviços', 'Barbeiro', 'Data e hora', 'Confirmar'];
const ANY = { id: 'any', name: 'Sem preferência', role: 'Primeiro disponível' };
const MAX_SERVICES = 5; // mesmo limite do backend
const PERIODS = [['Manhã', (t) => t < '12:00'], ['Tarde', (t) => t >= '12:00' && t < '18:00'], ['Noite', (t) => t >= '18:00']];
const minutes = (n) => (n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? String(n % 60).padStart(2, '0') : ''}` : `${n} min`);

const Option = ({ selected, onClick, children, role = 'button', ...rest }) => (
  <button type="button" onClick={onClick} {...rest} className={`w-full rounded-xl border p-4 text-left transition-all duration-300 ${selected ? 'border-gold bg-gold/10' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'} disabled:cursor-not-allowed disabled:opacity-40`} role={role}>{children}</button>
);

export default function Booking() {
  const { user } = useAuth();
  const { shop, services, barbers: realBarbers, status, reload } = useShop();
  const [step, setStep] = useState(0);
  const [serviceIds, setServiceIds] = useState([]);
  const [barberId, setBarberId] = useState(null);
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [slots, setSlots] = useState([]);
  const [slotsState, setSlotsState] = useState('idle'); // idle | loading | ready | error
  const [suggestion, setSuggestion] = useState(null); // próximo horário livre quando o dia não tem vaga: { state, slot }
  const wantedTime = useRef(null); // horário a selecionar quando a lista do dia sugerido chegar
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');

  const barbers = useMemo(() => [ANY, ...realBarbers], [realBarbers]);
  const chosen = serviceIds.map((id) => services.find((s) => s.id === id)).filter(Boolean);
  const total = chosen.reduce((s, x) => s + x.price, 0);
  const duration = chosen.reduce((s, x) => s + x.duration, 0);
  const barber = barbers.find((b) => b.id === barberId);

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

  const serviceKey = serviceIds.join(',');
  const loadSlots = useCallback(() => {
    if (!date || !barberId || !serviceKey) return;
    setSlotsState('loading'); setTime(null); setSuggestion(null);
    // A lista vem pronta do servidor: só inícios em que o atendimento inteiro cabe, cada um com o término previsto.
    appointmentApi.availability({ date, barberId, serviceIds: serviceKey.split(',') })
      .then((s) => {
        setSlots(s); setSlotsState('ready');
        if (s.some((x) => x.time === wantedTime.current)) setTime(wantedTime.current);
        wantedTime.current = null;
      })
      .catch(() => setSlotsState('error'));
  }, [date, barberId, serviceKey]);
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const findNext = () => {
    setSuggestion({ state: 'loading' });
    appointmentApi.nextAvailable({ barberId, serviceIds: serviceKey.split(',') })
      .then((slot) => setSuggestion({ state: 'ready', slot }))
      .catch(() => setSuggestion({ state: 'error' }));
  };
  const pickSuggestion = ({ date: d, time: t }) => { wantedTime.current = t; if (d === date) loadSlots(); else setDate(d); };

  const confirm = async () => {
    if (submitting) return;
    setSubmitting(true); setError('');
    try {
      setDone(await appointmentApi.create({ serviceIds, barberId, date, time }));
    } catch (err) {
      setError(errorMessage(err, 'Não foi possível confirmar. Escolha outro horário e tente de novo.'));
      if (err.response?.status === 409) loadSlots(); // horário foi ocupado: atualiza a lista
    } finally { setSubmitting(false); }
  };

  if (done) {
    const calendarEvent = buildCalendarEvent({ clientName: user.name, serviceName: done.serviceName, barberName: done.barberName, date: done.date, time: done.time, duration: done.duration, location: shop?.address });
    const msg = `Olá! Agendei ${done.serviceName} com ${done.barberName} para ${formatDateBR(done.date)} às ${done.time}. Nome: ${user.name}.`;
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto h-16 w-16 text-gold" />
        <h1 className="mt-4 text-3xl font-bold">Horário confirmado</h1>
        <p className="mt-2 text-zinc-300">{done.serviceName} com {done.barberName}</p>
        <p className="text-zinc-300">{formatDateBR(done.date)}, das {done.time} às {done.endTime}</p>
        <p className="mt-1 text-zinc-400">Total: {brl(done.price)} (pague na barbearia)</p>
        <p className="mt-2 text-sm text-zinc-500">{user.phone ? 'Você receberá a confirmação e um lembrete no WhatsApp.' : 'Cadastre seu celular no perfil para receber lembretes no WhatsApp.'}</p>
        <div className="mt-8 flex flex-col gap-3">
          <a className="btn-gold" target="_blank" rel="noreferrer" href={googleCalendarUrl(calendarEvent, shop?.timezone)}><CalendarPlus className="h-5 w-5" />Adicionar ao Google Agenda</a>
          {shop?.whatsapp && <a className="btn-outline" target="_blank" rel="noreferrer" href={whatsappLink(shop.whatsapp, msg)}><MessageCircle className="h-5 w-5" />Avisar no WhatsApp</a>}
          <Link to="/dashboard" className="text-sm text-zinc-400 hover:text-gold">Ver meus agendamentos</Link>
        </div>
      </div>
    );
  }

  const available = slots;
  const endTime = slots.find((s) => s.time === time)?.endTime;
  const summary = chosen.length > 0 && (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-zinc-400">
      <span>{chosen.map((s) => s.name).join(' + ')}</span>
      <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{minutes(duration)}</span>
      <span className="font-semibold text-gold">{brl(total)}</span>
    </p>
  );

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

        {status === 'ready' && step === 0 && (
          <>
            <p className="text-sm text-zinc-400">Escolha um ou mais serviços (até {MAX_SERVICES}). Eles são feitos em sequência pelo mesmo barbeiro.</p>
            <div className="space-y-3" role="group" aria-label="Serviços">
              {services.map((s) => {
                const on = serviceIds.includes(s.id);
                return (
                  <Option key={s.id} selected={on} role="checkbox" aria-checked={on} onClick={() => toggleService(s.id)} disabled={!on && serviceIds.length >= MAX_SERVICES}>
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <span className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${on ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-600'}`}>{on && <Check className="h-4 w-4" />}</span>
                        <div><p className="font-semibold">{s.name}</p><p className="text-sm text-zinc-400">{s.description ? `${s.description} · ` : ''}{minutes(s.duration)}</p></div>
                      </div>
                      <span className="font-serif text-xl text-gold">{brl(s.price)}</span>
                    </div>
                  </Option>
                );
              })}
            </div>
            <div className="sticky bottom-4 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-zinc-950/95 p-4 shadow-xl">
              {chosen.length ? summary : <p className="text-sm text-zinc-500">Nenhum serviço escolhido.</p>}
              <button className="btn-gold !py-2" disabled={!chosen.length} onClick={() => setStep(1)}>Continuar</button>
            </div>
          </>
        )}

        {status === 'ready' && step === 1 && barbers.map((b) => (
          <Option key={b.id} selected={barberId === b.id} onClick={() => { setBarberId(b.id); setDate(null); setTime(null); setSlots([]); setSlotsState('idle'); setStep(2); }}>
            <p className="font-semibold">{b.name}</p>{b.role && <p className="text-sm text-zinc-400">{b.role}</p>}
          </Option>
        ))}

        {step === 2 && (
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
            {slotsState === 'ready' && (available.length ? (
              <div className="space-y-4">
                {PERIODS.map(([label, test]) => {
                  const list = available.filter((s) => test(s.time));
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
                <p className="text-xs text-zinc-500">Só aparecem os horários em que cabe o atendimento completo ({minutes(duration)}), sem encostar em outro cliente.</p>
              </div>
            ) : (
              <div className="panel space-y-3">
                <p className="text-zinc-300">Nenhum horário livre neste dia para {minutes(duration)} de atendimento{barber && barberId !== 'any' ? ` com ${barber.name}` : ''}.</p>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-outline !py-2" onClick={findNext} disabled={suggestion?.state === 'loading'}>
                    {suggestion?.state === 'loading' ? <><Spinner />Procurando...</> : <><CalendarSearch className="h-4 w-4" />Ver o próximo horário livre</>}
                  </button>
                  {barberId !== 'any' && <button className="btn-outline !py-2" onClick={() => setStep(1)}>Trocar de barbeiro</button>}
                </div>
                {suggestion?.state === 'error' && <p className="text-sm text-red-400">Não foi possível procurar agora. Tente outro dia.</p>}
                {suggestion?.state === 'ready' && (suggestion.slot ? (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Próximo livre: <strong>{formatDateBR(suggestion.slot.date)}</strong>, das {suggestion.slot.time} às {suggestion.slot.endTime}{barberId === 'any' ? ` (com ${suggestion.slot.barberName})` : ''}.</span>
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
                  <div><dt className="text-zinc-500">Término previsto</dt><dd className="text-lg font-semibold text-gold">{endTime}</dd></div>
                  <div><dt className="text-zinc-500">Duração estimada</dt><dd className="text-lg">{minutes(duration)}</dd></div>
                  <div className="col-span-2 sm:col-span-1"><dt className="text-zinc-500">Serviços</dt><dd>{chosen.map((x) => x.name).join(' + ')}</dd></div>
                </dl>
              </div>
            )}
            <button className="btn-gold mt-4" disabled={!date || !time} onClick={() => setStep(3)}>Continuar</button>
          </>
        )}

        {step === 3 && chosen.length > 0 && barber && (
          <div className="panel space-y-2">
            <p><span className="text-zinc-500">Cliente:</span> {user.name}</p>
            <div>
              <p className="text-zinc-500">Serviços:</p>
              <ul className="mt-1 space-y-1 pl-4">
                {chosen.map((s) => <li key={s.id} className="flex justify-between gap-4"><span>{s.name} <span className="text-sm text-zinc-500">({minutes(s.duration)})</span></span><span>{brl(s.price)}</span></li>)}
              </ul>
            </div>
            <p><span className="text-zinc-500">Barbeiro:</span> {barber.name}</p>
            <p><span className="text-zinc-500">Quando:</span> {formatDateBR(date)}, das {time} às {endTime} <span className="text-zinc-500">({minutes(duration)})</span></p>
            <p className="border-t border-amber-900/30 pt-2 text-lg"><span className="text-zinc-500">Total:</span> <span className="font-semibold text-gold">{brl(total)}</span> <span className="text-sm text-zinc-500">(pague na barbearia)</span></p>
            {error && (
              <div role="alert" className="text-sm text-red-400">
                <p>{error}</p>
                <button className="mt-1 underline hover:text-gold" onClick={() => { setError(''); setStep(2); }}>Escolher outro horário</button>
              </div>
            )}
            <button className="btn-gold mt-4 w-full" onClick={confirm} disabled={submitting}>{submitting ? <><Spinner />Confirmando...</> : 'Confirmar agendamento'}</button>
          </div>
        )}
      </div>

      {step > 0 && !submitting && <button className="mt-6 flex items-center gap-1 text-sm text-zinc-400 hover:text-gold" onClick={() => { setError(''); setStep(step - 1); }}><ChevronLeft className="h-4 w-4" />Voltar</button>}
    </div>
  );
}
