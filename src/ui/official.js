import { t } from './i18n.js';
import { h } from './dom.js';

// Canais oficiais no rodapé da entrada: evita que o projeto seja confundido com tokens falsos.
const X_PATH = 'M17.75 3h3.07l-6.72 7.68L22 21h-6.19l-4.85-6.34L5.4 21H2.33l7.19-8.21L2 3h6.34l4.38 5.79L17.75 3Zm-1.08 16.17h1.7L7.4 4.73H5.58l11.09 14.44Z';
const GH_PATH = 'M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z';
export function officialLinks() {
  const link = (href, label, d) => {
    const a = h('a', { class: 'official-link', href, target: '_blank', rel: 'noopener', 'aria-label': label, title: label });
    a.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`;
    return a;
  };
  return h('div', { class: 'official-links' }, link('https://x.com/blokunorg', t('Blokun no X (@blokunorg)'), X_PATH), link('https://github.com/lumenluz/blokun', t('Código aberto no GitHub'), GH_PATH));
}
export const AVISO_LISTAGEM = 'O BLUN não está listado em nenhuma corretora. Qualquer token “BLUN” à venda não é o Blokun.';

export function officialFooter() {
  return h('footer', { class: 'official-foot' },
    officialLinks(),
    h('p', {}, t('Canais oficiais: blokun.org · @blokunorg · github.com/lumenluz/blokun')),
    h('p', {}, t(AVISO_LISTAGEM)));
}

