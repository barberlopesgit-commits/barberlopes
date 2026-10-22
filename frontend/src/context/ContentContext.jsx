import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { contentApi, galleryApi, storeApi, vipApi } from '../services/api';

const ContentContext = createContext(null);
export const useContent = () => useContext(ContentContext);

// Conteúdo público administrável (cardápio, eventos, galeria). Carregado uma vez e compartilhado:
// o cabeçalho usa para mostrar só os links das seções com conteúdo, e o painel chama reload() depois de salvar.
function useResource(fetcher) {
  const [state, setState] = useState({ status: 'loading', data: null });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, status: s.data ? 'refreshing' : 'loading' }));
    try { setState({ status: 'ready', data: await fetcher() }); }
    catch { setState((s) => ({ ...s, status: 'error' })); }
  }, [fetcher]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export function ContentProvider({ children }) {
  const menu = useResource(contentApi.menu);
  const events = useResource(contentApi.events);
  const gallery = useResource(galleryApi.list);
  const store = useResource(storeApi.products); // vitrine da página inicial (produtos à venda)
  const vip = useResource(vipApi.plans); // planos VIP à venda (link no cabeçalho)
  const value = useMemo(() => ({
    menu, events, gallery, store, vip,
    // Seção aparece se tem conteúdo (ou se deu erro: aí ela mostra o erro com "tentar de novo").
    has: {
      cardapio: menu.status === 'error' || !!menu.data?.length,
      loja: store.status === 'error' || !!store.data?.products.length,
      eventos: events.status === 'error' || !!(events.data?.upcoming.length || events.data?.past.length),
      galeria: gallery.status === 'error' || !!gallery.data?.some((g) => (g.kind ?? 'work') === 'work'), // trabalhos (cortes)
      vip: !!vip.data?.length,
    },
  }), [menu, events, gallery, store, vip]);
  return <ContentContext.Provider value={value}>{children}</ContentContext.Provider>;
}
