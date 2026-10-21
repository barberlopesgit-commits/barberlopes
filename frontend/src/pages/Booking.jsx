import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, CalendarPlus, MessageCircle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useShop } from '../context/ShopContext';
import { appointmentApi, errorMessage } from '../services/api';
import { buildCalendarEvent, googleCalendarUrl, whatsappLink, formatDateBR, toISODate, brl } from '../services/calendar';
import { ErrorBlock, LoadingBlock, Skeleton, Spinner } from '../components/ui/Spinner';

const STEPS = ['Serviço', 'Barbeiro', 'Data e hora', 'Confirmar'];
const ANY = { id: 'any', name: 'Sem preferência', role: 'Primeiro disponível' };

const Option = ({ selected, onClick, children }) => (
  <button onClick={onClick} className={`w-full rounded-xl border p-4 text-left transition-all duration-300 ${selected ? 'border-gold bg-gold/10' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'}`}>{children}</button>
);

export default function Booking() {
  const { user } = useAuth();
  const { shop, services, barbers: realBarbers, status, reload } = useShop();
  const [step, setStep] = useState(0);
  const [serviceId, setServiceId] = useState(null);
  const [barberId, setBarberId] = useState(null);
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [slots, setSlots] = useState([]);
  const [slotsState, setSlotsState] = useState('idle'); // idle | loading | ready | error
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');

  const barbers = useMemo(() => [ANY, ...realBarbers], [realBarbers]);
  const service = services.find((s) => s.id === serviceId);
  const barber = barbers.find((b) => b.id === barberId);

  // Dias dentro da janela de agendamento do servidor, sem os dias em que a barbearia fecha.
  const dates = useMemo(() => {
    if (!shop) return [];
    const out = [];
    for (let i = 0; i <= shop.bookingWindowDays; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      if (!shop.closedWeekdays.includes(d.getDay())) out.push(d);
    }
    return out;
  }, [shop]);

  const loadSlots = useCallback(() => {
    if (!date || !barberId) return;
    setSlotsState('loading'); setTime(null);
    appointmentApi.availability({ date, barberId })
      .then((s) => { setSlots(s); setSlotsState('ready'); })
      .catch(() => setSlotsState('error'));
  }, [date, barberId]);
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const confirm = async () => {
    if (submitting) return;
    setSubmitting(true); setError('');
    try {
      const appt = await appointmentApi.create({ serviceId, barberId, date, time });
      setDone(appt);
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
        <p className="mt-2 capitalize text-zinc-300">{done.serviceName} com {done.barberName}<br />{formatDateBR(done.date)} às {done.time}</p>
        <p className="mt-2 text-sm text-zinc-500">{user.phone ? 'Você receberá a confirmação e um lembrete no WhatsApp.' : 'Cadastre seu celular no perfil para receber lembretes no WhatsApp.'}</p>
        <div className="mt-8 flex flex-col gap-3">
          <a className="btn-gold" target="_blank" rel="noreferrer" href={googleCalendarUrl(calendarEvent, shop?.timezone)}><CalendarPlus className="h-5 w-5" />Adicionar ao Google Agenda</a>
          {shop?.whatsapp && <a className="btn-outline" target="_blank" rel="noreferrer" href={whatsappLink(shop.whatsapp, msg)}><MessageCircle className="h-5 w-5" />Avisar no WhatsApp</a>}
          <Link to="/dashboard" className="text-sm text-zinc-400 hover:text-gold">Ver meus agendamentos</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-bold">Agende seu horário</h1>
      <ol className="mt-6 flex gap-2 text-sm">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={`flex-1 border-t-2 pt-2 ${i <= step ? 'border-gold text-gold' : 'border-zinc-800 text-zinc-600'}`}>{s}</li>
        ))}
      </ol>

      <div className="mt-8 space-y-3">
        {status === 'loading' && <LoadingBlock label="Carregando serviços..." lines={4} />}
        {status === 'error' && <ErrorBlock message="Não foi possível carregar os serviços e barbeiros." onRetry={reload} />}

        {status === 'ready' && step === 0 && services.map((s) => (
          <Option key={s.id} selected={serviceId === s.id} onClick={() => { setServiceId(s.id); setStep(1); }}>
            <div className="flex justify-between gap-4"><div><p className="font-semibold">{s.name}</p><p className="text-sm text-zinc-400">{s.description ? `${s.description} · ` : ''}{s.duration} min</p></div><span className="font-serif text-xl text-gold">{brl(s.price)}</span></div>
          </Option>
        ))}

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
              <div role="status" className="grid grid-cols-3 gap-2 sm:grid-cols-4"><span className="sr-only">Buscando horários...</span>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
            )}
            {slotsState === 'error' && <ErrorBlock message="Não foi possível buscar os horários." onRetry={loadSlots} />}
            {slotsState === 'ready' && (slots.some((s) => s.available) ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map(({ time: t, available }) => (
                  <button key={t} disabled={!available} onClick={() => setTime(t)} aria-pressed={time === t} className={`rounded-md border py-3 transition-all duration-300 ${time === t ? 'border-gold bg-gold font-semibold text-zinc-950' : 'border-zinc-700 hover:border-gold'} disabled:cursor-not-allowed disabled:text-zinc-700 disabled:line-through disabled:hover:border-zinc-700`}>{t}</button>
                ))}
              </div>
            ) : <p className="text-zinc-400">Nenhum horário livre neste dia. Tente outro dia{barberId !== 'any' ? ' ou outro barbeiro' : ''}.</p>)}
            <button className="btn-gold mt-4" disabled={!date || !time} onClick={() => setStep(3)}>Continuar</button>
          </>
        )}

        {step === 3 && service && barber && (
          <div className="panel space-y-2">
            <p><span className="text-zinc-500">Cliente:</span> {user.name}</p>
            <p><span className="text-zinc-500">Serviço:</span> {service.name} ({service.duration} min)</p>
            <p><span className="text-zinc-500">Barbeiro:</span> {barber.name}</p>
            <p className="capitalize"><span className="text-zinc-500">Quando:</span> {formatDateBR(date)} às {time}</p>
            <p><span className="text-zinc-500">Valor:</span> {brl(service.price)} (pague na barbearia)</p>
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
