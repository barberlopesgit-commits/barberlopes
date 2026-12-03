import { useState } from 'react';
import { Package, Scissors, ShoppingBag, ShoppingCart } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import ComandaModal from './ComandaModal';

// Nova venda no balcão, sem agendamento (só o administrador): o mesmo formulário da comanda.
export default function NewSale() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState([]);
  const cards = [
    [Package, 'Produto da loja', 'Camiseta, boné, moletom... Baixa o estoque. Com ou sem cadastro do cliente.'],
    [ShoppingBag, 'Item avulso', 'Doce, bebida, tênis... O que não está na loja. Com ou sem cadastro.'],
    [Scissors, 'Lançar corte já feito', 'Só para um corte que já aconteceu e não foi marcado (ex.: esqueceram de agendar). Entra concluído, com a comissão do barbeiro. Cliente que chegou agora: Recepção.'],
  ];
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Nova venda</h2>
        <button className="btn-gold !py-2" onClick={() => setOpen(true)}><ShoppingCart className="h-4 w-4" />Nova venda</button>
      </div>
      <p className="text-sm text-zinc-400">Produtos e itens avulsos pagos no balcão sem agendamento. Cliente que chegou para cortar agora: <strong>Recepção</strong> (e cobre pela <strong>Comanda</strong> em Agendamentos). Plano VIP: em <strong>VIP</strong>. Inscrição em evento: em <strong>Eventos → Inscritos</strong>.</p>
      <ul className="grid gap-3 sm:grid-cols-3">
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
