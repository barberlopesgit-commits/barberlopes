import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';

const ToastContext = createContext(null);
export const useToast = () => useContext(ToastContext);

// Avisos curtos de sucesso/erro. Chame só DEPOIS que o backend confirmar a operação.
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const dismiss = useCallback((id) => setItems((xs) => xs.filter((t) => t.id !== id)), []);
  const push = useCallback((type, message) => {
    const id = `${Date.now()}-${Math.random()}`;
    setItems((xs) => [...xs.slice(-3), { id, type, message }]);
    setTimeout(() => dismiss(id), type === 'error' ? 7000 : 4000);
  }, [dismiss]);
  const api = useMemo(() => ({ success: (m) => push('success', m), error: (m) => push('error', m) }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-4 right-24 z-[60] flex flex-col items-start gap-2 sm:right-auto" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} role={t.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex max-w-sm items-start gap-3 rounded-lg border bg-zinc-900 px-4 py-3 text-sm shadow-xl ${t.type === 'error' ? 'border-red-700/60' : 'border-green-700/60'}`}>
            {t.type === 'error' ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />}
            <p className="flex-1 text-zinc-100">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="Fechar aviso" className="text-zinc-500 hover:text-zinc-200"><X className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
