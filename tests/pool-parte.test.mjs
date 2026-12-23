// Testes do formato da parte (Parte 2). Rodar: node tests/pool-parte.test.mjs
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { encodeTx, txidOf, decodeTx } from '../src/core/tx.js';
import { encodeHeader, merkleRoot } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { dividir } from '../src/pool/divisao.js';
import { encodeMeta, decodeMeta, encodeLista, decodeLista, extraDaParte, ramoDaCoinbase, raizPeloRamo, encodeParte, decodeParte, conferirEstrutura, EXTRA_BYTES } from '../src/pool/parte.js';

const BLUN = 100_000_000n;
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const rnd = () => new Uint8Array(randomBytes(32));
const hex = (u) => Buffer.from(u).toString('hex');
let ok = 0;
const t = async (nome, fn) => { await fn(); ok++; console.log('✓', nome); };

const metaBase = (k = 0) => ({ anterior: h32('ant' + k), altura: 1000 + k, raiz: h32('raiz' + k), bits: 0x1e00ffff, tios: [] });

/** Monta uma parte completa e coerente, com nTx transações no bloco (a coinbase + nTx-1 txids quaisquer). */
async function montarParte(meta, nTx = 1) {
  const a = { tipo: 1, addr: h32('pag') };
  const { saidas } = dividir({ total: 50n * BLUN, partes: [{ ...a, peso: 5n }, { tipo: 1, addr: h32('outro'), peso: 3n }], autor: a, taxa: { tipo: 1, addr: h32('taxa') }, semente: h32('sem') });
  const cbTx = { coinbase: { height: 420, extra: await extraDaParte(meta) }, outputs: saidas };
  const coinbase = encodeTx(cbTx);
  const txid = await txidOf(cbTx);
  const txids = [txid, ...Array.from({ length: nTx - 1 }, rnd)];
  const cabecalho = encodeHeader({ prev: h32('prev'), merkle: await merkleRoot(txids), time: 1797000000, bits: 0x1d00ffff, nonce: new Uint8Array(8) });
  return { cabecalho, coinbase, ramo: await ramoDaCoinbase(txids), meta };
}

await t('Meta vai e volta igual (0 a 3 tios)', async () => {
  for (let n = 0; n <= 3; n++) {
    const m = { ...metaBase(n), tios: Array.from({ length: n }, (_, i) => h32('tio' + i)) };
    const d = decodeMeta(encodeMeta(m));
    assert.equal(hex(d.anterior), hex(m.anterior));
    assert.equal(d.altura, m.altura);
    assert.equal(hex(d.raiz), hex(m.raiz));
    assert.equal(d.bits, m.bits);
    assert.deepEqual(d.tios.map(hex), m.tios.map(hex));
  }
});

await t('Meta inválida é recusada (4 tios, tamanhos errados, versão)', async () => {
  assert.throws(() => encodeMeta({ ...metaBase(), tios: [rnd(), rnd(), rnd(), rnd()] }));
  assert.throws(() => encodeMeta({ ...metaBase(), anterior: new Uint8Array(31) }));
  assert.throws(() => encodeMeta({ ...metaBase(), raiz: new Uint8Array(33) }));
  assert.throws(() => encodeMeta({ ...metaBase(), bits: 0 }));
  const b = encodeMeta(metaBase());
  const v = b.slice(); v[0] = 1; assert.throws(() => decodeMeta(v));
  assert.throws(() => decodeMeta(b.slice(0, b.length - 1)));
  assert.throws(() => decodeMeta(new Uint8Array([...b, 0])));
});

await t('Compromisso BKP1 cabe na coinbase (36 de 64 bytes)', async () => {
  const e = await extraDaParte(metaBase());
  assert.equal(e.length, EXTRA_BYTES);
  assert.equal(Buffer.from(e.slice(0, 4)).toString(), 'BKP1');
  assert.equal(hex(e.slice(4)), hex(await sha256(encodeMeta(metaBase()))));
});

await t('txid da coinbase = SHA-256 dos bytes (base do ramo de Merkle)', async () => {
  const p = await montarParte(metaBase());
  const { tx } = decodeTx(p.coinbase);
  assert.equal(hex(await txidOf(tx)), hex(await sha256(p.coinbase)));
});

await t('Ramo de Merkle reconstrói a raiz para blocos de 1 a 33 transações', async () => {
  for (let n = 1; n <= 33; n++) {
    const txids = Array.from({ length: n }, rnd);
    const ramo = await ramoDaCoinbase(txids);
    assert.equal(hex(await raizPeloRamo(txids[0], ramo)), hex(await merkleRoot(txids)), `n=${n}`);
  }
});

await t('Parte completa vai e volta e passa na conferência (1, 2, 5 e 17 transações)', async () => {
  for (const n of [1, 2, 5, 17]) {
    const p = await montarParte(metaBase(n), n);
    const d = decodeParte(encodeParte(p));
    const r = await conferirEstrutura(d);
    assert.equal(r.tx.coinbase.height, 420);
    assert.equal(BigInt(r.tx.outputs[0].value), 1n * BLUN); // taxa de 2% continua sendo a primeira saída
  }
});

await t('Trocar a lista de pagamento depois de minerar é detectado', async () => {
  const p = await montarParte(metaBase(), 3);
  const roubo = { ...p, meta: { ...p.meta, raiz: h32('lista do ladrão') } };
  await assert.rejects(conferirEstrutura(decodeParte(encodeParte(roubo))), /BKP1/);
});

await t('Mexer em qualquer campo da meta é detectado', async () => {
  const p = await montarParte(metaBase(), 2);
  const variações = [
    { ...p.meta, altura: p.meta.altura + 1 },
    { ...p.meta, bits: p.meta.bits + 1 },
    { ...p.meta, anterior: h32('outra') },
    { ...p.meta, tios: [h32('tio falso')] },
  ];
  for (const m of variações) await assert.rejects(conferirEstrutura({ ...p, meta: m }), /BKP1/);
});

await t('Coinbase trocada (outras saídas) quebra a raiz de Merkle', async () => {
  const p = await montarParte(metaBase(), 4);
  const { tx } = decodeTx(p.coinbase);
  tx.outputs = [{ value: 50n * BLUN, type: 1, addr: h32('só pra mim') }];
  await assert.rejects(conferirEstrutura({ ...p, coinbase: encodeTx(tx) }), /Merkle/);
});

await t('Ramo adulterado ou cabeçalho com outra raiz é recusado', async () => {
  const p = await montarParte(metaBase(), 6);
  const ramo = p.ramo.map((r) => r.slice()); ramo[1][0] ^= 1;
  await assert.rejects(conferirEstrutura({ ...p, ramo }), /Merkle/);
  const cab = p.cabecalho.slice(); cab[40] ^= 1;
  await assert.rejects(conferirEstrutura({ ...p, cabecalho: cab }), /Merkle/);
});

await t('Coinbase com bytes sobrando é recusada', async () => {
  const p = await montarParte(metaBase());
  await assert.rejects(conferirEstrutura({ ...p, coinbase: new Uint8Array([...p.coinbase, 0]) }), /sobrando/);
});

await t('Pacote truncado em qualquer ponto ou com sobra é recusado', async () => {
  const b = encodeParte(await montarParte(metaBase(), 3));
  for (let i = 0; i < b.length; i++) assert.throws(() => decodeParte(b.slice(0, i)), undefined, `corte em ${i}`);
  assert.throws(() => decodeParte(new Uint8Array([...b, 0])));
  const v = b.slice(); v[0] = 9; assert.throws(() => decodeParte(v));
});

await t('Lixo aleatório nunca passa (2.000 tentativas)', async () => {
  for (let i = 0; i < 2000; i++) {
    const lixo = new Uint8Array(randomBytes(50 + (i % 400)));
    try { await conferirEstrutura(decodeParte(lixo)); assert.fail('lixo aceito'); } catch (e) { assert.notEqual(e.message, 'lixo aceito'); }
  }
});

await t('Lista de endereços vai e volta; repetido, vazia, grande demais e tamanho errado são recusados', async () => {
  const ends = Array.from({ length: 100 }, (_, i) => ({ tipo: 1, addr: h32('l' + i) }));
  const b = encodeLista(ends);
  assert.equal(b.length, 2 + 33 * 100);
  assert.deepEqual(decodeLista(b).map((e) => hex(e.addr)), ends.map((e) => hex(e.addr)));
  for (const tipo of [0, 3, 77, 255]) { // tipo que a rede recusa: nenhum bloco conseguiria pagar
    assert.throws(() => encodeLista([{ tipo, addr: ends[0].addr }]), /endereço inválido/);
    const ruim = b.slice(); ruim[2] = tipo; assert.throws(() => decodeLista(ruim), /endereço inválido/);
  }
  assert.equal(decodeLista(encodeLista([{ tipo: 2, addr: ends[0].addr }])).length, 1, 'o tipo 2 (dois aparelhos) continua valendo');
  assert.throws(() => encodeLista([]));
  assert.throws(() => encodeLista([ends[0], ends[0]]));
  assert.throws(() => encodeLista(Array.from({ length: 256 }, (_, i) => ({ tipo: 1, addr: h32('x' + i) }))));
  assert.throws(() => decodeLista(b.slice(0, -1)));
  const dup = b.slice(); dup.set(dup.slice(2, 35), 35); assert.throws(() => decodeLista(dup));
});

console.log(`\nPool · parte: ${ok} testes passaram.`);
