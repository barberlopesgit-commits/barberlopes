import { useState } from 'react';
import { Lock, Unlock, X, UserX, MessageCircle, Plus } from 'lucide-react';
import Modal from '../ui/Modal';
import { Spinner } from '../ui/Spinner';
import { errorMessage } from '../../services/api';

const STATUS = {
  confirmed: ['Confirmado', 'text-gold border-gold/50'],
  completed: ['Concluído', 'text-green-400 border-green-500/50'],
  no_show: ['Faltou', 'text-red-400 border-red-500/50'],
};
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const waClient = (phone, text) => `https://wa.me/55${(phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

// Linha do tempo do dia: atendimentos, bloqueios e os períodos livres entre eles (com duração real de cada serviço).
function timeline({ appointments, blocks, hours }) {
  const items = [
    ...appointments.map((a) => ({ kind: 'appt', start: toMin(a.time), end: toMin(a.endTime), a })),
    ...blocks.map((b) => ({ kind: 'block', start: toMin(b.start), end: toMin(b.end), b })),
  ];
  // intervalos: o da barbearia e, se tiver, o do próprio barbeiro
  for (const br of hours?.breaks ?? (hours?.breakStart ? [{ start: hours.breakStart, end: hours.breakEnd }] : [])) items.push({ kind: 'break', start: toMin(br.start), end: toMin(br.end) });
  items.sort((x, y) => x.start - y.start);
  if (!hours?.open) return items;
  const out = [];
  let cursor = toMin(hours.openTime);
  for (const it of items) {
    if (it.start > cursor) out.push({ kind: 'free', start: cursor, end: it.start });
    out.push(it);
    cursor = Math.max(cursor, it.end);
  }
  const close = toMin(hours.closeTime);
  if (close > cursor) out.push({ kind: 'free', start: cursor, end: close });
  return out;
}

// Bloqueio com precisão de 5 min, para encostar no fim exato de um atendimento (ex.: 11:10 às 12:00).
const BLOCK_STEP = 5;
function BlockModal({ open, onClose, hours, onSave, initial }) {
  const times = [];
  if (hours?.open) for (let m = toMin(hours.openTime); m <= toMin(hours.closeTime); m += BLOCK_STEP) times.push(fromMin(m));
  const [form, setForm] = useState({ start: '', end: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastInitial, setLastInitial] = useState(null);
  if (open && initial !== lastInitial) { // preenche ao abrir a partir de um período livre
    setLastInitial(initial);
    setForm({ start: initial?.start ?? times[0] ?? '', end: initial?.end ?? times[1] ?? '', reason: '' });
    setError('');
  }
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (toMin(form.end) <= toMin(form.start)) { setError('O fim precisa ser depois do início.'); return; }
    setBusy(true); setError('');
    try { await onSave({ start: form.start, end: form.end, reason: form.reason.trim() || 'Horário bloqueado' }); onClose(); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <Modal open={open} onClose={() => { setLastInitial(null); onClose(); }} title="Bloquear horário" busy={busy}
      footer={<>
        <button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="block-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Bloquear'}</button>
      </>}>
      <form id="block-form" onSubmit={submit} className="space-y-4">
        <p className="text-sm text-zinc-400">Clientes não conseguem marcar nesse intervalo. Agendamentos existentes não são afetados.</p>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="bs">Início</label>
            <select id="bs" className="input" value={form.start} onChange={set('start')}>{times.slice(0, -1).map((t) => <option key={t}>{t}</option>)}</select></div>
          <div><label className="label" htmlFor="be">Fim</label>
            <select id="be" className="input" value={form.end} onChange={set('end')}>{times.slice(1).map((t) => <option key={t}>{t}</option>)}</select></div>
        </div>
        <div><label className="label" htmlFor="br">Motivo (opcional)</label><input id="br" className="input" maxLength={80} value={form.reason} onChange={set('reason')} placeholder="Ex.: médico, folga" /></div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function DayAgenda({ data, user, shopName, busyKey, act, onCancel, actions }) {
  const [blocking, setBlocking] = useState(null); // null fechado | { start, end } pré-preenchido
  const { hours } = data;
  const busy = (k) => busyKey === k;

  if (!hours?.open) {
    return <div className="panel text-zinc-400">{hours?.reason === 'Folga do barbeiro' ? 'Você não trabalha neste dia (folga no seu horário semanal)' : `Barbearia fechada neste dia${hours?.reason && hours.reason !== 'Fechado' ? ` (${hours.reason})` : ''}`}.{data.appointments.length > 0 && ' Ainda assim há atendimentos marcados:'}
      {data.appointments.map((a) => <p key={a.id} className="mt-2 text-zinc-200">{a.time} · {a.clientName} · {a.serviceName}</p>)}
    </div>;
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-400">
          Seu expediente {hours.openTime} às {hours.closeTime}{(hours.breaks ?? []).map((b) => ` · intervalo ${b.start} às ${b.end}`).join('')}{hours.reason ? ` · ${hours.reason}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-outline !px-3 !py-2 text-sm" onClick={() => setBlocking({})}><Plus className="h-4 w-4" />Bloquear horário</button>
          {/* Folga: bloqueia o dia inteiro (com cliente marcado o sistema não deixa; cancele antes) */}
          <button className="btn-outline !px-3 !py-2 text-sm" disabled={!!busyKey} onClick={() => window.confirm('Tirar folga neste dia? Você some do agendamento do site neste dia.') && act('dayoff', actions.dayOff, 'Folga registrada. Para desfazer, remova o bloqueio do dia.')}>{busy('dayoff') ? <Spinner /> : <Lock className="h-4 w-4" />}Folga neste dia</button>
        </div>
      </div>
      <ul className="space-y-2">
        {timeline(data).map((it) => {
          const range = <span className="w-28 shrink-0 font-serif text-lg text-gold">{fromMin(it.start)}<span className="text-sm text-zinc-500"> – {fromMin(it.end)}</span></span>;
          if (it.kind === 'free') return (
            <li key={`f${it.start}`} className="flex flex-wrap items-center gap-4 rounded-xl border border-dashed border-zinc-800 px-5 py-2">
              {range}<p className="flex-1 text-sm text-zinc-500">Livre</p>
              <button className="flex items-center gap-1 text-sm text-zinc-400 transition-colors hover:text-gold" onClick={() => setBlocking({ start: fromMin(it.start), end: fromMin(it.end) })}><Lock className="h-4 w-4" />Bloquear</button>
            </li>
          );
          if (it.kind === 'break') return (
            <li key={`i${it.start}`} className="flex items-center gap-4 rounded-xl border border-zinc-800 bg-zinc-900/50 px-5 py-2">{range}<p className="text-sm text-zinc-500">Intervalo</p></li>
          );
          if (it.kind === 'block') { const b = it.b; return (
            <li key={b.id} className="panel flex flex-wrap items-center gap-4 !py-3">
              {range}
              <p className="flex flex-1 items-center gap-2 text-zinc-400"><Lock className="h-4 w-4" />{b.reason || 'Horário bloqueado'}</p>
              <button className="btn-outline !px-3 !py-2 text-sm" disabled={!!busyKey} onClick={() => act(`unblock-${b.id}`, () => actions.removeBlock(b.id), `Horário ${b.start} às ${b.end} liberado.`)}>{busy(`unblock-${b.id}`) ? <Spinner /> : <Unlock className="h-4 w-4" />}Liberar</button>
            </li>
          ); }
          const a = it.a;
          return (
            <li key={a.id} className="panel flex flex-wrap items-center gap-4 !py-3">
              {range}
              <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">{a.clientName} <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs ${STATUS[a.status]?.[1]}`}>{STATUS[a.status]?.[0]}</span>{a.bookedBy && <span className="ml-2 text-xs text-zinc-500">· recepção ({a.bookedBy})</span>}</p>
                  <p className="text-sm text-zinc-400">{a.serviceName} · {a.duration} min{a.googleSynced ? ' · na sua Google Agenda' : ''}</p>
                  {a.vip && <p className="text-xs text-gold">★ {a.vip.plan}{a.vip.coveredServices.length ? `: cobre ${a.vip.coveredServices.join(', ')} (até a cota do mês)` : ''}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.clientPhone && <a className="btn-outline !px-3 !py-2 text-sm" target="_blank" rel="noreferrer" href={waClient(a.clientPhone, `Olá, ${a.clientName}! Aqui é o ${user.name} da ${shopName}. Seu horário: ${a.time}.`)}><MessageCircle className="h-4 w-4" />Cliente</a>}
                  {a.status === 'confirmed' && (
                    <>
                      <button className="btn-outline !px-3 !py-2 text-sm" disabled={!!busyKey} onClick={() => act(`noshow-${a.id}`, () => actions.setStatus(a.id, 'no_show'), 'Falta registrada.')}>{busy(`noshow-${a.id}`) ? <Spinner /> : <UserX className="h-4 w-4" />}Faltou</button>
                      <button className="btn-outline !px-3 !py-2 text-sm" disabled={!!busyKey} onClick={() => onCancel(a)}><X className="h-4 w-4" />Cancelar</button>
                    </>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <BlockModal open={!!blocking} initial={blocking} onClose={() => setBlocking(null)} hours={hours} onSave={actions.addBlock} />
    </>
  );
}
