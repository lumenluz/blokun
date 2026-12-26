// A tabela dos endereços fixos (chaves já usadas de cada raiz) não pode ter teto: um Map do JavaScript para em
// 16.777.216 itens, e aí o nó pararia de aceitar blocos. Rode com: node tests/filas-raiz.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FilasDeRaiz } from '../src/core/filas-raiz.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';

let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${(performance.now() - t0).toFixed(0)} ms)`); };
const nome = (i, tipo = 3 + (i % 3)) => `${tipo}:${createHash('sha256').update('r' + i).digest('hex')}`;

await t('igual a um Map em 200 mil operações sorteadas, mesmo dividida em várias partes', () => {
  const a = new FilasDeRaiz(100), b = new Map(); let x = 7; const sorte = (n) => { x = (x + 0x6D2B79F5) | 0; let y = Math.imul(x ^ (x >>> 15), 1 | x); y = (y + Math.imul(y ^ (y >>> 7), 61 | y)) ^ y; return ((y ^ (y >>> 14)) >>> 0) % n; };
  for (let i = 0; i < 200_000; i++) {
    const k = nome(sorte(1500)), que = sorte(10);
    if (que < 5) { const v = { comum: sorte(32_769), coinbase: sorte(32_769) }; a.set(k, v); b.set(k, v); }
    else if (que < 7) assert.equal(a.delete(k), b.delete(k)); else { assert.deepEqual(a.get(k), b.get(k)); assert.equal(a.has(k), b.has(k)); }
    assert.equal(a.size, b.size);
  }
  const ordem = (m) => [...m].sort((p, q) => (p[0] < q[0] ? -1 : 1)); assert.deepEqual(ordem(a), ordem(b)); assert.ok(a.partes.length > 5);
  for (const [k] of [...b]) a.delete(k); assert.equal(a.size, 0); assert.deepEqual([...a], []);
});
await t('os extremos cabem: fila cheia nos dois lados, e o que sai não mexe no que está guardado', () => {
  const a = new FilasDeRaiz(); for (const [comum, coinbase] of [[0, 0], [32_768, 32_768], [32_768, 0], [0, 32_768], [1, 32_767]]) { a.set(nome(1), { comum, coinbase }); assert.deepEqual(a.get(nome(1)), { comum, coinbase }); }
  a.get(nome(1)).comum = 9; assert.equal(a.get(nome(1)).comum, 1); assert.equal(a.get(nome(2)), undefined);
  assert.throws(() => a.set(nome(1), { comum: 65_536, coinbase: 0 })); assert.throws(() => a.set(nome(1), { comum: -1, coinbase: 0 }));
});
await t('a cadeia usa esta tabela, também depois de refazer tudo do zero', async () => {
  const c = await new Chain(memoryChainStore(), { net: { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 4 }, clock: () => 2e9 }).init();
  assert.ok(c.raizes instanceof FilasDeRaiz); c._rebuildFull(); assert.ok(c.raizes instanceof FilasDeRaiz);
});
if (process.env.MILHOES) await t(`${process.env.MILHOES} milhões de raízes, passando do teto de um Map`, () => {
  const n = +process.env.MILHOES * 1e6, a = new FilasDeRaiz(), k = (i) => `5:${i.toString(16).padStart(8, '0').repeat(8)}`, antes = process.memoryUsage().rss;
  for (let i = 0; i < n; i++) a.set(k(i), { comum: i % 32_768, coinbase: 1 });
  assert.equal(a.size, n); for (let i = 0; i < n; i += 9973) assert.equal(a.get(k(i)).comum, i % 32_768);
  console.log(`    ${((process.memoryUsage().rss - antes) / n).toFixed(0)} bytes por raiz`);
});
console.log(`\n${ok} testes da tabela de raízes passaram`);
