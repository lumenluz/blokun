// Indicador discreto de concentração na tela principal: um ponteiro pequeno e uma frase direta.
// Lê só a cadeia local (assinatura escrita em cada bloco dos últimos 30), sem consultar ninguém.
import { h } from './dom.js';
import { scanMiningWindow, scanMiningDistribution, scanBlockSignature, SHARED_SIGNATURES } from './scan-mining.js';

const FAIXAS = [[0, 25, '#3fcf8e'], [25, 40, '#e8c547'], [40, 50, '#f0883e'], [50, 60, '#e5484d']];
const ESCALA = 60;
const ponto = (v, r) => { const a = Math.PI * (1 - Math.min(v, ESCALA) / ESCALA); return [50 + r * Math.cos(a), 50 - r * Math.sin(a)]; };
const arco = (de, ate, r) => { const [x1, y1] = ponto(de, r), [x2, y2] = ponto(ate, r); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
const pct = (v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%`;

export function riskChip(chain, onOpen, cleanup) {
  const svg = `<svg viewBox="0 0 100 58" width="46" height="27" aria-hidden="true">${FAIXAS.map(([de, ate, c]) => `<path d="${arco(de + 0.8, ate - 0.8, 40)}" stroke="${c}" stroke-width="8" fill="none" opacity=".9"/>`).join('')}<g class="risk-needle"><path d="M50 16 L52.6 50 L47.4 50 Z" fill="#ece9e2"/></g><circle cx="50" cy="50" r="5" fill="#14171b" stroke="#ece9e2" stroke-width="1.6"/></svg>`;
  const dial = h('span', { class: 'risk-dial', html: svg });
  const line1 = h('b', {}, '—'), line2 = h('small', {}, 'concentração da mineração');
  const chip = h('button', { type: 'button', class: 'risk-chip', title: 'Ver distribuição da mineração na Transparência', onclick: onOpen }, dial, h('span', { class: 'risk-text' }, line1, line2));
  function paint() {
    const blocks = scanMiningWindow(chain, 30);
    if (!blocks.length) return;
    const sigs = new Map();
    for (const b of blocks) { const s = scanBlockSignature(b); if (!SHARED_SIGNATURES.has(s)) sigs.set(b.hex, s); }
    const top = scanMiningDistribution(blocks, sigs).sources[0];
    const v = top ? top.share : 0;
    dial.querySelector('.risk-needle').style.transform = `rotate(${(-90 + Math.min(v, ESCALA) * 180 / ESCALA).toFixed(1)}deg)`;
    chip.dataset.level = v >= 50 ? 'risco' : v >= 40 ? 'alerta' : v >= 25 ? 'atencao' : 'ok';
    line1.textContent = v >= 50 ? `Rede em risco · ${top.key} ${pct(v)}` : v >= 25 ? `Concentração alta · ${top.key} ${pct(v)}` : 'Mineração distribuída';
    line2.textContent = v >= 50 ? 'mais da metade dos últimos blocos' : 'últimos 30 blocos · toque para ver';
    chip.title = v >= 50 ? `${top.key} achou ${pct(v)} dos últimos 30 blocos. Acima de 50%, um só minerador pode reescrever blocos recentes. Toque para ver a distribuição.` : 'Ver distribuição da mineração na Transparência';
  }
  cleanup.add(chain.onChange(paint));
  paint();
  return chip;
}
