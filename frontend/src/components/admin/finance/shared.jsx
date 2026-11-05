import { brl, toISODate } from '../../../services/calendar';

export const ACTIVITIES = { barbershop: 'Barbearia', vip: 'Plano VIP', store: 'Loja', events: 'Eventos', other: 'Outros' };
export const METHODS = { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito', DEBIT_CARD: 'Cartão de débito', CASH: 'Dinheiro', TRANSFER: 'Transferência', BOLETO: 'Boleto', OTHER: 'Outro' };
export const ENTRY_STATUS = { pending: 'Pendente', settled: 'Liquidado', cancelled: 'Cancelado' };
export const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
// Valor com sinal explícito (o lucro negativo não depende só da cor).
export const signed = (v) => (v < 0 ? `− ${brl(-v)}` : brl(v));

const pad = (n) => String(n).padStart(2, '0');
export function presetRange(preset) {
  const d = new Date();
  // Mês inteiro (até o último dia): o "Previsto" já mostra os agendamentos que faltam no mês, sem precisar filtrar.
  if (preset === 'month') return { from: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`, to: toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
  if (preset === 'last-month') {
    const first = new Date(d.getFullYear(), d.getMonth() - 1, 1), last = new Date(d.getFullYear(), d.getMonth(), 0);
    return { from: toISODate(first), to: toISODate(last) };
  }
  if (preset === '30d') { const s = new Date(d); s.setDate(s.getDate() - 29); return { from: toISODate(s), to: toISODate(d) }; }
  if (preset === 'year') return { from: `${d.getFullYear()}-01-01`, to: toISODate(d) };
  return null;
}

// Filtro de período em uma linha (acima dos números), igual em todas as abas do financeiro.
export function PeriodFilter({ value, onChange, children }) {
  const presets = [['month', 'Este mês'], ['last-month', 'Mês passado'], ['30d', 'Últimos 30 dias'], ['year', 'Este ano']];
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Período">
        {presets.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={value.preset === id} onClick={() => onChange({ preset: id, ...presetRange(id) })}
            className={`rounded-full border px-3 py-1.5 text-sm ${value.preset === id ? 'border-gold bg-gold text-zinc-950' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>{label}</button>
        ))}
      </div>
      <div><label className="label" htmlFor="pf-from">De</label><input id="pf-from" type="date" className="input !py-1.5" value={value.from} max={value.to} onChange={(e) => onChange({ ...value, preset: 'custom', from: e.target.value })} /></div>
      <div><label className="label" htmlFor="pf-to">Até</label><input id="pf-to" type="date" className="input !py-1.5" value={value.to} min={value.from} onChange={(e) => onChange({ ...value, preset: 'custom', to: e.target.value })} /></div>
      {children}
    </div>
  );
}

// Indicador: rótulo, número grande (cor de texto) e uma linha de contexto.
export function Kpi({ label, value, hint, emphasis = false }) {
  return (
    <div className={`panel ${emphasis ? 'border-gold/50' : ''}`}>
      <p className="text-sm text-zinc-400">{label}</p>
      <p className="mt-1 font-serif text-2xl text-zinc-50">{value}</p>
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}
