import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarDays, CheckCircle2, Clock, ExternalLink, MapPin, RefreshCw } from 'lucide-react';
import { errorMessage, registrationsApi } from '../services/api';
import { brl, formatDateBR } from '../services/calendar';
import { useToast } from '../context/ToastContext';
import { PAYMENT_METHOD } from '../components/store/orderStatus';
import { RegistrationBadge } from '../components/events/registrationStatus';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import PixBox from '../components/store/PixBox';
import { ErrorBlock, LoadingBlock, Spinner } from '../components/ui/Spinner';

const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// Inscrição em evento: pagamento (Pix no site ou cartão no Asaas) e situação real, lida do servidor.
export default function Registration() {
  const { id } = useParams();
  const toast = useToast();
  const [reg, setReg] = useState(null);
  const [state, setState] = useState('loading');
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [now, setNow] = useState(Date.now());
  const prev = useRef(null);

  const apply = useCallback((r) => {
    if (prev.current === 'pending_payment' && r.status === 'confirmed') toast.success('Pagamento confirmado! Inscrição garantida.');
    prev.current = r.status; setReg(r); setState('ready');
  }, [toast]);
  const load = useCallback(() => registrationsApi.get(id).then(apply).catch(() => setState('error')), [id, apply]);
  const fetchPix = useCallback(() => registrationsApi.pix(id), [id]);
  const onStale = useCallback((data) => { if (!data?.registration) return false; apply(data.registration); return true; }, [apply]);
  useEffect(() => { load(); }, [load]);
  // Enquanto aguarda: relógio do prazo e consulta automática ao servidor (que pergunta ao Asaas) a cada 15 s.
  useEffect(() => {
    if (reg?.status !== 'pending_payment') return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => { registrationsApi.refresh(id).then(apply).catch(() => {}); }, 15000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [reg?.status, id, apply]);

  const check = async () => {
    setChecking(true);
    try { const r = await registrationsApi.refresh(id); apply(r); if (r.status === 'pending_payment') toast.error('Ainda não recebemos a confirmação. Se já pagou, aguarde alguns instantes.'); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setChecking(false); }
  };

  if (state === 'loading') return <div className="mx-auto max-w-2xl px-4 py-10"><LoadingBlock label="Carregando inscrição..." lines={3} /></div>;
  if (state === 'error') return <div className="mx-auto max-w-2xl px-4 py-10"><ErrorBlock message="Inscrição não encontrada." onRetry={load} /></div>;

  const pending = reg.status === 'pending_payment';
  const left = reg.expiresAt ? new Date(reg.expiresAt).getTime() - now : 0;
  const ev = reg.event;
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Inscrição #{reg.number}</h1>
        <RegistrationBadge status={reg.status} />
      </div>
      <p className="mt-1 text-sm text-zinc-500">Feita em {new Date(reg.createdAt).toLocaleString('pt-BR')}</p>

      {pending && (
        <div className="panel mt-6 space-y-4 border-gold/50">
          <p className="flex items-center gap-2 text-gold" aria-live="polite"><Clock className="h-5 w-5" />{left > 0 ? `Pague em até ${mmss(left)} para garantir a vaga.` : 'Prazo encerrado. Verificando...'}</p>
          <section aria-labelledby="pay-pix" className="rounded-lg border border-zinc-800 p-4">
            <h2 id="pay-pix" className="mb-3 text-lg font-semibold">Pagar com Pix</h2>
            <PixBox fetchPix={fetchPix} onStale={onStale} />
          </section>
          {reg.payment?.invoiceUrl && (
            <section aria-labelledby="pay-card" className="rounded-lg border border-zinc-800 p-4">
              <h2 id="pay-card" className="mb-1 text-lg font-semibold">Pagar com cartão ou outra forma</h2>
              <p className="mb-3 text-sm text-zinc-400">Abre a página segura do Asaas, com as formas disponíveis (ex.: cartão de crédito ou débito). Os dados do cartão não passam pelo nosso site.</p>
              <a className="btn-outline w-full" href={reg.payment.invoiceUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-5 w-5" />Abrir página de pagamento</a>
            </section>
          )}
          <button className="btn-outline w-full" onClick={check} disabled={checking}>{checking ? <><Spinner />Verificando...</> : <><RefreshCw className="h-4 w-4" />Já paguei, verificar</>}</button>
          <p className="text-xs text-zinc-500">A confirmação é feita pelo nosso servidor junto ao Asaas; esta página atualiza sozinha.</p>
        </div>
      )}
      {reg.status === 'confirmed' && <p className="panel mt-6 flex items-center gap-2 border-green-700/50 text-green-400"><CheckCircle2 className="h-5 w-5" />Inscrição confirmada! Te esperamos no evento.</p>}
      {['expired', 'cancelled'].includes(reg.status) && <p className="panel mt-6 text-zinc-400">Esta inscrição foi {reg.status === 'expired' ? 'encerrada porque o prazo de pagamento acabou' : 'cancelada'}. Nada foi cobrado e a vaga foi liberada.</p>}
      {reg.status === 'payment_review' && <p className="panel mt-6 text-amber-300">Recebemos seu pagamento, mas precisamos conferir a inscrição. A barbearia vai entrar em contato.</p>}
      {reg.status === 'refunded' && <p className="panel mt-6 text-zinc-300">O pagamento desta inscrição foi estornado.</p>}

      <div className="panel mt-6 space-y-2 text-sm">
        <p className="text-lg font-semibold">{ev.title}</p>
        {ev.date && <p className="flex items-center gap-2 text-zinc-300"><CalendarDays className="h-4 w-4 text-gold" />{formatDateBR(ev.date)}, {ev.startTime}{ev.endTime ? ` às ${ev.endTime}` : ''}</p>}
        {ev.location && <p className="flex items-center gap-2 text-zinc-300"><MapPin className="h-4 w-4 text-gold" />{ev.location}</p>}
        <p className="border-t border-amber-900/30 pt-2">Participante: {reg.participantName}{reg.artistName && ` (${reg.artistName})`}</p>
        <p className="flex justify-between"><span>Valor</span><span className="font-semibold text-gold">{reg.amount > 0 ? brl(reg.amount) : 'Gratuita'}</span></p>
        {reg.payment && reg.payment.method !== 'UNDEFINED' && <p className="text-xs text-zinc-500">Forma de pagamento: {PAYMENT_METHOD[reg.payment.method] ?? reg.payment.method}</p>}
      </div>
      {(pending || (reg.status === 'confirmed' && reg.amount === 0)) && <button className="mt-4 py-1 text-sm text-zinc-500 hover:text-red-400" onClick={() => setCancelling(true)}>Cancelar inscrição</button>}
      <p className="mt-6 flex gap-4 text-sm"><Link to="/dashboard" state={{ tab: 'registrations' }} className="py-1 text-zinc-400 hover:text-gold">Minhas inscrições</Link><Link to="/eventos" className="py-1 text-zinc-400 hover:text-gold">Ver eventos</Link></p>
      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger title="Cancelar inscrição?" confirmLabel="Sim, cancelar" cancelLabel="Manter"
        message={pending ? 'A cobrança é cancelada e a vaga fica livre para outra pessoa.' : 'A vaga fica livre para outra pessoa.'}
        onConfirm={async () => { apply(await registrationsApi.cancel(reg.id)); toast.success('Inscrição cancelada.'); }} />
    </div>
  );
}

// Lista do cliente (aba em "Minha conta").
export function RegistrationsList() {
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const load = useCallback(() => { setState('loading'); registrationsApi.list().then((l) => { setList(l); setState('ready'); }).catch(() => setState('error')); }, []);
  useEffect(() => { load(); }, [load]);
  if (state === 'loading') return <LoadingBlock label="Carregando inscrições..." lines={2} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar suas inscrições." onRetry={load} />;
  if (!list.length) return <div className="panel"><p className="text-zinc-400">Você ainda não se inscreveu em eventos.</p><Link to="/eventos" className="btn-gold mt-4">Ver eventos</Link></div>;
  return (
    <ul className="space-y-3">
      {list.map((r) => (
        <li key={r.id}>
          <Link to={`/inscricoes/${r.id}`} className="panel flex flex-wrap items-center justify-between gap-3 !py-3 transition-colors hover:border-gold/60">
            <div>
              <p className="font-semibold">{r.event.title} <span className="ml-2"><RegistrationBadge status={r.status} /></span></p>
              <p className="text-sm text-zinc-400">Inscrição #{r.number}{r.event.date ? ` · ${formatDateBR(r.event.date)}, ${r.event.startTime}` : ''}</p>
            </div>
            <span className="font-serif text-lg text-gold">{r.amount > 0 ? brl(r.amount) : 'Gratuita'}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
