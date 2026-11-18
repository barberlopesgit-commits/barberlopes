import { EventsSection } from '../components/public/PublicSections';
import { usePageTitle } from '../hooks/usePageTitle';

// Eventos em página própria: divulgação e inscrição (com pagamento quando o evento é pago).
export default function Eventos() {
  usePageTitle('Eventos', 'Próximos eventos na Barbearia Lopes e na Galeria Lopes: veja a programação e faça sua inscrição.');
  return <div className="min-h-[60vh]"><EventsSection /></div>;
}
