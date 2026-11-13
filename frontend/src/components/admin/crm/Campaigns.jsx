import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, Send, X } from 'lucide-react';
import { crmApi, errorMessage } from '../../../services/api';
import { brl } from '../../../services/calendar';
import { useToast } from '../../../context/ToastContext';
import ConfirmDialog from '../../ui/ConfirmDialog';
import { ErrorBlock, LoadingBlock, Spinner } from '../../ui/Spinner';

const STATUS = { sending: ['Enviando', 'text-gold'], paused: ['Pausada', 'text-amber-300'], done: ['Concluída', 'text-green-400'], cancelled: ['Cancelada', 'text-zinc-500'] };
const brDate = (iso) => new Date(iso).toLocaleDateString('pt-BR');
const empty = { name: '', segment: 'inactive', message: '', discountPct: '0', discountDays: '7' };

// Limite de envios por dia: protege o número do WhatsApp (a Meta começa com 250 pessoas por dia, somando os avisos).
function DailyLimit({ settings, onSaved }) {
  const toast = useToast();
  const [value, setValue] = useState(String(settings.dailyLimit));
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { onSaved(await crmApi.saveSettings({ dailyLimit: Number(value) })); toast.success('Limite salvo.'); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="panel flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Envio seguro</p>
        <p className="text-sm text-zinc-400">As campanhas saem das 9h às 20h, poucas mensagens por minuto, até o limite do dia; o que sobrar continua no dia seguinte. Limites altos aumentam o risco de bloqueio do número. Na API oficial da Meta, o limite inicial é de 250 pessoas por dia, somando confirmações e lembretes.</p>
      </div>
      <div><label className="label" htmlFor="crm-limit">Mensagens por dia</label><input id="crm-limit" type="number" min={1} max={500} required className="input !w-28 !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} /></div>
      <button className="btn-outline !py-2" disabled={busy}>Salvar</button>
    </form>
  );
}

function NewCampaign({ settings, segments, days, onCreated }) {
  const toast = useToast();
  const [form, setForm] = useState(empty);
  const [confirming, setConfirming] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const seg = segments.find((s) => s.id === form.segment);
  const pct = Number(form.discountPct) || 0;
  const text = `${form.message.trim() || '(sua mensagem)'}${pct ? ` Você ganhou ${pct}% de desconto no próximo agendamento até dd/mm, aplicado sozinho no site.` : ''}`;
  const preview = settings.template.replace('{{1}}', 'Ana').replace('{{2}}', text).replace('{{3}}', settings.link);
  const submit = (e) => { e.preventDefault(); setConfirming(true); };
  const create = async () => {
    await crmApi.createCampaign({ name: form.name.trim(), segment: form.segment, days, message: form.message.trim(), discountPct: pct, discountDays: Number(form.discountDays) || 7 });
    toast.success('Campanha criada. O envio começa em instantes.');
    setForm(empty);
    onCreated();
  };
  return (
    <form onSubmit={submit} className="panel space-y-4">
      <h4 className="font-semibold">Nova campanha</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="cp-name">Nome (só para você)</label><input id="cp-name" required maxLength={80} className="input" value={form.name} onChange={set('name')} placeholder="Ex.: Volta com 15% - novembro" /></div>
        <div><label className="label" htmlFor="cp-seg">Público</label>
          <select id="cp-seg" className="input" value={form.segment} onChange={set('segment')}>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.label}{s.id === 'inactive' ? ` (${days} dias)` : ''} · {s.reachable} recebem</option>)}
          </select></div>
      </div>
      <div><label className="label" htmlFor="cp-msg">Mensagem</label>
        <textarea id="cp-msg" required rows={3} maxLength={settings.maxText} className="input" value={form.message} onChange={set('message')} placeholder="Ex.: Sentimos sua falta! Que tal renovar o visual esta semana?" />
        <p className="mt-1 text-xs text-zinc-500">{form.message.length}/{settings.maxText}. A saudação com o nome, o link para agendar e como deixar de receber entram sozinhos.</p></div>
      <div className="flex flex-wrap gap-3">
        <div><label className="label" htmlFor="cp-pct">Desconto (%)</label><input id="cp-pct" type="number" min={0} max={50} className="input !w-28" value={form.discountPct} onChange={set('discountPct')} /></div>
        {pct > 0 && <div><label className="label" htmlFor="cp-days">Vale por (dias)</label><input id="cp-days" type="number" min={1} max={30} className="input !w-28" value={form.discountDays} onChange={set('discountDays')} /></div>}
      </div>
      <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-sm"><p className="label">Prévia</p><p className="whitespace-pre-wrap text-zinc-200">{preview}</p></div>
      <button className="btn-gold" disabled={!seg?.reachable}><Send className="h-4 w-4" />Criar e enviar</button>
      {!seg?.reachable && <p className="text-sm text-zinc-500">Ninguém deste público pode receber agora.</p>}
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={create} title="Enviar esta campanha?" confirmLabel="Sim, enviar" cancelLabel="Revisar"
        message={`${seg?.reachable ?? 0} pessoa(s) do público "${seg?.label ?? ''}" vão receber pelo WhatsApp, até ${settings.dailyLimit} por dia, das 9h às 20h. Dá para pausar ou cancelar depois.`} />
    </form>
  );
}

function CampaignCard({ c, onChange }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const act = async (action) => {
    setBusy(action);
    try { await crmApi.campaignAction(c.id, action); onChange(); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(''); }
  };
  const [label, cls] = STATUS[c.status];
  const done = c.sent + c.failed + c.skipped;
  return (
    <li className="panel space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="font-semibold">{c.name} <span className={`ml-2 text-xs ${cls}`}>{label}</span></p>
          <p className="text-xs text-zinc-500">{c.segmentLabel}{c.segmentDays ? ` (${c.segmentDays} dias)` : ''} · criada em {brDate(c.createdAt)}{c.discountPct ? ` · ${c.discountPct}% por ${c.discountDays} dias` : ''}</p></div>
        <div className="flex gap-2">
          {c.status === 'sending' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act('pause')}>{busy === 'pause' ? <Spinner /> : <Pause className="h-4 w-4" />}Pausar</button>}
          {c.status === 'paused' && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act('resume')}>{busy === 'resume' ? <Spinner /> : <Play className="h-4 w-4" />}Retomar</button>}
          {['sending', 'paused'].includes(c.status) && <button className="btn-outline !px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => act('cancel')}>{busy === 'cancel' ? <Spinner /> : <X className="h-4 w-4" />}Cancelar</button>}
        </div>
      </div>
      <p className="text-sm text-zinc-300">“{c.message}”</p>
      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true"><div className="h-full bg-gold" style={{ width: `${c.total ? (done / c.total) * 100 : 0}%` }} /></div>
      <p className="text-sm text-zinc-400">{c.sent} enviadas de {c.total}{c.pending ? ` · ${c.pending} na fila` : ''}{c.failed ? ` · ${c.failed} falharam` : ''}{c.skipped ? ` · ${c.skipped} puladas` : ''}</p>
      <div className="grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-md bg-zinc-900 p-2"><p className="font-serif text-xl text-zinc-50">{c.returned}</p><p className="text-xs text-zinc-400">voltaram a agendar</p></div>
        <div className="rounded-md bg-zinc-900 p-2"><p className="font-serif text-xl text-zinc-50">{brl(c.revenue)}</p><p className="text-xs text-zinc-400">em atendimentos concluídos</p></div>
        <div className="rounded-md bg-zinc-900 p-2"><p className="font-serif text-xl text-zinc-50">{c.discountUsed}</p><p className="text-xs text-zinc-400">usaram o desconto</p></div>
      </div>
      <p className="text-xs text-zinc-500">Conta quem agendou em até {c.resultDays} dias depois de receber a mensagem.</p>
    </li>
  );
}

export default function Campaigns({ days }) {
  const [settings, setSettings] = useState(null);
  const [segments, setSegments] = useState([]);
  const [list, setList] = useState(null);
  const [state, setState] = useState('loading');
  const load = useCallback(() => {
    Promise.all([crmApi.settings(), crmApi.segments(days), crmApi.campaigns()])
      .then(([s, seg, l]) => { setSettings(s); setSegments(seg); setList(l); setState('ready'); }).catch(() => setState('error'));
  }, [days]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { // atualiza o andamento enquanto houver envio
    if (!list?.some((c) => c.status === 'sending')) return undefined;
    const t = setInterval(() => crmApi.campaigns().then(setList).catch(() => {}), 30000);
    return () => clearInterval(t);
  }, [list]);

  return (
    <section className="space-y-3" aria-labelledby="crm-camp">
      <div><h3 id="crm-camp" className="text-lg font-semibold">Campanhas</h3><p className="text-sm text-zinc-400">Mensagem pelo WhatsApp para um público, com desconto opcional aplicado sozinho no site.</p></div>
      {state === 'loading' && <LoadingBlock lines={3} />}
      {state === 'error' && <ErrorBlock message="Não foi possível carregar as campanhas." onRetry={load} />}
      {state === 'ready' && (
        <>
          <DailyLimit settings={settings} onSaved={setSettings} />
          <NewCampaign settings={settings} segments={segments} days={days} onCreated={load} />
          {!list.length ? <p className="text-sm text-zinc-500">Nenhuma campanha ainda.</p> : <ul className="space-y-3">{list.map((c) => <CampaignCard key={c.id} c={c} onChange={load} />)}</ul>}
        </>
      )}
    </section>
  );
}
