// Exemplos oficiais em bytes e leitores do Endereço Raiz sob entradas estragadas.
// Rode com: node --no-warnings tests/raiz-vetores.test.mjs        (VOLTAS=200000 para a rodada longa)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarVetores } from '../tools/vetores-raiz.mjs';
import { decodeTx, encodeTx, txidOf, verifyTxSigs } from '../src/core/tx.js';
import { decodeBlock, encodeBlock, encodeHeader } from '../src/core/block.js';
import { decodeLista, decodeMeta, decodeParte, encodeLista, encodeListaRaizes, encodeMeta, encodeParte } from '../src/pool/parte.js';
import { fromHex, toHex } from '../src/core/bytes.js';

const V = JSON.parse(readFileSync(new URL('../docs/vetores/endereco-raiz.json', import.meta.url), 'utf8')), VOLTAS = +(process.env.VOLTAS ?? 4000);
let ok = 0; const t = async (n, f) => { const t0 = performance.now(), r = await f(); ok++; console.log(`  ✓ ${n}${r ? ` · ${r}` : ''} (${(performance.now() - t0).toFixed(0)} ms)`); };
let semente = 20261225; const sorte = (n) => { semente = (semente * 1103515245 + 12345) % 2147483648; return Math.floor(semente / 2147483648 * n); };
const RAIZ = { raiz: true };

await t('os exemplos guardados saem iguais do código', async () => assert.deepEqual(await gerarVetores(), V));
await t('cada exemplo: lê, escreve igual, mesmo número e assinaturas válidas; com a proposta desligada, só a versão 1 comum', async () => {
  for (const c of V.transacoes) {
    const b = fromHex(c.bytes), { tx, off } = decodeTx(b, 0, RAIZ), txid = await txidOf(tx); assert.equal(off, b.length); assert.equal(toHex(encodeTx(tx)), c.bytes); assert.equal(toHex(txid), c.txid);
    const m = tx.inputs.map((e) => c.moedas_gastas.find((x) => x.txid === toHex(e.prevTxid) && x.indice === e.prevIndex));
    assert.equal(await verifyTxSigs(tx, txid, m.map((x) => fromHex(x.endereco)), m.map((x) => x.tipo)), null, c.nome);
    assert.throws(() => decodeTx(b, 0, { raiz: false }), Error, c.nome);
  }
});

const txs = V.transacoes.map((c) => fromHex(c.bytes)), cab = { version: 1, prev: new Uint8Array(32), merkle: new Uint8Array(32), time: 1, bits: 0x1f00ffff, nonce: new Uint8Array(8) };
const coinbase = encodeTx({ coinbase: { height: 9, extra: new Uint8Array(43) }, inputs: [], outputs: [{ value: 5e9, type: 5, addr: new Uint8Array(32) }] });
const addr = (n) => ({ tipo: 1, addr: new Uint8Array(32).fill(n) }), meta = { anterior: new Uint8Array(32).fill(3), altura: 9, raiz: new Uint8Array(32).fill(4), bits: 0x1f00ffff, tios: [new Uint8Array(32).fill(5)] };
const parte = { cabecalho: encodeHeader(cab), coinbase, ramo: [new Uint8Array(32).fill(6)], meta };
const casos = [
  ['transação', txs, (b) => { const r = decodeTx(b, 0, RAIZ); return r.off === b.length ? encodeTx(r.tx) : null; }],
  ['bloco', [encodeBlock(cab, [coinbase, ...txs]), encodeBlock(cab, [coinbase])], (b) => { const r = decodeBlock(b, RAIZ); return encodeBlock(r.header, r.txs.map((x) => x.bytes ?? encodeTx(x.tx))); }],
  ['lista da pool', [encodeLista([1, 2, 3, 4].map(addr)), encodeListaRaizes({ tipo: 5, addr: addr(1).addr }, { tipo: 5, addr: addr(2).addr })], (b) => { const l = decodeLista(b, RAIZ); return l[0].tipo === 5 ? encodeListaRaizes(...l) : encodeLista(l); }],
  ['parte da pool', [encodeParte(parte), encodeParte({ ...parte, ramo: [], meta: { ...meta, tios: [] } })], (b) => encodeParte(decodeParte(b))],
  ['meta da parte', [encodeMeta(meta)], (b) => encodeMeta(decodeMeta(b))],
];
function estragar(b) {
  let x = b.slice();
  for (let k = 1 + sorte(3); k > 0; k--) {
    const q = sorte(6), i = sorte(Math.min(x.length, sorte(2) ? 200 : x.length)) || 0;
    if (q === 0) x[i] ^= 1 << sorte(8); else if (q === 1) x[i] = sorte(256); else if (q === 2) x = x.slice(0, i);
    else if (q === 3) { const y = new Uint8Array(x.length + 1 + sorte(40)); y.set(x); y.fill(sorte(256), x.length); x = y; }
    else if (q === 4) x[i] = [0, 1, 127, 128, 254, 255][sorte(6)]; else { const n = sorte(64); x = Uint8Array.from([...x.slice(0, i), ...x.slice(i + n)]); }
    if (!x.length) return x;
  }
  return x;
}
for (const [nome, bons, ler] of casos) await t(`${nome}: ${VOLTAS} entradas estragadas dão erro limpo ou são lidas de um jeito só`, () => {
  let lidas = 0, pior = 0;
  for (const b of bons) assert.equal(toHex(ler(b)), toHex(b), 'preparo');
  for (let i = 0; i < VOLTAS; i++) {
    const x = sorte(20) ? estragar(bons[sorte(bons.length)]) : Uint8Array.from({ length: sorte(400) }, () => sorte(256)), t0 = performance.now(); let y;
    try { y = ler(x); } catch (e) { assert.equal(e.constructor, Error, `${nome}: ${e.stack}`); y = undefined; }
    pior = Math.max(pior, performance.now() - t0);
    if (y) { lidas++; assert.equal(toHex(y), toHex(x), 'o mesmo conteúdo só se escreve de um jeito'); }
  }
  return `${lidas} ainda legíveis, pior ${pior.toFixed(1)} ms`;
});
console.log(`\n${ok} testes do Endereço Raiz (exemplos em bytes) passaram`);
