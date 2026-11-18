import { MenuSection } from '../components/public/PublicSections';
import { usePageTitle } from '../hooks/usePageTitle';

// Cardápio em página própria (só informativo: o pedido e o pagamento são no balcão).
export default function Cardapio() {
  usePageTitle('Cardápio', 'Cardápio do Espetinhos Lopes, no mesmo espaço da Barbearia Lopes: veja os itens e preços.');
  return <div className="min-h-[60vh]"><MenuSection /></div>;
}
