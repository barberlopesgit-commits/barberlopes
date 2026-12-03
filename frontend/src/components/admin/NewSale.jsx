import { useState } from 'react';
import { CalendarDays, Crown, Package, Scissors, ShoppingCart } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import ComandaModal from './ComandaModal';

// Nova venda no balcão, sem agendamento (só o administrador): o mesmo formulário da comanda.
export default function NewSale() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState([]);
  const cards = [
    [Scissors, 'Corte no balcão', 'Cliente cadastrado que chegou sem marcar, com qualquer barbeiro (inclusive quem não aparece no agendamento online). Entra concluído, com a comissão do barbeiro.'],
    [Package, 'Produto ou item avulso', 'Camiseta, boné, doce, bebida... Com ou sem cadastro. Produto da loja baixa o estoque.'],
    [Crown, 'Plano VIP', 'Ativa ou renova o plano de um cliente cadastrado, pago no balcão.'],
    [CalendarDays, 'Inscrição em evento', 'Confirma a inscrição de um cliente cadastrado na hora, paga no balcão.'],
  ];
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Nova venda</h2>
        <button className="btn-gold !py-2" onClick={() => setOpen(true)}><ShoppingCart className="h-4 w-4" />Nova venda</button>
      </div>
      <p className="text-sm text-zinc-400">Tudo que é pago no balcão sem um agendamento. Pode juntar vários itens numa venda só (ex.: corte + boné + inscrição). Para um cliente com horário marcado, use a <strong>Comanda</strong> em Agendamentos.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map(([Icon, title, text]) => (
          <li key={title}><button type="button" onClick={() => setOpen(true)} className="panel h-full w-full text-left hover:border-gold/60">
            <p className="flex items-center gap-2 font-semibold"><Icon className="h-4 w-4 text-gold" />{title}</p>
            <p className="mt-1 text-sm text-zinc-400">{text}</p>
          </button></li>
        ))}
      </ul>
      {last.length > 0 && (
        <div className="panel text-sm">
          <p className="font-semibold">Feitas agora</p>
          <ul className="mt-2 space-y-1 text-zinc-300">{last.map((m, i) => <li key={i}>{m}</li>)}</ul>
          <p className="mt-2 text-xs text-zinc-500">Os valores já estão no Financeiro (fechamento do caixa) e as comissões em Financeiro → Comissões.</p>
        </div>
      )}
      {open && <ComandaModal onClose={() => setOpen(false)} onDone={(msg) => { toast.success(msg); setLast((l) => [msg, ...l].slice(0, 10)); setOpen(false); }} />}
    </section>
  );
}
