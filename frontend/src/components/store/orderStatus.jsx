// Rótulos e cores das situações de pedido (iguais no cliente e no admin).
export const ORDER_STATUS = {
  pending_payment: ['Aguardando pagamento', 'border-gold/60 text-gold'],
  paid: ['Pago', 'border-green-600/60 text-green-400'],
  ready_for_pickup: ['Pronto para retirar', 'border-sky-600/60 text-sky-300'],
  delivered: ['Entregue', 'border-zinc-600 text-zinc-300'],
  expired: ['Expirado', 'border-zinc-700 text-zinc-500'],
  cancelled: ['Cancelado', 'border-zinc-700 text-zinc-500'],
  refunded: ['Estornado', 'border-amber-700/60 text-amber-300'],
  payment_review: ['Em revisão', 'border-red-600/60 text-red-300'],
};
export const PAYMENT_STATUS = { pending: 'pendente', approved: 'aprovado', declined: 'recusado', overdue: 'vencido', cancelled: 'cancelado', refunded: 'estornado' };
export const PAYMENT_METHOD = { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito', BOLETO: 'Boleto', UNDEFINED: 'A escolher', DEBIT_CARD: 'Cartão de débito' };

export function StatusBadge({ status }) {
  const [label, cls] = ORDER_STATUS[status] ?? [status, 'border-zinc-600 text-zinc-400'];
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${cls}`}>{label}</span>;
}
