// Aba Duelos da Carteira: leva para a arena e mostra como terminou cada duelo. Jogar é lá; aqui fica o registro.
import { h } from './dom.js';
import { t } from './i18n.js';
import { formatPaymentAmount } from './payment-locale.js';
import { grauDe, miniatura, num } from './card-blokita.js';

const blun = (v) => `${formatPaymentAmount(v)} BLUN`, cartasTxt = (n) => (n === 1 ? t('1 carta') : t('{n} cartas', { n }));
const tempo = (n) => (n <= 5 ? t('cerca de {n} min', { n: Math.max(1, n) * 10 }) : t('cerca de {n} h', { n: Math.max(1, Math.round(n / 6)) }));
/** Quem levou a melhor, para mim: 1, 0 ou -1. */
const venci = (q) => (q.deve ? (q.deve.quem === q.eu ? -1 : 1) : Math.sign((q.perdidas?.[1 - q.eu]?.length ?? 0) - (q.perdidas?.[q.eu]?.length ?? 0)));
export function situacaoDoDuelo(q) {
  if (q.fase === 'pendente') return t('Começando'); if (q.fase === 'esperando') return t('O rival não abriu a jogada. Prazo dele: {q}.', { q: tempo(q.faltam) });
  if (q.fase === 'pagar') return t('Você perdeu. O app paga {v} sozinho assim que puder.', { v: blun(q.deve.valor) }); if (q.fase === 'receber') return t('Você venceu. O rival tem {q} para pagar {v}.', { v: blun(q.deve.valor), q: tempo(q.faltam) });
  if (q.como === 'ninguém aceitou' || q.como === 'ninguém abriu') return t('Anulado. Nada mudou de mão.'); const v = venci(q), a = q.perdidas?.[1 - q.eu]?.length ?? 0, b = q.perdidas?.[q.eu]?.length ?? 0, os = { a: cartasTxt(a), b: cartasTxt(b) };
  if (q.deve && q.como === 'pago') return v > 0 ? t('Você venceu e recebeu {v}.', { v: blun(q.deve.valor) }) : t('Você perdeu e pagou {v}.', { v: blun(q.deve.valor) });
  if (a && b) return v > 0 ? t('Você venceu: levou {a} e entregou {b}.', os) : v < 0 ? t('Você perdeu: entregou {b} e levou {a}.', os) : t('Empate: você levou {a} e entregou {b}.', os);
  return a ? t('Você venceu e levou {n}.', { n: os.a }) : b ? t('Você perdeu {n}.', { n: os.b }) : t('Empate. Nada mudou de mão.');
}
/** M: Mercado. dadosDe(altura): dados do card. arte: desenhista. */
export function duelosPanel({ M, arte, dadosDe, vivo }) {
  const raiz = h('div', { class: 'duelos', hidden: true }), lista = h('section', {}); let visto = '';
  raiz.append(h('button', { type: 'button', class: 'cta', onclick: () => dispatchEvent(new Event('blokun:arena')) }, t('Entrar na arena')), h('p', { class: 'du-diz' }, t('Os duelos acontecem na mesa do Bluncard, valendo Blokitas ou BLUN.')), lista);
  function carta(alt) { const c = h('canvas', { class: 'du-carta', width: 600, height: 840, role: 'img', 'aria-label': `#${num(alt)}` }); void dadosDe(alt).then(async (d) => { await miniatura(c, d, null); c.classList.add('pronta'); c.setAttribute('aria-label', `#${num(alt)}, ${t('Força')} ${grauDe(d.forca)}`); const { img } = await arte.peca(d.hash, d.forca, 180); if (img && vivo()) await miniatura(c, d, img); }).catch(() => c.classList.add('pronta')); return c; }
  async function pinta(forcar = false) {
    const meus = await M.meusDuelos().catch(() => []), k = JSON.stringify(meus.map((q) => [q.id, q.fase, q.faltam, q.pendente])); if (!vivo() || (!forcar && k === visto)) return; visto = k;
    lista.replaceChildren(h('h4', {}, t('Meus duelos')), ...(meus.length ? meus.slice(0, 30).map((q) => { const minha = q.jogadas[q.eu]; return h('div', { class: `du-linha${q.fase === 'fim' && venci(q) > 0 ? ' venceu' : ''}` }, h('span', { class: 'du-monte' }, (Array.isArray(minha) ? minha : []).map(([x]) => carta(x))), h('span', { class: 'du-texto' }, h('b', {}, `${cartasTxt(q.cartas)} · ${q.tipo === 'carta' ? t('Valendo cartas') : t('Valendo {v}', { v: blun(q.aposta) })}`), h('small', {}, situacaoDoDuelo(q), q.pendente && q.fase === 'fim' ? ` ${t('O próximo bloco confirma.')}` : ''))); }) : [h('p', {}, t('Nenhum duelo ainda.'))]));
  }
  return { element: raiz, pinta, fecha() {} };
}
