import { useState } from 'react';
import Segments from './Segments';
import Campaigns from './Campaigns';

// CRM: públicos e campanhas pelo WhatsApp.
export default function CrmAdmin() {
  const [days, setDays] = useState(90);
  return (
    <div className="space-y-8">
      <div><h2 className="text-xl font-semibold">CRM</h2><p className="mt-1 text-sm text-zinc-400">Separe os clientes em públicos e fale com cada grupo na hora certa.</p></div>
      <Segments days={days} setDays={setDays} />
      <Campaigns days={days} />
    </div>
  );
}
