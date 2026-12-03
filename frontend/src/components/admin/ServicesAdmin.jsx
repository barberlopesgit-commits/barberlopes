import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, Pencil, Plus } from 'lucide-react';
import { adminManageApi, errorMessage } from '../../services/api';
import { brl } from '../../services/calendar';
import { useToast } from '../../context/ToastContext';
import { useShop } from '../../context/ShopContext';
import Modal from '../ui/Modal';
import { ErrorBlock, LoadingBlock, Spinner } from '../ui/Spinner';
import { formatPrice, parsePrice } from './MenuManager';

function ServiceModal({ service, all, onClose, onSaved }) {
  const [form, setForm] = useState({ name: service?.name ?? '', description: service?.description ?? '', price: service ? formatPrice(service.price) : '', duration: service?.duration ?? 30, active: service?.active ?? true, kids: service?.kids ?? false, includes: service?.includes ?? [] });
  const parts = all.filter((x) => x.id !== service?.id && !x.includes?.length && !x.kids); // um combo junta serviços simples
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault(); if (busy) return;
    const price = parsePrice(form.price);
    if (!Number.isFinite(price) || price < 0) { setError('Informe um preço válido, ex.: 50,00.'); return; }
    setBusy(true); setError('');
    try {
      const data = { name: form.name.trim(), description: form.description.trim(), price, duration: Number(form.duration), active: form.active, kids: form.kids, includes: form.includes };
      onSaved(service ? await adminManageApi.updateService(service.id, data) : await adminManageApi.createService(data), !!service);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={service ? 'Editar serviço' : 'Novo serviço'} busy={busy}
      footer={<><button type="button" className="btn-outline !py-2" onClick={onClose} disabled={busy}>Voltar</button>
        <button type="submit" form="svc-form" className="btn-gold !py-2" disabled={busy}>{busy ? <><Spinner />Salvando...</> : 'Salvar'}</button></>}>
      <form id="svc-form" onSubmit={save} className="space-y-4">
        <div><label className="label" htmlFor="sv-name">Nome</label><input id="sv-name" className="input" required minLength={2} maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div><label className="label" htmlFor="sv-desc">Descrição</label><input id="sv-desc" className="input" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
        <div className="grid grid-cols-2 gap-4">
          <div><label className="label" htmlFor="sv-price">Preço (R$)</label><input id="sv-price" className="input" inputMode="decimal" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
          <div><label className="label" htmlFor="sv-dur">Duração</label>
            <select id="sv-dur" className="input" value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })}>
              {Array.from({ length: 48 }, (_, i) => (i + 1) * 5).map((m) => <option key={m} value={m}>{m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`}</option>)}
            </select></div>
        </div>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={form.kids} onChange={(e) => setForm({ ...form, kids: e.target.checked })} /><span>Corte infantil <span className="block text-sm text-zinc-400">O cliente escolhe quantas crianças (até 5). Preço e duração são por criança, e só os barbeiros marcados como corta infantil atendem.</span></span></label>
        <fieldset>
          <legend className="label">É um combo? Marque os serviços que ele junta (opcional)</legend>
          <div className="flex flex-wrap gap-3">{parts.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.includes.includes(p.id)}
              onChange={(e) => setForm({ ...form, includes: e.target.checked ? [...form.includes, p.id] : form.includes.filter((x) => x !== p.id) })} />{p.name}</label>
          ))}</div>
          <p className="mt-1 text-xs text-zinc-500">Ex.: “Cabelo e barba” junta Corte de cabelo + Barba. Um plano VIP com o combo cobre cada parte sozinha também (só o corte, ou só a barba).</p>
        </fieldset>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Disponível para agendamento</label>
        {service && <p className="text-xs text-zinc-500">Novo preço e duração valem para os próximos agendamentos. Os já marcados mantêm o valor da reserva.</p>}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}

export default function ServicesAdmin() {
  const toast = useToast();
  const { reload: reloadShop } = useShop();
  const [list, setList] = useState([]);
  const [state, setState] = useState('loading');
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => adminManageApi.services().then((l) => { setList(l); setState('ready'); }).catch(() => setState('error')), []);
  useEffect(() => { load(); }, [load]);
  const after = () => { load(); reloadShop(); }; // site e agendamento usam a lista nova na hora
  const move = async (i, d) => {
    if (busy) return;
    const ids = list.map((s) => s.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    setBusy(true);
    try { await adminManageApi.orderServices(ids); after(); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  if (state === 'loading') return <LoadingBlock lines={4} />;
  if (state === 'error') return <ErrorBlock message="Não foi possível carregar os serviços." onRetry={load} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold">Serviços</h2><p className="mt-1 text-sm text-zinc-400">Preço, duração e ordem em que aparecem no site e no agendamento.</p></div>
        <button className="btn-gold !py-2" onClick={() => setModal({})}><Plus className="h-4 w-4" />Novo serviço</button>
      </div>
      <ul className="space-y-2">
        {list.map((s, i) => (
          <li key={s.id} className={`panel flex flex-wrap items-center gap-3 !py-3 ${s.active ? '' : 'opacity-60'}`}>
            <div className="min-w-0 flex-1"><p className="font-semibold">{s.name}{s.kids && <span className="ml-2 rounded-full border border-sky-400/50 px-2 py-0.5 text-xs font-normal text-sky-300">Infantil</span>}{!s.active && <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-zinc-500"><EyeOff className="h-3 w-3" />indisponível</span>}</p>
              <p className="text-sm text-zinc-400">{brl(s.price)} · {s.duration} min{s.description ? ` · ${s.description}` : ''}</p></div>
            <div className="flex gap-2">
              <button className="btn-outline !px-2 !py-1.5" disabled={i === 0 || busy} onClick={() => move(i, -1)} aria-label={`Subir ${s.name}`}><ArrowUp className="h-4 w-4" /></button>
              <button className="btn-outline !px-2 !py-1.5" disabled={i === list.length - 1 || busy} onClick={() => move(i, 1)} aria-label={`Descer ${s.name}`}><ArrowDown className="h-4 w-4" /></button>
              <button className="btn-outline !px-3 !py-1.5 text-sm" onClick={() => setModal(s)}><Pencil className="h-4 w-4" />Editar</button>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-zinc-500">Serviços não são excluídos (fazem parte do histórico de atendimentos e comissões): desmarque “disponível” para tirá-los do site.</p>
      {modal && <ServiceModal service={modal.id ? modal : null} all={list} onClose={() => setModal(null)} onSaved={(_, ed) => { setModal(null); toast.success(ed ? 'Serviço atualizado.' : 'Serviço criado.'); after(); }} />}
    </div>
  );
}
