import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

// <dialog> nativo: foco preso dentro do modal, Esc fecha e o fundo fica inerte, sem dependências.
// Enquanto `busy`, não fecha (evita perder um envio em andamento).
export default function Modal({ open, onClose, title, children, footer, busy = false, size = 'max-w-lg' }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const requestClose = () => { if (!busy) onClose?.(); };

  return (
    <dialog ref={ref} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); requestClose(); }}
      onClick={(e) => { if (e.target === ref.current) requestClose(); }} // clique fora fecha
      className={`w-[calc(100%-2rem)] ${size} rounded-xl border border-amber-900/40 bg-zinc-950 p-0 text-zinc-200 shadow-2xl backdrop:bg-black/70`}>
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-amber-900/30 px-5 py-4">
            <h2 id={titleId} className="text-xl font-bold">{title}</h2>
            <button type="button" onClick={requestClose} disabled={busy} aria-label="Fechar" className="-m-2 rounded-md p-2 text-zinc-400 transition-colors hover:text-gold disabled:opacity-40">
              <X className="h-5 w-5" />
            </button>
          </header>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-amber-900/30 px-5 py-4">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
