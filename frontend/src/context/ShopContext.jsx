import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { shopApi } from '../services/api';

const ShopContext = createContext(null);
export const useShop = () => useContext(ShopContext);

export const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const hour = (t) => (t.endsWith(':00') ? `${Number(t.slice(0, 2))}h` : t.replace(':', 'h'));
const dayText = (d) => `${hour(d.openTime)} às ${hour(d.closeTime)}`;

// "Seg a Sex, 9h às 20h · Sáb, 9h às 18h" agrupando dias seguidos com o mesmo horário (seg → dom).
export function hoursLabel(shop) {
  const order = [1, 2, 3, 4, 5, 6, 0].map((i) => shop.week[i]).filter((d) => d.open);
  const groups = [];
  for (const d of order) {
    const last = groups.at(-1);
    const prevIdx = last && [1, 2, 3, 4, 5, 6, 0].indexOf(last.days.at(-1));
    if (last && last.text === dayText(d) && [1, 2, 3, 4, 5, 6, 0][prevIdx + 1] === d.weekday) last.days.push(d.weekday);
    else groups.push({ text: dayText(d), days: [d.weekday] });
  }
  return groups.map((g) => {
    const names = g.days.length > 2 ? `${DAYS[g.days[0]]} a ${DAYS[g.days.at(-1)]}` : g.days.map((i) => DAYS[i]).join(' e ');
    return `${names}, ${g.text}`;
  }).join(' · ') || 'Fechado';
}

// Dia fechado pela semana ou por exceção (feriado). Datas no formato YYYY-MM-DD.
export function closedReason(shop, iso) {
  const ex = shop.exceptions?.find((e) => e.date === iso);
  if (ex) return ex.closed ? ex.reason || 'Fechado' : null;
  return shop.week[new Date(`${iso}T12:00:00`).getDay()].open ? null : 'Fechado';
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
