import { MessageCircle } from 'lucide-react';
import { whatsappLink } from '../services/calendar';
import { useShop } from '../context/ShopContext';

export default function WhatsAppButton() {
  const { shop } = useShop();
  if (!shop?.whatsapp) return null; // sem SHOP_WHATSAPP configurado no servidor, o botão não aparece
  // bottom-16: fica acima do selo "Powered by Netlify" (canto inferior direito, fixo no plano grátis).
  return (
    <a href={whatsappLink(shop.whatsapp)} target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp"
      className="fixed bottom-16 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-green-500 text-white shadow-lg transition-transform duration-300 hover:scale-110">
      <MessageCircle className="h-7 w-7" />
    </a>
  );
}
