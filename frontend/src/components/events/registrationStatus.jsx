// Rótulos e cores das situações de inscrição (iguais no cliente e no admin).
export const REGISTRATION_STATUS = {
  pending_payment: ['Aguardando pagamento', 'border-gold/60 text-gold'],
  confirmed: ['Confirmada', 'border-green-600/60 text-green-400'],
  expired: ['Expirada', 'border-zinc-700 text-zinc-500'],
  cancelled: ['Cancelada', 'border-zinc-700 text-zinc-500'],
  refunded: ['Estornada', 'border-amber-700/60 text-amber-300'],
  payment_review: ['Em revisão', 'border-red-600/60 text-red-300'],
};

export function RegistrationBadge({ status }) {
  const [label, cls] = REGISTRATION_STATUS[status] ?? [status, 'border-zinc-600 text-zinc-400'];
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${cls}`}>{label}</span>;
}
