// Rótulos das situações do VIP (cliente e admin).
export const SUB_STATUS = {
  pending: ['Aguardando pagamento', 'border-gold/60 text-gold'],
  active: ['Ativa', 'border-green-600/60 text-green-400'],
  overdue: ['Em atraso', 'border-red-600/60 text-red-300'],
  cancelled: ['Cancelada', 'border-zinc-700 text-zinc-500'],
};
export const PAY_STATUS = { pending: 'Em aberto', approved: 'Paga', overdue: 'Vencida', declined: 'Recusada', cancelled: 'Cancelada', refunded: 'Estornada' };
export const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');

export function SubBadge({ status }) {
  const [label, cls] = SUB_STATUS[status] ?? [status, 'border-zinc-600 text-zinc-400'];
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${cls}`}>{label}</span>;
}

// Como a renovação funciona (texto único, usado no site, na adesão e na assinatura do cliente).
export const RENEWAL_NOTE = 'A cobrança de cada mês é gerada automaticamente e fica disponível para você pagar por Pix aqui no site. Não há débito automático: os benefícios valem enquanto o mês estiver pago.';

export function IncludedServices({ services }) {
  if (!services?.length) return null;
  return (
    <ul className="space-y-1 text-sm">
      {services.map((s) => <li key={s.serviceId}>✓ {s.name} <span className="text-zinc-500">({s.quantityPerCycle == null ? 'ilimitado' : `${s.quantityPerCycle}×`} por mês)</span></li>)}
    </ul>
  );
}
