import { brDate } from './finance/shared';

// Serviços do atendimento com o selo do plano VIP: "VIP" = coberto (não cobra); "limite do mês" = está no plano,
// mas a quantidade do mês já foi usada (cobra normal). Os outros são cobrados normalmente.
export function ServiceList({ a }) {
  return a.services.map((s, i) => {
    const st = a.vip?.services?.[s.id];
    return (
      <span key={s.id}>{i > 0 && ' + '}{s.name}{s.qty > 1 ? ` (${s.qty}x)` : ''}
        {st === 'covered' && <span className="ml-1 inline-block whitespace-nowrap rounded-full border border-green-400/50 px-1.5 text-[11px] text-green-300">Coberto pelo VIP</span>}
        {st === 'partial' && <span className="ml-1 inline-block whitespace-nowrap rounded-full border border-green-400/50 px-1.5 text-[11px] text-green-300">VIP cobre {a.vip.partial?.[s.id]?.parts.join(' + ')}</span>}
        {st === 'limit' && <span className="ml-1 inline-block whitespace-nowrap rounded-full border border-amber-400/50 px-1.5 text-[11px] text-amber-300">VIP: limite do mês usado</span>}
      </span>
    );
  });
}
export function VipNote({ vip }) {
  if (!vip) return null;
  const until = vip.paidUntil ? brDate(vip.paidUntil) : null;
  if (vip.state === 'active') return <p className="text-xs text-green-300">Cliente VIP · {vip.planName}{until ? ` (pago até ${until})` : ''}</p>;
  if (vip.state === 'used') return <p className="text-xs text-green-300">Usou o plano {vip.planName}</p>;
  if (vip.state === 'overdue') return <p className="text-xs text-red-300">VIP {vip.planName} em atraso: benefícios suspensos, cobra normal.</p>;
  return <p className="text-xs text-amber-300">VIP {vip.planName} vencido{until ? ` em ${until}` : ''}: cobra normal. {vip.inPerson ? 'Renove em VIP → Detalhes → Renovar no balcão.' : ''}</p>;
}
