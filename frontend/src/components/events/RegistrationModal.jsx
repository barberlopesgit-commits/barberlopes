import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, CheckCircle2, Clock, MapPin, QrCode, Ticket, Users } from 'lucide-react';
import { errorMessage, registrationsApi } from '../../services/api';
import { brl, formatDateBR } from '../../services/calendar';
import { useAuth } from '../../context/AuthContext';
import { useContent } from '../../context/ContentContext';
import Modal from '../ui/Modal';
import DemoBadge from '../ui/DemoBadge';
import { LoadingBlock, Spinner } from '../ui/Spinner';
import InPerson, { useOnlinePayments } from '../InPerson';

const maskCpf = (v) => v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const maskPhone = (v) => v.replace(/\D/g, '').slice(0, 11).replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d)(\d{4})$/, '$1-$2');
const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const spotsText = (e) => (e.capacity == null ? null : e.spotsLeft > 0 ? `${e.spotsLeft} de ${e.capacity} vagas` : 'Vagas esgotadas');
export const feeText = (e) => (e.fee > 0 ? brl(e.fee) : 'Gratuita');

function EventFacts({ e, spots = true }) {
  return (
    <ul className="space-y-1.5 text-sm text-zinc-300">
      <li className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-gold" aria-hidden="true" />{formatDateBR(e.date)}</li>
      <li className="flex items-center gap-2"><Clock className="h-4 w-4 text-gold" aria-hidden="true" />{e.startTime}{e.endTime ? ` às ${e.endTime}` : ''}</li>
      <li className="flex items-center gap-2"><MapPin className="h-4 w-4 text-gold" aria-hidden="true" />{e.location}</li>
      <li className="flex items-center gap-2"><Ticket className="h-4 w-4 text-gold" aria-hidden="true" />Inscrição: {feeText(e)}</li>
      {spots && spotsText(e) && <li className="flex items-center gap-2"><Users className="h-4 w-4 text-gold" aria-hidden="true" />{spotsText(e)}</li>}
    </ul>
  );
}

// Detalhes do evento + inscrição em etapas: dados -> resumo e pagamento -> resultado.
// O valor e as vagas são conferidos no servidor; a confirmação do pagamento só vem do Asaas.
export default function RegistrationModal({ event: e, onClose }) {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const { events } = useContent();
  const [step, setStep] = useState('details');
  const [form, setForm] = useState({ participantName: user?.name ?? '', artistName: '', phone: maskPhone(user?.phone?.replace(/^55/, '') ?? ''), notes: '', cpf: '' });
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const key = useMemo(newKey, []); // mesma tentativa = mesma inscrição, mesmo com clique duplo ou conexão instável
  const paid = e.fee > 0;
  const online = useOnlinePayments();
  const inPerson = paid && !online; // evento pago sem pagamento online: inscrição na barbearia
  const canRegister = e.registration === 'open' && !inPerson;

  useEffect(() => {
    if (step !== 'summary' || info) return;
    registrationsApi.info(e.id).then(setInfo).catch((err) => setError(errorMessage(err)));
  }, [step, info, e.id]);

  const set = (k, mask) => (ev) => setForm({ ...form, [k]: mask ? mask(ev.target.value) : ev.target.value });
  const toSummary = (ev) => {
    ev.preventDefault();
    if (form.participantName.trim().split(/\s+/).length < 2) { setError('Informe o nome completo (nome e sobrenome).'); return; }
    if (form.phone.replace(/\D/g, '').length < 10) { setError('Informe o celular com DDD.'); return; }
    setError(''); setStep('summary');
  };
  const submit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await registrationsApi.register(e.id, { ...form, idempotencyKey: key, cpf: info?.needsCpf ? form.cpf : undefined });
      events.reload(); // vagas restantes atualizadas nos cards
      if (r.status === 'pending_payment') { onClose(); navigate(`/inscricoes/${r.id}`); return; }
      setDone(r); setStep('done');
    } catch (err) {
      const existing = err.response?.data?.registration;
      if (existing) { onClose(); navigate(`/inscricoes/${existing.id}`); return; } // já inscrito: mostra a inscrição
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  // Cada etapa com os próprios botões (key): se o React reaproveitasse o mesmo <button>, o clique em
  // "Quero me inscrever" terminaria num botão já trocado para submit e pularia o formulário.
  const footer = {
    details: <>
      <button key="close" type="button" className="btn-outline !py-2" onClick={onClose}>Fechar</button>
      {canRegister && (isAuthenticated
        ? <button key="go-form" type="button" className="btn-gold !py-2" onClick={() => setStep('form')}>Quero me inscrever</button>
        : <Link to="/login" state={{ from: '/eventos' }} className="btn-gold !py-2" onClick={onClose}>Entrar para se inscrever</Link>)}
    </>,
    form: <>
      <button key="back-details" type="button" className="btn-outline !py-2" onClick={() => { setError(''); setStep('details'); }}>Voltar</button>
      <button key="submit-form" type="submit" form="reg-form" className="btn-gold !py-2">Continuar</button>
    </>,
    summary: <>
      <button key="back-form" type="button" className="btn-outline !py-2" onClick={() => { setError(''); setStep('form'); }} disabled={busy}>Corrigir dados</button>
      <button key="submit-confirm" type="submit" form="reg-confirm" className="btn-gold !py-2" disabled={busy || !info || (paid && !info.paymentsEnabled)}>
        {busy ? <><Spinner />Enviando...</> : paid ? 'Confirmar e ir para o pagamento' : 'Confirmar inscrição'}
      </button>
    </>,
    done: <button key="done" type="button" className="btn-gold !py-2" onClick={onClose}>Fechar</button>,
  }[step];

  return (
    <Modal open onClose={onClose} title={step === 'done' ? 'Inscrição confirmada' : e.title} busy={busy} size="max-w-xl" footer={footer}>
      {step === 'details' && (
        <div className="space-y-4">
          <DemoBadge id={e.id} />
          {e.poster && <img src={e.poster.url} alt={`Cartaz: ${e.title}`} className="max-h-72 w-full rounded-lg object-cover" />}
          <EventFacts e={e} />
          {e.lineup.length > 0 && <div><p className="text-xs uppercase tracking-wide text-zinc-500">Atrações</p><p className="text-sm">{e.lineup.join(' · ')}</p></div>}
          {e.description && <p className="whitespace-pre-line text-sm text-zinc-400">{e.description}</p>}
          {e.registration === 'full' && <p className="rounded-lg border border-zinc-700 p-3 text-sm text-zinc-300">As vagas deste evento acabaram.</p>}
          {e.registration === 'closed' && <p className="rounded-lg border border-zinc-700 p-3 text-sm text-zinc-300">{e.registrationOpen ? 'As inscrições para este evento estão encerradas.' : 'Este evento não tem inscrição pelo site.'}</p>}
          {canRegister && !isAuthenticated && <p className="text-sm text-zinc-400">Para se inscrever, entre na sua conta ou crie uma. Leva menos de um minuto.</p>}
          {inPerson && e.registration === 'open' && <InPerson text="Inscrição e pagamento direto na barbearia." whatsappMessage={`Olá! Quero me inscrever no evento ${e.title}.`} />}
        </div>
      )}

      {step === 'form' && (
        <form id="reg-form" onSubmit={toSummary} className="space-y-4" noValidate>
          <div><label className="label" htmlFor="rg-name">Nome completo</label><input id="rg-name" className="input" required maxLength={80} autoComplete="name" value={form.participantName} onChange={set('participantName')} /></div>
          <div><label className="label" htmlFor="rg-artist">Nome artístico / de MC (opcional)</label><input id="rg-artist" className="input" maxLength={40} value={form.artistName} onChange={set('artistName')} placeholder="Ex.: MC Imperial" /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="rg-email">E-mail</label><input id="rg-email" className="input" value={user.email} readOnly aria-describedby="rg-email-hint" /><p id="rg-email-hint" className="mt-1 text-xs text-zinc-500">O da sua conta.</p></div>
            <div><label className="label" htmlFor="rg-phone">Celular (WhatsApp)</label><input id="rg-phone" className="input" required inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone', maskPhone)} placeholder="(11) 99999-9999" /></div>
          </div>
          <div><label className="label" htmlFor="rg-notes">Observações (opcional)</label><textarea id="rg-notes" className="input" rows={2} maxLength={300} value={form.notes} onChange={set('notes')} /></div>
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        </form>
      )}

      {step === 'summary' && (
        <form id="reg-confirm" onSubmit={submit} className="space-y-4">
          <section aria-labelledby="rg-sum" className="rounded-lg border border-zinc-800 p-4">
            <h3 id="rg-sum" className="mb-3 font-semibold">Resumo da inscrição</h3>
            <EventFacts e={e} />
            <dl className="mt-3 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 border-t border-zinc-800 pt-3 text-sm">
              <dt className="text-zinc-500">Participante</dt><dd>{form.participantName}{form.artistName && ` (${form.artistName})`}</dd>
              <dt className="text-zinc-500">Celular</dt><dd>{form.phone}</dd>
              {form.notes && <><dt className="text-zinc-500">Observações</dt><dd>{form.notes}</dd></>}
            </dl>
            <p className="mt-3 flex justify-between border-t border-zinc-800 pt-3"><span>Valor a pagar</span><strong className="font-serif text-xl text-gold">{feeText(e)}</strong></p>
          </section>
          {!info && !error && <LoadingBlock lines={1} label="Conferindo..." />}
          {info && paid && !info.paymentsEnabled && <p role="alert" className="text-sm text-amber-300">Pagamentos online indisponíveis no momento. Tente mais tarde ou fale com a barbearia.</p>}
          {info && paid && info.paymentsEnabled && (
            <>
              <div className="rounded-lg border border-zinc-800 p-4 text-sm">
                <p className="mb-2 font-semibold">Pagamento</p>
                <p className="flex items-center gap-2 text-zinc-300"><QrCode className="h-4 w-4 text-gold" aria-hidden="true" />Pix: QR Code ou copia e cola, aqui no site.</p>
                <p className="mt-2 text-xs text-zinc-500">A vaga fica reservada por alguns minutos enquanto aguarda o pagamento.</p>
              </div>
              {info.needsCpf && (
                <div><label className="label" htmlFor="rg-cpf">CPF (exigido pelo meio de pagamento)</label>
                  <input id="rg-cpf" className="input" inputMode="numeric" autoComplete="off" required value={form.cpf} onChange={set('cpf', maskCpf)} placeholder="000.000.000-00" /></div>
              )}
            </>
          )}
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        </form>
      )}

      {step === 'done' && done && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-green-400"><CheckCircle2 className="h-5 w-5" aria-hidden="true" />Inscrição #{done.number} confirmada!</p>
          <EventFacts e={e} spots={false} />
          <p className="text-sm text-zinc-400">Suas inscrições ficam em{' '}<Link to="/dashboard" state={{ tab: 'registrations' }} className="text-gold hover:underline" onClick={onClose}>Minha conta</Link>.</p>
        </div>
      )}
    </Modal>
  );
}
