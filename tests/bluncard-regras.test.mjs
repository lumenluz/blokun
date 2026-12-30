// Bluncard: a força é o grau de mineração; Ataque, Defesa e Reverte; o valor dividido por carta fecha até o último kostab.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ATAQUE as A, DEFESA as D, REVERTE as R, grau, julga, parcelas, acerta, jogadaValida, robo, completa } from '../src/bluncard/regras.js';
const c = (g, p) => ({ g, p }), um = (x, y) => julga([[x], [y]]).colunas[0].perde; // 1: o rival perde; 0: você perde; -1: ninguém
for (const [x, y, quer, diz] of [
  [c(9, A), c(3, A), 1, 'maior ataque vence'], [c(3, A), c(9, A), 0, 'menor ataque perde'], [c(3, A), c(3, A), -1, 'iguais'],
  [c(9, A), c(4, D), 1, 'ataque passa do dobro da defesa'], [c(9, A), c(4.5, D), -1, 'defesa segura até o dobro'], [c(2, A), c(9, D), -1, 'defesa forte só segura, não vence'],
  [c(9, D), c(1, D), -1, 'duas defesas'], [c(1, R), c(1654, A), 1, 'reverte: a mais fraca vence a mais forte'], [c(9, R), c(3, A), 0, 'reverte contra carta mais fraca falha'],
  [c(3, R), c(3, A), -1, 'reverte com forças iguais'], [c(1, R), c(9, D), -1, 'sem ataque não há o que reverter'], [c(9, R), c(3, R), 1, 'dois revertes se anulam'],
]) { assert.equal(um(x, y), quer, diz); const volta = um(y, x); assert.equal(volta, quer < 0 ? -1 : 1 - quer, 'vale igual dos dois lados: ' + diz); }
// O valor é dividido por carta, sem perder nem criar 1 kostab.
assert.deepEqual(parcelas(5e8, 5), [1e8, 1e8, 1e8, 1e8, 1e8]); assert.deepEqual(parcelas(5, 3), [2, 2, 1]); assert.deepEqual(parcelas(2, 5), [1, 1, 0, 0, 0]);
for (let i = 0; i < 20000; i++) {
  const n = 1 + i % 5, v = Math.floor(Math.random() * 1e14), l = [0, 1].map(() => Array.from({ length: n }, (_, k) => ({ h: k + 1, ...c(grau(1 / Math.random()), Math.floor(Math.random() * 3)) }))), r = julga(l), q = julga([l[1], l[0]]);
  assert.equal(parcelas(v, n).reduce((a, b) => a + b), v); const a = acerta(r, 'blun', v, l), b = acerta(q, 'blun', v, [l[1], l[0]]); assert.equal(a.moedas + b.moedas, 0, 'o que um ganha é o que o outro perde'); assert.ok(Math.abs(a.moedas) <= v);
  const x = acerta(r, 'carta', v, l), y = acerta(q, 'carta', v, [l[1], l[0]]); assert.equal(x.moedas, 0); assert.deepEqual([x.ganhas, x.perdidas], [y.perdidas, y.ganhas]); assert.equal(x.ganhas.length, r.placar[0]);
}
{ const l = [[c(9, A), c(9, A), c(9, A), c(1, A), c(1, A)], [c(1, A), c(1, A), c(1, A), c(9, A), c(9, A)]]; assert.equal(acerta(julga(l), 'blun', 5e8, l).moedas, 1e8, '5 BLUN em 5 cartas, 3 a 2: ganha 1'); }
// Um Reverte por duelo, e só cartas que existem.
const existe = (h) => h > 0 && h < 100; assert.ok(jogadaValida([[1, A], [2, R], [3, D]], 3, existe)); for (const j of [null, [], [[1, A]], [[1, R], [2, R], [3, A]], [[1, 3], [2, A], [3, A]], [[500, A], [2, A], [3, A]], [[1.5, A], [2, A], [3, A]], [['1', A], [2, A], [3, A]]]) assert.ok(!jogadaValida(j, 3, existe), JSON.stringify(j));
// A força vem do bloco, sem ajuste: é o mesmo grau que dá o metal na exposição.
const LISTA = JSON.parse(readFileSync('src/bluncard/cartas.json', 'utf8')), bin = readFileSync('src/monolito/blocos.bin'); for (const [h, , , g] of LISTA) assert.equal(g, grau(bin.readFloatBE(32 + (h - 1) * 86 + 48))); assert.equal(Math.max(...LISTA.map((x) => x[3])), 1654);
const C = LISTA.map(([h, f, m, g]) => ({ h, f, m, g })); { const b = completa([], C); assert.equal(b.length, 10); assert.equal(new Set(b).size, 10); const t = completa([36, 46], C); assert.deepEqual(t.slice(0, 2), [36, 46]); assert.equal(t.length, 10); assert.deepEqual(completa([1, 2, 3, 4, 5], C), [1, 2, 3, 4, 5], 'com 5 ou mais, não mexe'); }
for (let i = 0; i < 5000; i++) { const n = 1 + i % 5, j = robo(C, i % 2 ? [] : C.slice(0, 66).map((x) => x.h), n); assert.ok(jogadaValida(j, n, (h) => C.some((x) => x.h === h))); assert.equal(new Set(j.map((x) => x[0])).size, n); }
console.log('  ✓ regras do Bluncard: três jogadas, grau de mineração e valor por carta');
