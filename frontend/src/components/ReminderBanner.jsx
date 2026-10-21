import { Bell } from 'lucide-react';
import { toISODate } from '../services/calendar';

// O lembrete de verdade é enviado pelo backend por WhatsApp até 2h antes. Aqui só destacamos o horário de hoje.
export default function ReminderBanner({ appointments, phone }) {
  const today = toISODate(new Date());
  const next = appointments.find((a) => a.status === 'confirmed' && a.date === today);
  if (!next) return null;
  return (
    <div className="panel mb-6 border-gold/50">
      <p className="flex items-center gap-2 text-gold"><Bell className="h-5 w-5" />Seu horário é hoje às {next.time}: {next.serviceName} com {next.barberName}.</p>
      <p className="mt-2 text-sm text-zinc-400">{phone ? 'Você recebe um lembrete no WhatsApp até 2 horas antes.' : 'Cadastre seu celular no perfil para receber o lembrete no WhatsApp.'}</p>
    </div>
  );
}
