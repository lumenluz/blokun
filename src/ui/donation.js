// "Apoie o Blokun": endereço de doação do projeto, copiado num clique.
// Os endereços do Blokun são de uso único (assinatura pós-quântica W-OTS+): depois que um recebe,
// o site passa a mostrar o próximo da lista, para nenhuma doação ficar presa num endereço já usado.
import { h, svgIcon, copyText, toast } from './dom.js';
import { addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';

export const DOACAO_LISTA = [
  'blk1ae3swd3lb6g3fobxuq64gxi7jk5qk2rq5z5zu5v6pxexfkhfvumvp6zpyn2q',
];

export async function proximoLivre(chain) {
  const usados = new Set();
  for (const outs of chain.allOutputs.values()) for (const o of outs) usados.add(toHex(o.addr));
  for (const texto of DOACAO_LISTA) {
    try { if (!usados.has(toHex(await addressFromText(texto)))) return texto; } catch {}
  }
  return null;
}

export function donationBox(chain, cleanup) {
  const addr = h('code', { class: 'donate-addr' }, '…');
  const btn = h('button', { type: 'button', class: 'donate-copy', disabled: true }, svgIcon('copy', 16), h('span', {}, 'Copiar endereço'));
  let atual = null;
  btn.addEventListener('click', async () => {
    if (!atual) return;
    await copyText(atual);
    btn.classList.add('ok'); btn.lastChild.textContent = 'Copiado';
    setTimeout(() => { btn.classList.remove('ok'); btn.lastChild.textContent = 'Copiar endereço'; }, 1800);
  });
  const box = h('section', { class: 'donate', 'aria-label': 'Apoie o Blokun' },
    h('div', { class: 'donate-text' },
      h('h2', {}, 'Apoie o Blokun'),
      h('p', {}, 'Sem pré-mineração e sem reserva do fundador: o Blokun nasceu do zero, aberto para todos. O projeto se mantém com a taxa de 2% da pool e com o apoio de quem acredita nele.')),
    h('div', { class: 'donate-pay' }, addr, btn,
      h('small', {}, 'Cada endereço vale para uma doação (segurança pós-quântica). Para doar de novo, copie sempre daqui: o endereço muda depois de usado.')));
  async function pintar() {
    atual = await proximoLivre(chain);
    addr.textContent = atual ? `${atual.slice(0, 14)}…${atual.slice(-10)}` : 'Endereço novo em breve';
    addr.title = atual || '';
    btn.disabled = !atual;
  }
  cleanup.add(chain.onChange(() => void pintar()));
  void pintar();
  return box;
}
