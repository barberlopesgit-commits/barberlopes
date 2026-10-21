import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const CartContext = createContext(null);
export const useCart = () => useContext(CartContext);
const KEY = 'barber_cart';
export const MAX_QTY = 10; // mesmo limite por item do backend

// Carrinho guardado neste navegador. Nome, foto e preço aqui são só para exibir rápido:
// o valor que vale é o que o servidor recalcula (POST /store/cart/quote) e, depois, no pedido.
function readCart() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((i) => i?.variantId && i.qty > 0) : []; }
  catch { return []; }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(readCart);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* sem armazenamento: carrinho só nesta aba */ } }, [items]);
  useEffect(() => { // mantém abas abertas em sincronia
    const sync = (e) => { if (e.key === KEY) setItems(readCart()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const add = useCallback((line, qty = 1) => setItems((xs) => {
    const found = xs.find((x) => x.variantId === line.variantId);
    if (found) return xs.map((x) => (x.variantId === line.variantId ? { ...x, qty: Math.min(MAX_QTY, x.qty + qty) } : x));
    return [...xs, { ...line, qty: Math.min(MAX_QTY, qty) }];
  }), []);
  const setQty = useCallback((variantId, qty) => setItems((xs) => xs.map((x) => (x.variantId === variantId ? { ...x, qty: Math.max(1, Math.min(MAX_QTY, qty)) } : x))), []);
  const remove = useCallback((variantId) => setItems((xs) => xs.filter((x) => x.variantId !== variantId)), []);
  const clear = useCallback(() => setItems([]), []);
  const value = useMemo(() => ({ items, count: items.reduce((s, i) => s + i.qty, 0), add, setQty, remove, clear }), [items, add, setQty, remove, clear]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
