import { useState } from 'react';
import { Bell, Smartphone } from 'lucide-react';
import { toISODate } from '../services/calendar';

// Simula o lembrete no celular. No backend: job agendado (cron/BullMQ) enviando WhatsApp/SMS/push no dia do corte.
export default function ReminderBanner({ appointments, phone }) {
  const [shown, setShown] = useState(false);
  const today = toISODate(new Date());
  const next = appointments.find((a) => a.status === 'confirmed' && a.date === today);
  if (!next) return null;
  return (
    <div className="panel mb-6 border-gold/50">
      <p className="flex items-center gap-2 text-gold"><Bell className="h-5 w-5" />Seu horário é hoje às {next.time}.</p>
      <button className="btn-outline mt-3 !py-2" onClick={() => setShown(true)}><Smartphone className="h-4 w-4" />Ver lembrete no celular</button>
      {shown && (
        <div className="mt-4 max-w-xs rounded-2xl border border-zinc-700 bg-zinc-900 p-4 text-sm shadow-xl">
          <p className="font-semibold text-zinc-100">Barbearia Imperial</p>
          <p className="mt-1 text-zinc-300">Lembrete: {next.serviceName} com {next.barberName} hoje às {next.time}. Te esperamos!</p>
          <p className="mt-2 text-xs text-zinc-500">Enviado para {phone || 'seu celular'} (simulação)</p>
        </div>
      )}
    </div>
  );
}
