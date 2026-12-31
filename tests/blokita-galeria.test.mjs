// A galeria descobre sozinha quando a primeira Blokita nasce, lendo os blocos do relay. Aqui ela é comparada com a cadeia de verdade.
//   node tests/blokita-galeria.test.mjs
import assert from 'node:assert/strict';
import { SINAL_RAIZ } from '../src/core/raiz.js';
import { textEncoder, toHex } from '../src/core/bytes.js';
import { Acervo, lerBloco } from '../src/monolito/acervo.js';
import { encodeProva } from '../src/pool/prova.js';
import { encodeListaRaizes, extraDaParte, raizDaLista } from '../src/pool/parte.js';
import { COIN, NET, bloco, minerar, nova, saidaRaiz } from './raiz-util.mjs';

let ok = 0; const t = async (nome, fn) => { await fn(); ok++; console.log('  ✓ ' + nome); };
const net = { ...NET, raiz: { inicio: 5, janela: 10, limiar: 9 } }, P = net.raiz, R = { tipo: 5, endereco: textEncoder.encode('galeria'.padEnd(32, '.')) }, minha = () => ({ cb: [saidaRaiz(R, 50 * COIN)] });
const anda = async (c, ate, op = () => ({})) => { while (c.height < ate) { const r = await minerar(c, op(c.height + 1)); assert.equal(r.status, 'aceito', r.reason); } };
/** Um relay com tudo o que a cadeia já viu, inclusive ramos perdidos. some: hashes que ele não entrega. */
function relay(c, { some = new Set(), provas = new Map() } = {}) {
  const R_ = { pedidos: 0, blocos: 0, async blocos_({ alturas, hashes }) { R_.pedidos++; const l = [...c.entries.values()].filter((e) => e.height && !some.has(toHex(e.hash)) && (alturas ? alturas.includes(e.height) : hashes.includes(toHex(e.hash)))).map((e) => e.bytes); R_.blocos += l.length; return l; }, async provas_(hs) { return hs.filter((x) => provas.has(x)).map((hex) => ({ hex, bytes: provas.get(hex) })); } }; return R_;
}
const novo = (r, op = {}) => new Acervo({ regra: P, blocos: r.blocos_, provas: r.provas_, ...op });
const ponta = (c) => c.tip.bytes;

await t('lê o bloco igual à cadeia: hash, anterior, hora, altura, texto e quem achou', async () => {
  const c = await nova(net); await anda(c, 24); const r = await minerar(c, minha()); const e = r.entry, b = await lerBloco(e.bytes);
  assert.deepEqual([b.x, b.prev, b.h, b.hora, b.bits, b.tipo, toHex(b.addr)], [r.hex, e.prevHex, 25, e.header.time, e.header.bits, 5, toHex(R.endereco)]); assert.deepEqual([...b.extra], [...e.txs[0].tx.coinbase.extra]);
  await assert.rejects(lerBloco(e.bytes.slice(0, 90))); const v = e.bytes.slice(); v[86] = 1; await assert.rejects(lerBloco(v), /coinbase/);
});
await t('em cada altura, a galeria e a cadeia concordam sobre a ativação', async () => {
  for (const avisos of [10, 9, 8, 0]) { const c = await nova(net), r = relay(c);
    for (let h = 1; h <= 40; h++) { await anda(c, h, (n) => ({ texto: n < 15 && n - 5 >= avisos ? 'nada' : SINAL_RAIZ })); const a = novo(r); await a.chega(ponta(c)); assert.equal(a.ativaEm, c.estadoRaiz().ativaEm, `${avisos} avisos, bloco ${h}`); } }
});
await t('antes do bloco da ativação não há peça; no primeiro, ela aparece com quem achou', async () => {
  const c = await nova(net), a = novo(relay(c)); let primeira = null;
  while (!primeira) { const n = c.height + 1; const r = await minerar(c, n >= 25 ? minha() : {}); await a.chega(r.entry.bytes); const l = await a.pecas({ quantas: 5 }); if (l.length) primeira = l; else assert.ok(n < 25, `bloco ${n}`); }
  assert.equal(primeira.length, 1); assert.deepEqual([primeira[0].h, primeira[0].tipo, toHex(primeira[0].addr)], [25, 5, toHex(R.endereco)]); assert.equal(primeira[0].demorou, primeira[0].hora - c.entryAt(24).header.time);
});
await t('bloco achado por endereço antigo não vira peça, como na carteira', async () => {
  const c = await nova(net), a = novo(relay(c)); await anda(c, 34, (n) => (n >= 25 && n % 3 === 0 ? minha() : {})); await a.chega(ponta(c));
  assert.deepEqual((await a.pecas({ quantas: 50 })).map((b) => b.h), [33, 30, 27]); assert.equal(a.fim, true);
});
await t('em páginas: da mais nova para a mais antiga, sem repetir e sem pular', async () => {
  const c = await nova(net), r = relay(c), a = novo(r); await anda(c, 90, (n) => (n >= 25 ? minha() : {})); await a.chega(ponta(c)); const antes = r.blocos, vistas = [];
  for (let l; (l = await a.pecas({ quantas: 7, abaixo: vistas.at(-1)?.h })).length;) { assert.ok(l.length <= 7); vistas.push(...l); if (vistas.length === 7) assert.ok(r.blocos - antes < 30, 'a primeira página não baixa a história'); }
  assert.deepEqual(vistas.map((b) => b.h), Array.from({ length: 66 }, (_, i) => 90 - i));
});
await t('peça da pool: aparece quando a prova de quem achou chega, e prova trocada não vale', async () => {
  const c = await nova(net), provas = new Map(), a = novo(relay(c, { provas })), R2 = { tipo: 5, endereco: textEncoder.encode('galeria-2'.padEnd(32, '.')) }; await anda(c, 24);
  const R3 = new Uint8Array(32).fill(9), pool = async (raiz) => { const lista = encodeListaRaizes({ tipo: 5, addr: raiz.endereco }, { tipo: 5, addr: R3 }), meta = { anterior: new Uint8Array(32), altura: 7, raiz: await raizDaLista(lista), bits: 0x207fffff, tios: [] }; return { lista, meta, extra: await extraDaParte(meta, true) }; };
  const p = await pool(R2), q = await pool(R), { encodeBlock, merkleRoot, encodeHeader, compactToTarget, hashMeetsTarget } = await import('../src/core/block.js'), { encodeTx, txidOf } = await import('../src/core/tx.js'), { createHash } = await import('node:crypto');
  const cb = { coinbase: { height: 25, extra: p.extra }, inputs: [], outputs: minha().cb }, pai = c.tip, H = { prev: pai.hash, merkle: await merkleRoot([await txidOf(cb)]), time: pai.header.time + 60, bits: c.nextBits(pai), nonce: new Uint8Array(8) };
  for (let n = 0; ; n++) { new DataView(H.nonce.buffer).setUint32(4, n); if (hashMeetsTarget(new Uint8Array(createHash('sha256').update(encodeHeader(H)).digest()), compactToTarget(H.bits))) break; }
  const bytes = encodeBlock(H, [encodeTx(cb)]), r = await c.addBlock(bytes); assert.equal(r.status, 'aceito', r.reason); await a.chega(bytes);
  assert.deepEqual(await a.pecas({ quantas: 5 }), [], 'sem prova, não se sabe quem achou'); provas.set(r.hex, encodeProva(q.meta, q.lista)); assert.deepEqual(await a.pecas({ quantas: 5 }), [], 'prova de outro bloco');
  provas.set(r.hex, encodeProva(p.meta, p.lista)); const l = await a.pecas({ quantas: 5 }); assert.equal(l.length, 1); assert.equal(toHex(l[0].addr), toHex(R2.endereco));
});
await t('troca de ramo: a peça do bloco perdido sai, a do novo entra', async () => {
  const c = await nova(net), a = novo(relay(c)); await anda(c, 30, (n) => (n >= 25 ? minha() : {})); await a.chega(ponta(c)); const velha = (await a.pecas({ quantas: 1 }))[0].x;
  let pai = c.entryAt(27); for (let i = 0; i < 5; i++) { const b = await bloco(c, { pai, ...minha() }); const r = await c.addBlock(b.bytes); assert.ok(!/inv/.test(r.status), r.reason); pai = c.entries.get(r.hex); if (i === 2) { await a.chega(pai.bytes); assert.equal((await a.pecas({ quantas: 1 }))[0].x, velha, 'empate: fica o que já estava'); } }
  await a.chega(ponta(c)); const l = await a.pecas({ quantas: 50 }); assert.deepEqual(l.map((b) => b.x), l.map((b) => toHex(c.entryAt(b.h).hash))); assert.equal(l[0].h, 32); assert.ok(!l.some((b) => b.x === velha));
});
await t('bloco que falta no relay: a galeria espera, nunca adivinha', async () => {
  const c = await nova(net), some = new Set(), a = novo(relay(c, { some })); await anda(c, 30, (n) => (n >= 25 ? minha() : {})); some.add(toHex(c.entryAt(9).hash)); await a.chega(ponta(c)); assert.equal(a.ativaEm, null); assert.deepEqual(await a.pecas({ quantas: 5 }), []);
  some.clear(); await a.chega(ponta(c)); assert.equal(a.ativaEm, 25); assert.equal((await a.pecas({ quantas: 9 })).length, 6);
});
await t('aba que dormiu: volta e alcança a ponta com poucos pedidos', async () => {
  const c = await nova(net), r = relay(c), a = novo(r); await anda(c, 26, (n) => (n >= 25 ? minha() : {})); await a.chega(ponta(c)); await anda(c, 326, minha); const n = r.pedidos; await a.chega(ponta(c)); const l = await a.pecas({ quantas: 12 }); assert.equal(l[0].h, 326); assert.equal(l.length, 12); assert.ok(r.pedidos - n <= 4, `${r.pedidos - n} pedidos`);
});
await t('peça pela altura: a mesma da lista, sem baixar a história', async () => {
  const c = await nova(net), r = relay(c), a = novo(r); await anda(c, 200, (n) => (n >= 25 && n % 2 ? minha() : {})); await a.chega(ponta(c)); const n = r.blocos;
  for (const h of [25, 77, 193, 199]) assert.equal((await a.peca(h)).x, toHex(c.entryAt(h).hash)); assert.ok(r.blocos - n < 60, `${r.blocos - n} blocos`); for (const h of [24, 26, 200, 201, NaN]) assert.equal(await a.peca(h), null, String(h));
});
console.log(`${ok} testes da galeria`);
