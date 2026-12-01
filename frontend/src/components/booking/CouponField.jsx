import { useState } from 'react';
import { TicketPercent, X } from 'lucide-react';
import { errorMessage } from '../../services/api';
import { brl } from '../../services/calendar';
import { Spinner } from '../ui/Spinner';

// "Tem cupom?": confere o código no servidor e mostra quanto fica. O servidor confere de novo ao agendar.
// value: prévia aplicada ({ code, discount, total, applies, message? }) ou null.
export default function CouponField({ preview, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { onChange(await preview(code.trim())); setOpen(false); setCode(''); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };

  if (value) return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 rounded-full border border-gold/50 bg-gold/10 px-2.5 py-0.5 font-semibold text-gold"><TicketPercent className="h-4 w-4" />{value.code}</span>
        {value.applies ? <span className="text-green-400">− {brl(value.discount)}</span> : <span className="text-zinc-500 line-through">− {brl(value.discount)}</span>}
        <button type="button" className="inline-flex items-center gap-1 text-zinc-400 hover:text-gold" onClick={() => onChange(null)}><X className="h-4 w-4" />Remover</button>
      </p>
      {value.message && <p className="text-xs text-amber-300">{value.message}</p>}
    </div>
  );

  if (!open) return <button type="button" className="inline-flex items-center gap-1 text-sm text-gold hover:underline" onClick={() => setOpen(true)}><TicketPercent className="h-4 w-4" />Tem cupom?</button>;

  return (
    <form onSubmit={apply} className="space-y-1">
      <div className="flex gap-2">
        <input className="input !py-2 uppercase" placeholder="Código do cupom" aria-label="Código do cupom" maxLength={30} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
        <button className="btn-outline !py-2" disabled={!code.trim() || busy}>{busy ? <Spinner /> : 'Aplicar'}</button>
        <button type="button" className="text-sm text-zinc-400 hover:text-gold" onClick={() => { setOpen(false); setError(''); }}>Cancelar</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </form>
  );
}
