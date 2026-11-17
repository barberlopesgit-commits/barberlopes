import { MessageCircle, Store } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import { whatsappLink } from '../services/calendar';

// Sem pagamento online configurado (Asaas), loja, VIP e eventos pagos viram vitrine: o cliente vê e combina na barbearia.
export const useOnlinePayments = () => useShop().shop?.onlinePayments !== false;

export default function InPerson({ text, whatsappMessage }) {
  const { shop } = useShop();
  return (
    <div className="rounded-lg border border-gold/40 bg-gold/5 p-4 text-sm">
      <p className="flex items-start gap-2 text-zinc-200"><Store className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />{text}</p>
      {shop?.whatsapp && (
        <a className="btn-gold mt-3 !py-2" target="_blank" rel="noreferrer" href={whatsappLink(shop.whatsapp, whatsappMessage)}>
          <MessageCircle className="h-4 w-4" />Falar pelo WhatsApp
        </a>
      )}
    </div>
  );
}
