// A marca da tela inicial: desenho e reaproveitamento da moldura sem depender do navegador. Rode com: node tests/marca-inicio.test.mjs
import assert from 'node:assert/strict';
import { desenharMarca } from '../src/ui/brand-hero.js';

/** Contexto de mentira: guarda os números que recebeu e conta as pinturas. */
const tela = () => { const n = { ruins: 0, pinturas: 0, imagens: 0, guardas: 0 }; const cor = { addColorStop: (k, c) => { if (!(k >= 0 && k <= 1) || /NaN|undefined/.test(c)) n.ruins++; } };
  return { n, g: new Proxy({}, { set: () => true, get: (_, m) => (...a) => { if (a.some((x) => typeof x === 'number' && !Number.isFinite(x))) n.ruins++; if (m === 'arc' && a[2] < 0) n.ruins++; if (m === 'fill' || m === 'stroke') n.pinturas++; if (m === 'drawImage') n.imagens++; if (m === 'save') n.guardas++; if (m === 'restore') n.guardas--; return cor; } }) }; };
let criadas = 0; const paradas = []; globalThis.document = { createElement: () => { criadas++; const t = tela(); paradas.push(t); return { width: 0, height: 0, getContext: () => t.g }; } };
for (const [R, largura] of [[34, 60], [90, 118], [140, 700], [230, 960]]) {
  const antes = criadas;
  for (let i = 0; i < 400; i++) { const { g, n } = tela(); desenharMarca(g, { x: largura, y: 300, R, dpr: 1.5, agora: i * 97, minerando: (i % 5) / 4, achou: i % 50 ? 0 : .7, parado: i % 7 === 0 }); assert.equal(n.ruins, 0, `R=${R} quadro ${i}`); assert.equal(n.guardas, 0); assert.equal(n.imagens, 1); }
  assert.equal(criadas - antes, 1, 'a arte parada é pintada uma vez por tamanho');
}
assert.ok(paradas.every((t) => t.n.ruins === 0 && t.n.pinturas > 0 && t.n.pinturas < 40));
{ const { g, n } = tela(); desenharMarca(g, { x: 0, y: 0, R: 4 }); assert.equal(n.pinturas + n.imagens, 0, 'sem espaço, não desenha'); }
console.log('✓ marca da tela inicial: cubo dourado, 1.600 quadros e moldura reaproveitada');
