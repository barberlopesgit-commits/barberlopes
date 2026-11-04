import { useState } from 'react';
import FinanceSummary from './FinanceSummary';
import EntriesManager from './EntriesManager';
import CommissionsManager from './CommissionsManager';
import CashClosing from './CashClosing';

const TABS = [['summary', 'Resumo'], ['closing', 'Fechamento de caixa'], ['entries', 'Lançamentos'], ['commissions', 'Comissões']];

// Financeiro: resumo com números reais, fechamento de caixa, lançamentos (receitas e despesas) e comissões.
export default function FinanceManager() {
  const [tab, setTab] = useState('summary');
  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Financeiro">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`rounded-md border px-4 py-2 text-sm ${tab === id ? 'border-gold bg-gold/10 text-gold' : 'border-zinc-700 text-zinc-300 hover:border-gold/60'}`}>{label}</button>
        ))}
      </div>
      {tab === 'summary' && <FinanceSummary />}
      {tab === 'closing' && <CashClosing />}
      {tab === 'entries' && <EntriesManager />}
      {tab === 'commissions' && <CommissionsManager />}
    </div>
  );
}
