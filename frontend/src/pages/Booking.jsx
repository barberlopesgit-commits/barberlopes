import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, CalendarPlus, MessageCircle, CheckCircle2 } from 'lucide-react';
import { SERVICES, BARBERS } from '../data/shop';
import { useAuth } from '../context/AuthContext';
import { appointmentApi } from '../services/api';
import { buildCalendarEvent, googleCalendarUrl, whatsappLink, formatDateBR, toISODate } from '../services/calendar';

const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const STEPS = ['Serviço', 'Barbeiro', 'Data e hora', 'Confirmar'];

const Option = ({ selected, onClick, children }) => (
  <button onClick={onClick} className={`w-full rounded-xl border p-4 text-left transition-all duration-300 ${selected ? 'border-gold bg-gold/10' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'}`}>{children}</button>
);

export default function Booking() {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [serviceId, setServiceId] = useState(null);
  const [barberId, setBarberId] = useState(null);
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');

  const service = SERVICES.find((s) => s.id === serviceId);
  const barber = BARBERS.find((b) => b.id === barberId);

  const dates = useMemo(() => {
    const out = [];
    for (let i = 0; out.length < 12; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      if (d.getDay() !== 0) out.push(d); // domingo fechado
    }
    return out;
  }, []);

  useEffect(() => {
    if (!date || !barberId) return;
    setLoadingSlots(true); setTime(null);
    appointmentApi.availability({ date, barberId }).then(setSlots).finally(() => setLoadingSlots(false));
  }, [date, barberId]);

  const isPast = (t) => {
    if (date !== toISODate(new Date())) return false;
    return Number(t.split(':')[0]) <= new Date().getHours();
  };

  const confirm = async () => {
    setSubmitting(true); setError('');
    try {
      const calendarEvent = buildCalendarEvent({ clientName: user.name, serviceName: service.name, barberName: barber.name, date, time, duration: service.duration });
      const appt = await appointmentApi.create({ serviceId, barberId, date, time, calendarEvent, clientName: user.name, clientPhone: user.phone });
      setDone({ appt, calendarEvent });
    } catch (err) {
      setError(err.response?.data?.message || 'Não foi possível confirmar. Escolha outro horário e tente de novo.');
    } finally { setSubmitting(false); }
  };

  if (done) {
    const { appt, calendarEvent } = done;
    const msg = `Olá! Agendei ${appt.serviceName} com ${appt.barberName} para ${formatDateBR(appt.date)} às ${appt.time}. Nome: ${user.name}.`;
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <CheckCircle2 className="mx-auto h-16 w-16 text-gold" />
        <h1 className="mt-4 text-3xl font-bold">Horário confirmado</h1>
        <p className="mt-2 capitalize text-zinc-300">{appt.serviceName} com {appt.barberName}<br />{formatDateBR(appt.date)} às {appt.time}</p>
        <p className="mt-2 text-sm text-zinc-500">Você receberá um lembrete no celular no dia do atendimento.</p>
        <div className="mt-8 flex flex-col gap-3">
          <a className="btn-gold" target="_blank" rel="noreferrer" href={googleCalendarUrl(calendarEvent)}><CalendarPlus className="h-5 w-5" />Adicionar ao Google Agenda</a>
          <a className="btn-outline" target="_blank" rel="noreferrer" href={whatsappLink(msg)}><MessageCircle className="h-5 w-5" />Avisar no WhatsApp</a>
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
          <li key={s} className={`flex-1 border-t-2 pt-2 ${i <= step ? 'border-gold text-gold' : 'border-zinc-800 text-zinc-600'}`}>{s}</li>
        ))}
      </ol>

      <div className="mt-8 space-y-3">
        {step === 0 && SERVICES.map((s) => (
          <Option key={s.id} selected={serviceId === s.id} onClick={() => { setServiceId(s.id); setStep(1); }}>
            <div className="flex justify-between gap-4"><div><p className="font-semibold">{s.name}</p><p className="text-sm text-zinc-400">{s.description} · {s.duration} min</p></div><span className="font-serif text-xl text-gold">{brl(s.price)}</span></div>
          </Option>
        ))}

        {step === 1 && BARBERS.map((b) => (
          <Option key={b.id} selected={barberId === b.id} onClick={() => { setBarberId(b.id); setDate(null); setTime(null); setStep(2); }}>
            <p className="font-semibold">{b.name}</p><p className="text-sm text-zinc-400">{b.role}</p>
          </Option>
        ))}

        {step === 2 && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {dates.map((d) => {
                const iso = toISODate(d);
                return (
                  <button key={iso} onClick={() => setDate(iso)} className={`min-w-[4.5rem] rounded-xl border px-3 py-3 transition-all duration-300 ${date === iso ? 'border-gold bg-gold text-zinc-950' : 'border-amber-900/30 bg-stone-900/60 hover:border-gold/60'}`}>
                    <span className="block text-xs">{d.toLocaleDateString('pt-BR', { weekday: 'short' })}</span>
                    <span className="block text-xl font-semibold">{d.getDate()}</span>
                    <span className="block text-xs">{d.toLocaleDateString('pt-BR', { month: 'short' })}</span>
                  </button>
                );
              })}
            </div>
            {date && (loadingSlots ? <p className="text-zinc-500">Buscando horários...</p> : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map(({ time: t, available }) => {
                  const off = !available || isPast(t);
                  return <button key={t} disabled={off} onClick={() => setTime(t)} className={`rounded-md border py-3 transition-all duration-300 ${time === t ? 'border-gold bg-gold font-semibold text-zinc-950' : 'border-zinc-700 hover:border-gold'} disabled:cursor-not-allowed disabled:text-zinc-700 disabled:line-through disabled:hover:border-zinc-700`}>{t}</button>;
                })}
              </div>
            ))}
            <button className="btn-gold mt-4" disabled={!date || !time} onClick={() => setStep(3)}>Continuar</button>
          </>
        )}

        {step === 3 && (
          <div className="panel space-y-2">
            <p><span className="text-zinc-500">Cliente:</span> {user.name}</p>
            <p><span className="text-zinc-500">Serviço:</span> {service.name} ({service.duration} min)</p>
            <p><span className="text-zinc-500">Barbeiro:</span> {barber.name}</p>
            <p className="capitalize"><span className="text-zinc-500">Quando:</span> {formatDateBR(date)} às {time}</p>
            <p><span className="text-zinc-500">Valor:</span> {brl(service.price)} (pague na barbearia)</p>
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <button className="btn-gold mt-4 w-full" onClick={confirm} disabled={submitting}>{submitting ? 'Confirmando...' : 'Confirmar agendamento'}</button>
          </div>
        )}
      </div>

      {step > 0 && <button className="mt-6 flex items-center gap-1 text-sm text-zinc-400 hover:text-gold" onClick={() => setStep(step - 1)}><ChevronLeft className="h-4 w-4" />Voltar</button>}
    </div>
  );
}
