// A marca da tela inicial: caminhos das raízes e desenho sem depender do navegador. Rode com: node tests/marca-inicio.test.mjs
import assert from 'node:assert/strict';
import { aoLongo, desenharMarca } from '../src/ui/brand-hero.js';

const p = [[0, 0], [2, 0], [2, 2]];
assert.deepEqual(aoLongo(p, 0), [0, 0]); assert.deepEqual(aoLongo(p, .25), [1, 0]); assert.deepEqual(aoLongo(p, .75), [2, 1]); assert.deepEqual(aoLongo(p, 1), [2, 2]); assert.deepEqual(aoLongo(p, 9), [2, 2]);

/** Contexto de mentira: guarda os números que recebeu e conta as pinturas. */
const tela = () => { const n = { ruins: 0, pinturas: 0, imagens: 0, guardas: 0 }; const cor = { addColorStop: (k, c) => { if (!(k >= 0 && k <= 1) || /NaN|undefined/.test(c)) n.ruins++; } };
  return { n, g: new Proxy({}, { set: () => true, get: (_, m) => (...a) => { if (a.some((x) => typeof x === 'number' && !Number.isFinite(x))) n.ruins++; if (m === 'arc' && a[2] < 0) n.ruins++; if (m === 'fill' || m === 'stroke') n.pinturas++; if (m === 'drawImage') n.imagens++; if (m === 'save') n.guardas++; if (m === 'restore') n.guardas--; return cor; } }) }; };
let criadas = 0; const paradas = []; globalThis.document = { createElement: () => { criadas++; const t = tela(); paradas.push(t); return { width: 0, height: 0, getContext: () => t.g }; } };
for (const [R, largura] of [[34, 60], [90, 118], [140, 700], [230, 960]]) {
  const antes = criadas;
  for (let i = 0; i < 400; i++) { const { g, n } = tela(); desenharMarca(g, { x: largura, y: 300, R, dpr: 1.5, largura, agora: i * 97, minerando: (i % 5) / 4, achou: i % 50 ? 0 : .7, parado: i % 7 === 0 }); assert.equal(n.ruins, 0, `R=${R} quadro ${i}`); assert.equal(n.guardas, 0); assert.equal(n.imagens, 1); }
  assert.equal(criadas - antes, 1, 'a arte parada é pintada uma vez por tamanho');
}
assert.ok(paradas.every((t) => t.n.ruins === 0 && t.n.pinturas > 100));
{ const { g, n } = tela(); desenharMarca(g, { x: 0, y: 0, R: 4, largura: 0 }); assert.equal(n.pinturas + n.imagens, 0, 'sem espaço, não desenha'); }
console.log('✓ marca da tela inicial: raízes, 1.600 quadros e arte parada reaproveitada');
