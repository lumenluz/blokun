// Transparência · números e gráficos da rede. Tudo é lido da cadeia já conferida neste aparelho;
// nada aqui altera regras ou blocos.
import { language, t } from './i18n.js';
import { h } from './dom.js';
import { compactToTarget, workOf } from '../core/block.js';
import { blockReward } from '../core/params.js';
import { ativacaoRaiz } from './scan-raiz.js';

const COR = '#e7c27f';          // linha da série (marca; contraste ≥ 3:1 no fundo escuro)
const GUIA = '#7d8186';         // referência (alvo), tracejada e rotulada
const JANELA = 12;              // média móvel de blocos para tempo e força
const PONTOS = 240;             // no máximo, por gráfico
const n = (x, d = 0) => Number(x).toLocaleString(language(), { maximumFractionDigits: d });
const segundos = (s) => s >= 3600 ? t('{h} h {m} min', { h: Math.floor(s / 3600), m: Math.round((s % 3600) / 60) }) : s >= 90 ? t('{m} min', { m: n(s / 60, 1) }) : t('{s} s', { s: Math.round(s) });
const forca = (v) => v >= 1e9 ? `${n(v / 1e9, 2)} GH/s` : v >= 1e6 ? `${n(v / 1e6, 2)} MH/s` : v >= 1e3 ? `${n(v / 1e3, 1)} kH/s` : `${n(v)} H/s`;
const tentativas = (v) => v >= 1e9 ? t('{v} bi', { v: n(v / 1e9, 2) }) : v >= 1e6 ? t('{v} mi', { v: n(v / 1e6, 1) }) : n(v);
const svg = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

/** Séries por bloco: intervalo médio, força estimada e dificuldade (tentativas esperadas por bloco). */
export function seriesDaRede(chain, desde, ate, janela = JANELA) {
  const out = [];
  for (let i = Math.max(desde, janela + 1); i <= ate; i++) {
    const e = chain.entryAt(i), a = chain.entryAt(i - janela);
    if (!e || !a) continue;
    const dt = e.header.time - a.header.time;
    out.push({
      altura: i,
      intervalo: dt > 0 ? dt / janela : null,
      forca: dt > 0 ? Number(e.work - a.work) / dt : null,
      dificuldade: Number(workOf(compactToTarget(e.header.bits))),
    });
  }
  return out;
}

function amostrar(pts, max = PONTOS) {
  if (pts.length <= max) return pts;
  const passo = Math.ceil(pts.length / max), r = [];
  for (let i = 0; i < pts.length; i += passo) r.push(pts[i]);
  if (r.at(-1) !== pts.at(-1)) r.push(pts.at(-1));
  return r;
}

function escalaBonita(max) {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max)), f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Gráfico de linha de uma série, com referência opcional, cruz de leitura e tabela.
 *  É redesenhado na largura real do cartão, então o texto dos eixos fica sempre nítido e no mesmo tamanho. */
function grafico({ titulo, nota, pts, campo, fmt, ref = null }) {
  const dados = pts.filter((p) => Number.isFinite(p[campo]));
  const card = h('figure', { class: 'nw-card', tabindex: '0', 'aria-label': titulo });
  const cab = h('figcaption', { class: 'nw-cap' }, h('b', {}, titulo), nota ? h('span', {}, nota) : null);
  if (dados.length < 2) { card.append(cab, h('p', { class: 'tp-empty' }, t('Poucos blocos para desenhar ainda.'))); return card; }
  const topo = escalaBonita(Math.max(...dados.map((p) => p[campo]), ref?.valor || 0) * 1.08);
  const x0 = dados[0].altura, x1 = dados.at(-1).altura;
  const plot = h('div', { class: 'nw-plot' });
  const dica = h('div', { class: 'nw-tip', hidden: true });
  let atual = -1, larguraFeita = 0, mostrar = () => {}, esconder = () => {};

  function desenhar(W) {
    larguraFeita = W;
    const H = 180, E = 64, D = 12, T = 12, B = 26;
    const X = (a) => E + ((a - x0) / Math.max(1, x1 - x0)) * (W - E - D);
    const Y = (v) => T + (1 - v / topo) * (H - T - B);
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'nw-svg', role: 'img', 'aria-label': `${titulo}: ${fmt(dados.at(-1)[campo])}` });
    for (const f of [0, 0.5, 1]) {
      const y = Y(topo * f);
      s.append(svg('line', { x1: E, x2: W - D, y1: y, y2: y, class: 'nw-grid' }));
      const l = svg('text', { x: E - 8, y: y + 4, class: 'nw-ax', 'text-anchor': 'end' }); l.textContent = fmt(topo * f); s.append(l);
    }
    for (const [a, anc] of [[x0, 'start'], [x1, 'end']]) { const l = svg('text', { x: X(a), y: H - 6, class: 'nw-ax', 'text-anchor': anc }); l.textContent = `#${n(a)}`; s.append(l); }
    if (ref) {
      const y = Y(ref.valor);
      s.append(svg('line', { x1: E, x2: W - D, y1: y, y2: y, stroke: GUIA, 'stroke-width': 1.5, 'stroke-dasharray': '5 5' }));
      const l = svg('text', { x: W - D, y: y - 6, class: 'nw-ref', 'text-anchor': 'end' }); l.textContent = ref.rotulo; s.append(l);
    }
    const linha = dados.map((p, i) => `${i ? 'L' : 'M'}${X(p.altura).toFixed(1)},${Y(p[campo]).toFixed(1)}`).join('');
    s.append(svg('path', { d: `${linha}L${X(x1).toFixed(1)},${Y(0)}L${X(x0).toFixed(1)},${Y(0)}Z`, fill: COR, 'fill-opacity': '0.08' }));
    s.append(svg('path', { d: linha, fill: 'none', stroke: COR, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    // Cruz de leitura: segue o bloco mais próximo do ponteiro (ou das setas do teclado).
    const cruz = svg('line', { y1: T, y2: H - B, stroke: '#d6c7a8', 'stroke-opacity': '0.5', 'stroke-width': 1, visibility: 'hidden' });
    const ponto = svg('circle', { r: 4.5, fill: COR, stroke: '#14171b', 'stroke-width': 2, visibility: 'hidden' });
    s.append(cruz, ponto);
    mostrar = (i) => {
      atual = Math.max(0, Math.min(dados.length - 1, i));
      const p = dados[atual], x = X(p.altura), y = Y(p[campo]);
      cruz.setAttribute('x1', x); cruz.setAttribute('x2', x); cruz.setAttribute('visibility', 'visible');
      ponto.setAttribute('cx', x); ponto.setAttribute('cy', y); ponto.setAttribute('visibility', 'visible');
      dica.replaceChildren(h('b', {}, fmt(p[campo])), h('span', {}, t('bloco #{height}', { height: n(p.altura) })));
      dica.hidden = false;
      dica.style.left = `${x}px`;
      dica.classList.toggle('esq', x > W * 0.6);
    };
    esconder = () => { cruz.setAttribute('visibility', 'hidden'); ponto.setAttribute('visibility', 'hidden'); dica.hidden = true; atual = -1; };
    s.addEventListener('pointermove', (ev) => {
      const r = s.getBoundingClientRect(), xs = ((ev.clientX - r.left) / r.width) * W;
      let melhor = 0, dist = Infinity;
      dados.forEach((p, i) => { const d = Math.abs(X(p.altura) - xs); if (d < dist) { dist = d; melhor = i; } });
      mostrar(melhor);
    });
    s.addEventListener('pointerleave', () => esconder());
    dica.hidden = true;
    plot.replaceChildren(s, dica);
  }
  card.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); mostrar((atual < 0 ? dados.length - 1 : atual) + (ev.key === 'ArrowLeft' ? -1 : 1)); }
    if (ev.key === 'Escape') esconder();
  });
  card.addEventListener('blur', () => esconder());
  const ajustar = () => { const W = Math.round(plot.clientWidth); if (W > 120 && Math.abs(W - larguraFeita) > 6) desenhar(W); };
  if (typeof ResizeObserver === 'function') new ResizeObserver(ajustar).observe(plot);
  desenhar(560);
  requestAnimationFrame(ajustar);
  const tabela = h('details', { class: 'nw-table' }, h('summary', {}, t('Ver em tabela')),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('Bloco')), h('th', {}, titulo))),
      h('tbody', {}, ...dados.slice().reverse().slice(0, 60).map((p) => h('tr', {}, h('td', {}, `#${n(p.altura)}`), h('td', {}, fmt(p[campo])))))));
  card.append(cab, plot, tabela);
  return card;
}

/** Próximo halving: altura do primeiro bloco com recompensa menor (mesma regra de blockReward). */
export function proximoHalving(altura, net) {
  const proximo = (Math.floor(Math.max(0, altura - 1) / net.halvingInterval) + 1) * net.halvingInterval + 1;
  return { altura: proximo, faltam: proximo - altura, agora: blockReward(Math.max(1, altura + 1), net), depois: blockReward(proximo, net) };
}

/** Moedas novas emitidas até agora, contadas bloco a bloco pelo consenso. */
export const emitido = (chain) => chain.issuance().mined;

/** Ativação do endereço fixo, contada pelos blocos. Nada aparece numa rede sem a proposta. */
function celulaDaAtivacao(chain, cel) {
  const a = ativacaoRaiz(chain);
  if (!a) return [];
  const rotulo = t('endereço fixo');
  if (a.estado === 'ativa') return [cel(t('Ativo'), rotulo, h('small', {}, t('desde o bloco #{height}', { height: n(a.ativaEm) })))];
  if (a.estado === 'travada') return [cel(t('Aprovado'), rotulo, h('small', {}, t('começa no bloco #{height}', { height: n(a.ativaEm) })))];
  if (a.estado === 'antes') return [cel(t('Em breve'), rotulo, h('small', {}, t('a contagem começa no bloco #{height}', { height: n(a.inicio) })))];
  return [cel(`${n(a.sinais)} / ${n(a.limiar)}`, t('blocos a favor do endereço fixo'), h('div', {},
    h('i', { class: 'tp-bar' }, h('i', { style: `width:${Math.max(0.6, Math.min(100, (a.sinais / a.limiar) * 100)).toFixed(1)}%` })),
    h('small', {}, t('contagem de {total} blocos · faltam {left}', { total: n(a.janela), left: n(a.janela - a.vistos) }))))];
}

/** Força média e tempo médio dos últimos `quantos` blocos (menos, se a cadeia ainda for curta). */
export function ritmoDaRede(chain, quantos = 144) {
  const janela = Math.min(quantos, chain.height - 1);
  if (janela < 2) return null;
  return { ...seriesDaRede(chain, chain.height, chain.height, janela).at(-1), janela };
}

/** Pagamentos confirmados na cadeia inteira (a recompensa do bloco não conta). */
export function pagamentosConfirmados(chain) {
  let total = 0;
  for (let i = 1; i <= chain.height; i++) total += chain.entryAt(i).txs.length - 1;
  return total;
}

export function networkPanel(ctx) {
  const { chain } = ctx;
  let faixa = 144, alturaPintada = -1, faixaPintada = -1, ultimo = 0, adiado = 0;
  const graficos = h('div', { class: 'nw-grid-3' });
  const marcos = h('div', { class: 'tp-stats nw-marcos' });
  const chips = h('div', { class: 'nw-chips', role: 'radiogroup', 'aria-label': t('Período dos gráficos') },
    ...[[144, t('1 dia')], [1008, t('1 semana')], [0, t('Desde a gênese')]].map(([v, rot]) =>
      h('button', { type: 'button', role: 'radio', class: 'mk-chip', 'aria-checked': String(v === faixa), onclick: (ev) => {
        faixa = v; for (const b of chips.children) b.setAttribute('aria-checked', String(b === ev.currentTarget)); pintar(true);
      } }, rot)));
  const element = h('div', { class: 'nw' }, h('div', { class: 'tp-section nw-head' }, h('h2', {}, t('Rede ao longo do tempo')), chips), graficos);

  function pintar(forcar = false) {
    const alt = chain.height;
    if (!forcar && alt === alturaPintada && faixa === faixaPintada) return;
    // Na sincronização inicial chegam muitos blocos seguidos: redesenha no máximo a cada 4 s.
    const agora = Date.now();
    if (!forcar && agora - ultimo < 4000) { clearTimeout(adiado); adiado = setTimeout(() => pintar(), 4000 - (agora - ultimo)); return; }
    ultimo = agora; alturaPintada = alt; faixaPintada = faixa;
    const pts = amostrar(seriesDaRede(chain, faixa ? Math.max(1, alt - faixa + 1) : 1, alt));
    const alvo = chain.net.blockTime;
    graficos.replaceChildren(
      grafico({ titulo: t('Força de mineração estimada'), nota: t('trabalho ÷ tempo, {count} blocos', { count: JANELA }), pts, campo: 'forca', fmt: forca }),
      grafico({ titulo: t('Dificuldade'), nota: t('tentativas esperadas por bloco'), pts, campo: 'dificuldade', fmt: tentativas }),
      grafico({ titulo: t('Tempo entre blocos'), nota: t('média de {count} blocos', { count: JANELA }), pts, campo: 'intervalo', fmt: segundos, ref: { valor: alvo, rotulo: t('alvo {v}', { v: segundos(alvo) }) } }));

    const cel = (v, rot, extra) => h('div', { class: 'tp-stat' }, h('b', {}, v), h('span', {}, rot), extra || null);
    const hv = proximoHalving(alt, chain.net), ritmo = ritmoDaRede(chain), novas = emitido(chain);
    const janela = { count: n(ritmo?.janela ?? 0) }, parte = novas / chain.net.maxSupply * 100;
    marcos.replaceChildren(
      cel(`#${n(alt)}`, t('último bloco'), chain.height ? h('small', { title: new Date(chain.tip.header.time * 1000).toLocaleString(language()) }, new Date(chain.tip.header.time * 1000).toLocaleString(language(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) : null),
      cel(`${n(novas / 1e8, 2)}`, t('BLUN emitidos de 21 mi'), h('div', {}, h('i', { class: 'tp-bar' }, h('i', { style: `width:${Math.max(0.6, parte).toFixed(3)}%` })), h('small', {}, `${n(parte, 3)}%`))),
      cel(`${n(hv.agora / 1e8, 8)} BLUN`, t('recompensa por bloco'), h('small', {}, t('{blocks} blocos até o halving, no bloco #{height}', { blocks: n(hv.faltam), height: n(hv.altura) }))),
      cel(n(pagamentosConfirmados(chain)), t('pagamentos confirmados')),
      cel(ritmo?.forca ? forca(ritmo.forca) : '—', t('força de mineração estimada'), ritmo ? h('small', {}, t('média dos últimos {count} blocos', janela)) : null),
      cel(ritmo?.intervalo ? segundos(ritmo.intervalo) : '—', t('tempo entre blocos'), ritmo ? h('small', {}, `${t('média dos últimos {count} blocos', janela)} · ${t('alvo {v}', { v: segundos(alvo) })}`) : null),
      cel(chain.tip ? tentativas(Number(workOf(compactToTarget(chain.nextBits(chain.tip))))) : '—', t('dificuldade do próximo bloco'), h('small', {}, t('ajuste a cada bloco (LWMA, 60 blocos)'))),
      ...celulaDaAtivacao(chain, cel));
  }
  return { element, marcos, pintar, parar: () => clearTimeout(adiado) };
}
