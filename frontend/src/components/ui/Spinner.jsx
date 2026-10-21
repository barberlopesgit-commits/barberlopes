import { Loader2 } from 'lucide-react';

export function Spinner({ className = 'h-4 w-4' }) {
  return <Loader2 className={`animate-spin ${className}`} aria-hidden="true" />;
}

// Bloco cinza pulsante no lugar do conteúdo que ainda está carregando.
export function Skeleton({ className = 'h-4 w-full' }) {
  return <div className={`animate-pulse rounded-md bg-zinc-800/80 ${className}`} aria-hidden="true" />;
}

export function LoadingBlock({ label = 'Carregando...', lines = 3 }) {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}
    </div>
  );
}

export function ErrorBlock({ message = 'Não foi possível carregar.', onRetry }) {
  return (
    <div role="alert" className="panel flex flex-wrap items-center justify-between gap-3 border-red-900/50">
      <p className="text-red-300">{message}</p>
      {onRetry && <button className="btn-outline !py-2" onClick={onRetry}>Tentar de novo</button>}
    </div>
  );
}
