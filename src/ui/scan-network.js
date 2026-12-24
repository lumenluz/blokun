// Transparência · saúde da rede e distribuição das moedas. Tudo é lido da cadeia já conferida neste aparelho;
// nada aqui altera regras ou blocos.
import { language, t } from './i18n.js';
import { h } from './dom.js';
import { compactToTarget, workOf } from '../core/block.js';
import { blockReward } from '../core/params.js';
import { addressToText } from '../core/address.js';
import { ativacaoRaiz, eFixo } from './scan-raiz.js';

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

/** Saldos por endereço a partir das moedas não gastas (inclui recompensas ainda imaturas). */
export function distribuicao(chain) {
  const por = new Map();
  let total = 0;
  for (const [k, u] of chain.utxo) {
    const [txid, i] = k.split(':');
    const tipo = chain.allOutputs.get(txid)?.[+i]?.type;
    const chave = `${u.addrHex}:${tipo ?? ''}`;
    const atual = por.get(chave) || { addr: u.addr, tipo, valor: 0 };
    atual.valor += u.value; total += u.value;
    por.set(chave, atual);
  }
  const lista = [...por.values()].filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
  const parte = (k) => total ? lista.slice(0, k).reduce((s, x) => s + x.valor, 0) / total : 0;
  return { total, lista, enderecos: lista.length, top1: parte(1), top10: parte(10), top100: parte(100) };
}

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

export function networkPanel(ctx, abrirEndereco) {
  const { chain } = ctx;
  let faixa = 144, alturaPintada = -1, faixaPintada = -1, ultimo = 0, adiado = 0;
  const graficos = h('div', { class: 'nw-grid-3' });
  const marcos = h('div', { class: 'tp-stats nw-marcos' });
  const dist = h('div', { class: 'nw-dist' });
  const chips = h('div', { class: 'nw-chips', role: 'radiogroup', 'aria-label': t('Período dos gráficos') },
    ...[[144, t('1 dia')], [1008, t('1 semana')], [0, t('Desde a gênese')]].map(([v, rot]) =>
      h('button', { type: 'button', role: 'radio', class: 'mk-chip', 'aria-checked': String(v === faixa), onclick: (ev) => {
        faixa = v; for (const b of chips.children) b.setAttribute('aria-checked', String(b === ev.currentTarget)); pintar(true);
      } }, rot)));
  const element = h('div', { class: 'nw' },
    h('div', { class: 'tp-section nw-head' }, h('h2', {}, t('Saúde da rede')), chips),
    marcos, graficos,
    h('div', { class: 'tp-section' }, h('h2', {}, t('Distribuição das moedas'))), dist);

  function pintar(forcar = false) {
    const alt = chain.height;
    if (!forcar && alt === alturaPintada && faixa === faixaPintada) return;
    // Na sincronização inicial chegam muitos blocos seguidos: redesenha no máximo a cada 4 s.
    const agora = Date.now();
    if (!forcar && agora - ultimo < 4000) { clearTimeout(adiado); adiado = setTimeout(() => pintar(), 4000 - (agora - ultimo)); return; }
    ultimo = agora; alturaPintada = alt; faixaPintada = faixa;
    const desde = faixa ? Math.max(1, alt - faixa + 1) : 1;
    const pts = amostrar(seriesDaRede(chain, desde, alt));
    const alvo = chain.net.blockTime;
    graficos.replaceChildren(
      grafico({ titulo: t('Tempo entre blocos'), nota: t('média de {count} blocos', { count: JANELA }), pts, campo: 'intervalo', fmt: segundos, ref: { valor: alvo, rotulo: t('alvo {v}', { v: segundos(alvo) }) } }),
      grafico({ titulo: t('Força de mineração estimada'), nota: t('trabalho ÷ tempo, {count} blocos', { count: JANELA }), pts, campo: 'forca', fmt: forca }),
      grafico({ titulo: t('Dificuldade'), nota: t('tentativas esperadas por bloco'), pts, campo: 'dificuldade', fmt: tentativas }));

    const hv = proximoHalving(alt, chain.net);
    const recentes = seriesDaRede(chain, Math.max(1, alt - 143), alt, Math.min(144, Math.max(1, alt - 1))).at(-1);
    const ritmo = recentes?.intervalo || alvo;
    const quando = new Date(Date.now() + hv.faltam * ritmo * 1000);
    const cel = (v, rot, extra) => h('div', { class: 'tp-stat' }, h('b', {}, v), h('span', {}, rot), extra || null);
    const prox = chain.tip ? Number(workOf(compactToTarget(chain.nextBits(chain.tip)))) : 0;
    marcos.replaceChildren(
      cel(n(hv.faltam), t('blocos até o halving (#{height})', { height: n(hv.altura) }),
        h('small', {}, t('~{date} no ritmo atual · recompensa {a} → {b} BLUN', { date: quando.toLocaleDateString(language(), { month: 'short', year: 'numeric' }), a: n(hv.agora / 1e8, 8), b: n(hv.depois / 1e8, 8) }))),
      cel(segundos(ritmo), t('por bloco, média dos últimos 144 blocos · alvo {v}', { v: segundos(alvo) })),
      cel(recentes?.forca ? forca(recentes.forca) : '—', t('força média de mineração, últimos 144 blocos')),
      cel(tentativas(prox), t('dificuldade do próximo bloco'), h('small', {}, t('ajuste a cada bloco (LWMA, 60 blocos)'))),
      ...celulaDaAtivacao(chain, cel));

    const d = distribuicao(chain);
    const pct = (x) => `${n(x * 100, 2)}%`;
    const linhas = h('div', { class: 'nw-rich' });
    dist.replaceChildren(
      h('div', { class: 'tp-stats' },
        cel(n(d.enderecos), t('endereços com saldo')), cel(pct(d.top1), t('com o maior endereço')),
        cel(pct(d.top10), t('com os 10 maiores')), cel(pct(d.top100), t('com os 100 maiores'))),
      linhas,
      h('p', { class: 'tp-note' }, ativacaoRaiz(chain)?.estado === 'ativa' ? t('Uma pessoa costuma ter vários endereços: endereço não é pessoa. Inclui recompensas ainda em maturação.') : t('Cada endereço do Blokun recebe uma vez (segurança pós-quântica), então uma pessoa costuma ter vários: endereço não é pessoa. Inclui recompensas ainda em maturação.')));
    (async () => {
      const top = d.lista.slice(0, 10);
      const textos = await Promise.all(top.map((x) => addressToText(x.addr, x.tipo ?? undefined).catch(() => null)));
      if (alturaPintada !== alt) return;
      const maior = top[0]?.valor || 1;
      linhas.replaceChildren(...top.map((x, i) => h('button', { type: 'button', class: 'nw-rich-row', disabled: !textos[i], onclick: () => textos[i] && abrirEndereco(textos[i]) },
        h('em', {}, `${i + 1}`),
        h('code', {}, textos[i] ? `${textos[i].slice(0, 10)}…${textos[i].slice(-6)}` : '—', eFixo(x.tipo) ? h('i', { class: 'tp-fixo' }, t('fixo')) : null),
        h('i', { class: 'nw-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.max(1, (x.valor / maior) * 100).toFixed(2)}%` })),
        h('b', {}, `${n(x.valor / 1e8, 2)} BLUN`),
        h('small', {}, pct(d.total ? x.valor / d.total : 0)))));
    })();
  }
  return { element, pintar, parar: () => clearTimeout(adiado) };
}
