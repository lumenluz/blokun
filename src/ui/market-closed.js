// Blokun — aviso no lugar do antigo Mercado P2P (link #mercado).
// O mural só mostrava anúncios: quem pagava primeiro dependia da boa-fé do outro lado. O código continua em
// src/market e src/ui/market.js, com os testes, mas nenhuma tela do site leva a ele.
import { t } from './i18n.js';
import { h } from './dom.js';
import { languagePicker } from './language-picker.js';

export function marketClosedView() {
  return h('section', { class: 'screen market', 'aria-label': t('O Mercado P2P foi encerrado') },
    h('header', { class: 'mk-head' },
      h('div', {}, h('h1', {}, t('O Mercado P2P foi encerrado')),
        h('p', {}, t('Era um mural de anúncios sem proteção contra golpe: quem pagava primeiro dependia da boa-fé do outro lado. Por isso ele saiu do ar.'))),
      languagePicker(() => location.reload())),
    h('div', { class: 'mk-safety mk-closed' },
      h('ul', {},
        h('li', {}, t('Sua carteira e seus BLUN não mudaram.')),
        h('li', {}, t('Se alguém disser que negocia BLUN em nome da Blokun, é golpe.')),
        h('li', {}, t('Ninguém da equipe Blokun vende moedas, chama no privado ou pede as suas 17 palavras.')))),
    h('p', {}, h('a', { class: 'tp-link', href: './' }, t('Abrir carteira'))));
}
