import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { shopApi } from '../services/api';

const ShopContext = createContext(null);
export const useShop = () => useContext(ShopContext);

const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// "Seg a Sáb, 9h às 20h" a partir da configuração do servidor.
export function hoursLabel(shop) {
  const open = DAYS.map((_, i) => i).filter((i) => !shop.closedWeekdays.includes(i));
  const contiguous = open.length > 1 && open.every((d, i) => i === 0 || d === open[i - 1] + 1);
  const days = contiguous ? `${DAYS[open[0]]} a ${DAYS[open.at(-1)]}` : open.map((i) => DAYS[i]).join(', ');
  return `${days}, ${shop.openHour}h às ${shop.closeHour}h`;
}

// Dados públicos (barbearia, serviços, barbeiros) carregados uma vez e compartilhados pelo app.
export function ShopProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', shop: null, services: [], barbers: [] });

  const load = useCallback(async () => {
    setState((s) => ({ ...s, status: 'loading' }));
    try {
      const [shop, services, barbers] = await Promise.all([shopApi.info(), shopApi.services(), shopApi.barbers()]);
      setState({ status: 'ready', shop, services, barbers });
    } catch {
      setState((s) => ({ ...s, status: 'error' }));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return <ShopContext.Provider value={{ ...state, reload: load }}>{children}</ShopContext.Provider>;
}
