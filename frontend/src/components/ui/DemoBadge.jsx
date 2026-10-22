// Dados de demonstração (npm run demo:data) têm id começando com "demo-": o site marca como exemplo.
export const isDemo = (id) => typeof id === 'string' && id.startsWith('demo-');

export default function DemoBadge({ id, className = '' }) {
  if (!isDemo(id)) return null;
  return <span className={`rounded-full border border-sky-500/60 bg-zinc-950/80 px-2 py-0.5 text-xs font-medium text-sky-300 ${className}`} title="Item de demonstração, não é real">Exemplo</span>;
}
