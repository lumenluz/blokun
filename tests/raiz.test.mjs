// Endereço Raiz · parte 1: a matemática da raiz (docs/ENDERECO-RAIZ.md, seções 1, 2, 6 e 9).
// O módulo ainda não é usado pelo consenso: estes testes só fixam o comportamento antes da ligação.
// Rode com: node tests/raiz.test.mjs
import assert from 'node:assert/strict';
import {
  TIPOS_RAIZ, nivelDoTipo, mestreDaRaiz, noRaiz, folhaRaiz, topoRaiz, criarRaiz, raizDoCaminho,
  multiprova, raizDaMultiprova, sighashRaiz, taxaDestravar, estadoAtivacao, SINAL_RAIZ,
} from '../src/core/raiz.js';
import { wotsSign, wotsAddressFromSig } from '../src/core/wots.js';
import { toHex } from '../src/core/bytes.js';
import { taggedHash } from '../src/core/hash.js';

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }
const semente = (s) => new TextEncoder().encode(s.padEnd(32, '.'));
const h32 = (n) => Uint8Array.from({ length: 32 }, (_, i) => (n * 31 + i) & 255);

await test('tipos 3, 4 e 5 = 10, 12 e 16 níveis; outros tipos não são raiz', () => {
  assert.deepEqual([...TIPOS_RAIZ], [3, 4, 5]);
  assert.deepEqual([3, 4, 5].map(nivelDoTipo), [10, 12, 16]);
  assert.equal(nivelDoTipo(1), null); assert.equal(nivelDoTipo(6), null);
});

await test('derivação: tipo, tamanho e conta diferentes nunca dão a mesma mestra', async () => {
  const s = semente('derivacao');
  const m = await Promise.all([[3, 0], [4, 0], [3, 1]].map(([t, c]) => mestreDaRaiz(s, t, c)));
  assert.equal(new Set(m.map(toHex)).size, 3);
});

await test('nó leva nível e posição; topo leva o tipo', async () => {
  const a = h32(1), b = h32(2);
  assert.notEqual(toHex(await noRaiz(3, 0, a, b)), toHex(await noRaiz(3, 2, a, b)));
  assert.notEqual(toHex(await noRaiz(3, 0, a, b)), toHex(await noRaiz(4, 0, a, b)));
  assert.notEqual(toHex(await topoRaiz(3, a)), toHex(await topoRaiz(4, a)));
  // fórmula exata da especificação (seção 2): H("blokun/raiz/v1", tipo, h, topo)
  assert.equal(toHex(await topoRaiz(3, a)), toHex(await taggedHash('blokun/raiz/v1', Uint8Array.of(3, 10), a)));
  assert.equal(toHex(await noRaiz(3, 2, a, b)), toHex(await taggedHash('blokun/raiz/no', Uint8Array.of(3), Uint8Array.of(0, 0, 0, 2), a, b)));
});

const R = await criarRaiz(semente('raiz-de-teste'), 3);

await test('raiz de 1.024: caminho de cada chave leva ao endereço; caminho trocado não', async () => {
  assert.equal(R.folhas.length, 1024);
  for (const i of [0, 1, 511, 512, 1023]) assert.equal(toHex(await raizDoCaminho(R.folhas[i], i, R.caminho(i), 3)), toHex(R.endereco));
  assert.notEqual(toHex(await raizDoCaminho(R.folhas[5], 6, R.caminho(5), 3)), toHex(R.endereco));
  assert.equal(await raizDoCaminho(R.folhas[5], 5, R.caminho(5).slice(1), 3), null, 'caminho curto');
  const comNo33 = R.caminho(5); comNo33[2] = new Uint8Array(33);
  assert.equal(await raizDoCaminho(R.folhas[5], 5, comNo33, 3), null, 'nó de 33 bytes');
});

await test('multiprova: confere, e recusa nó a mais, nó a menos e nó de 33 bytes', async () => {
  const idx = [3, 4, 5, 700];
  const nos = multiprova(R, idx);
  const pares = idx.map((i) => ({ indice: i, folha: R.folhas[i] }));
  assert.equal(toHex(await raizDaMultiprova(pares, nos, 3)), toHex(R.endereco));
  assert.equal(await raizDaMultiprova(pares, [...nos, h32(9)], 3), null);
  assert.equal(await raizDaMultiprova(pares, nos.slice(1), 3), null);
  assert.equal(await raizDaMultiprova(pares, [new Uint8Array(33), ...nos.slice(1)], 3), null);
});

await test('assinatura de raiz: a chave n assina a mensagem com outpoint, tipo, endereço e chave', async () => {
  const txid = h32(7), gasto = h32(8);
  const msg = await sighashRaiz(txid, 0, gasto, 1, 3, R.endereco, 42);
  const sig = await wotsSign(R.mestra, 42, msg);
  assert.equal(toHex(await wotsAddressFromSig(sig, msg)), toHex(R.enderecosWots[42]));
  const outra = await sighashRaiz(txid, 0, gasto, 2, 3, R.endereco, 42);
  assert.notEqual(toHex(outra), toHex(msg), 'outro outpoint, outra mensagem');
});

await test('taxa do destravamento: 0,01% para baixo, sem mínimo', () => {
  assert.deepEqual([500e8, 1e8, 9999, 1].map(taxaDestravar), [5e6, 1e4, 0, 0]);
});

await test('ativação: 90% de uma janela trava, ativa uma janela depois; abaixo disso nunca liga', () => {
  const P = { inicio: 10, janela: 10, limiar: 9 };
  const sinal = (h) => `pool ${SINAL_RAIZ} x`;
  const comum = () => 'BlunMiner';
  // janela 10..19 com 9 sinais → travada; ativa na janela 30..39
  const textos = (h) => (h >= 10 && h <= 18 ? sinal(h) : comum(h));
  assert.deepEqual(estadoAtivacao(textos, 25, P), { estado: 'travada', ativaEm: 30 });
  assert.deepEqual(estadoAtivacao(textos, 30, P), { estado: 'ativa', ativaEm: 30 });
  // 8 sinais em cada janela → nunca liga
  const poucos = (h) => ((h - 10) % 10 < 8 ? sinal(h) : comum(h));
  assert.deepEqual(estadoAtivacao(poucos, 500, P), { estado: 'esperando', ativaEm: null });
  // antes do início, sinais não contam
  assert.deepEqual(estadoAtivacao((h) => sinal(h), 9, P), { estado: 'esperando', ativaEm: null });
});

console.log(`\n${passed} testes do Endereço Raiz (parte 1) passaram`);
