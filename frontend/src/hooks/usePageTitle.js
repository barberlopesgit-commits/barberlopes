import { useEffect } from 'react';

export const DEFAULT_TITLE = 'Barbearia Lopes | Premium na periferia';
const DEFAULT_DESCRIPTION = document.querySelector('meta[name="description"]')?.content ?? '';

// Título e descrição de cada página pública (aparecem na aba e no resultado do Google). Ao sair, volta ao padrão.
export function usePageTitle(title, description) {
  useEffect(() => {
    const meta = document.querySelector('meta[name="description"]');
    document.title = title ? `${title} | Barbearia Lopes` : DEFAULT_TITLE;
    if (meta && description) meta.content = description;
    return () => { document.title = DEFAULT_TITLE; if (meta) meta.content = DEFAULT_DESCRIPTION; };
  }, [title, description]);
}
