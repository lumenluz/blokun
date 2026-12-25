// Pagamentos que esperam a conferência: ordem justa entre tipos, relays e moedas.
// Rode com: node --no-warnings tests/fila-justa.test.mjs
import assert from 'node:assert/strict';
import { FilaPagamentos, MAX_ESPERA, MAX_ESPERA_BYTES, PARTES } from '../src/transport/fila-pagamentos.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { toBase64, toHex } from '../src/core/bytes.js';
import { KIND_TX, NostrSync, TX_BUDGET } from '../src/transport/nostr.js';
import { createHash } from 'node:crypto';

let ok = 0; const t = async (n, f) => { await f(); ok++; console.log(`  ✓ ${n}`); };
const item = (id, moeda = id, n = 10) => ({ id, x: id, moeda, bytes: new Uint8Array(n) });
const zero32 = () => crypto.getRandomValues(new Uint8Array(32));

await t('fila: tudo que entra sai uma vez, sem repetir', () => {
  const f = new FilaPagamentos(), vistos = new Set(); let n = 0;
  for (const tipo of Object.keys(PARTES)) for (const r of ['a', 'b']) for (let i = 0; i < 50; i++) { assert.ok(f.entra(r, tipo, item(`${tipo}${r}${i}`, 'm' + i % 7))); n++; }
  assert.equal(f.entra('a', 'moeda', item('moedaa0', 'm0')), false); assert.equal(f.tamanho, n);
  for (let s; (s = f.sai());) { assert.ok(!vistos.has(s.id)); vistos.add(s.id); }
  assert.equal(vistos.size, n); assert.equal(f.tamanho, 0);
});
await t('fila: respeita o teto de quantidade e de bytes, e sempre aceita ao menos um', () => {
  const f = new FilaPagamentos(); for (let i = 0; i < 5000; i++) f.entra('a', 'moeda', item('x' + i)); assert.equal(f.tamanho, MAX_ESPERA);
  const g = new FilaPagamentos(); for (let i = 0; i < 100; i++) g.entra('a', 'moeda', item('x' + i, 'x' + i, 60_000)); assert.ok(g.tamanho * 60_000 <= MAX_ESPERA_BYTES && g.tamanho > 10);
  const h = new FilaPagamentos(); h.entra('a', 'moeda', item('g', 'g', MAX_ESPERA_BYTES * 2)); assert.equal(h.tamanho, 1);
});
await t('fila: moeda repetida não atrasa as outras', () => {
  let perdeu = 0, espera = 0;
  for (let k = 0; k < 200; k++) {
    const f = new FilaPagamentos(); f.entra('a', 'moeda', item('bom')); for (let i = 0; i < 1500; i++) f.entra('a', 'moeda', item('r' + i, 'mesma'));
    let n = 1, s; while ((s = f.sai()) && s.id !== 'bom') n++; if (!s) perdeu++; espera += n;
  }
  assert.equal(perdeu, 0); assert.ok(espera / 200 < 4, `espera média ${espera / 200}`);
});
await t('fila: relay cheio não atrasa quem vem por outro', () => {
  let espera = 0; for (let k = 0; k < 200; k++) { const f = new FilaPagamentos(); for (let i = 0; i < 1000; i++) f.entra('a', 'moeda', item('r' + i)); f.entra('b', 'moeda', item('bom')); let n = 1; while (f.sai().id !== 'bom') n++; espera += n; }
  assert.ok(espera / 200 < 4);
});
await t('fila: cada tipo recebe a sua parte, e o menor nunca fica sem vez', () => {
  const f = new FilaPagamentos(), c = { moeda: 0, minha: 0, desconhecida: 0 }; let id = 0;
  for (let i = 0; i < 20_000; i++) { for (const tipo of Object.keys(PARTES)) f.entra('a', tipo, item('i' + id++)); c[f.sai().tipo]++; }
  for (const [tipo, p] of Object.entries(PARTES)) assert.ok(Math.abs(c[tipo] / 20_000 - p / 10) < 0.02, `${tipo} ${c[tipo]}`);
});

const NET = { ...NETWORKS.teste, id: 'blokun-fila', pow: { algo: 'sha256' }, powLimitBits: 4, coinbaseMaturity: 3, trabalhoMinimo: null, genesisTime: 1_796_860_800, maxFutureSeconds: 1e9 };
const cadeia = () => new Chain(memoryChainStore(), { net: NET, clock: () => NET.genesisTime + 1e6 }).init();
const mestre = await cadeia(), carteira = new KeyWallet(memoryKeyStore()); await carteira.createNew();
const minerar = async (addr) => {
  const tpl = await mestre.template(addr, 't'), hb = tpl.headerBytes.slice(), v = new DataView(hb.buffer);
  for (let x = 0; ; x++) { v.setUint32(77, x); if (hashMeetsTarget(new Uint8Array(createHash('sha256').update(hb).digest()), tpl.target)) break; }
  assert.equal((await mestre.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs))).status, 'aceito');
};
for (let i = 0; i < 12; i++) await minerar(await carteira.minerAddress());
for (let i = 0; i < 3; i++) await minerar(zero32());
const copia = async () => { const c = await cadeia(); for (let i = 1; i <= mestre.height; i++) await c.addBlock(mestre.entryAt(i).bytes); return c; };
const eu = zero32(), pagos = []; for (let i = 0; i < 8; i++) { const p = await carteira.pay(mestre, i === 7 ? eu : zero32(), 1e8, 0); await mestre.addTx(p.bytes); pagos.push(p.bytes); }
const falso = (entradas, addr = zero32()) => encodeTx({ coinbase: null, inputs: entradas.map(([prevTxid, prevIndex]) => ({ prevTxid, prevIndex, sig: crypto.getRandomValues(new Uint8Array(1120)) })), outputs: [{ value: 1000, addr }] });
const inventado = (addr) => falso([[zero32(), 0]], addr);
async function aparelho(retainFor = null) {
  const c = await copia(), sync = new NostrSync(c, { relays: [], retainFor }); sync.running = true;
  const liga = (url) => { const con = { url, state: 'conectado', ws: { send() {}, close() {} } }; sync.conns.set(url, con); return con; };
  const A = liga('a'), B = liga('b');
  const chega = async (con, bytes, autor = toHex(zero32())) => sync._onMessage(con, JSON.stringify(['EVENT', 'blokun', { kind: KIND_TX, pubkey: autor, tags: [['t', NET.id], ['x', toHex(await txidOf(decodeTx(bytes).tx))]], content: toBase64(bytes) }]));
  const calmo = async (ms = 20_000) => { const t0 = Date.now(); while ((sync.filaTx.tamanho || sync.proximoTx || sync.conferindoTx) && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 10)); };
  return { c, sync, A, B, chega, calmo };
}
const hex = async (b) => toHex(await txidOf(decodeTx(b).tx));

await t('moedas de um pagamento: existe, gasta na cadeia, gasta na fila e desconhecida', async () => {
  const c = await copia(), k = decodeTx(pagos[0]).tx.inputs.map((e) => `${toHex(e.prevTxid)}:${e.prevIndex}`);
  assert.equal(c.moedasDe(k), 'existe'); await c.addTx(pagos[0]); assert.equal(c.moedasDe(k), 'gasta');
  assert.equal(c.moedasDe([`${await hex(pagos[0])}:0`]), 'existe', 'troco ainda sem bloco'); assert.equal(c.moedasDe([`${'ab'.repeat(32)}:0`]), 'desconhecida');
  assert.equal(c.moedasDe([`${c.entryAt(1).txs[0].txidHex}:99`]), 'gasta'); assert.equal(c.moedasDe([...k, `${'ab'.repeat(32)}:0`]), 'gasta');
  c.mempool.delete(await hex(pagos[0])); assert.equal(c.moedasDe(k), 'existe', 'saiu da fila, a moeda volta');
});
await t('entra na hora, sem esperar', async () => { const a = await aparelho(); for (const p of pagos) await a.chega(a.A, p); await a.calmo(); assert.equal(a.c.mempool.size, pagos.length); });
await t('cada pagamento vai para a fila do seu tipo', async () => {
  const a = await aparelho((x) => x === toHex(eu)), tipos = [], orig = a.sync.filaTx.entra.bind(a.sync.filaTx); a.sync.filaTx.entra = (r, tipo, i) => { tipos.push(tipo); return orig(r, tipo, i); };
  for (const b of [pagos[0], pagos[7], inventado(), inventado(eu)]) await a.chega(a.A, b);
  assert.deepEqual(tipos, ['moeda', 'minha', 'desconhecida', 'desconhecida']); await a.calmo();
});
await t('o mesmo pagamento por dois relays é conferido uma vez; e o limite por segundo vale', async () => {
  const a = await aparelho(); let n = 0; const orig = a.c.addTx.bind(a.c); a.c.addTx = (...v) => { n++; return orig(...v); };
  a.sync.budget.tokens = -2; const i = inventado(); await a.chega(a.A, i); await a.chega(a.B, i); await a.calmo(); assert.equal(n, 1);
  n = 0; const muitos = Array.from({ length: 250 }, () => inventado()); const t0 = Date.now(); a.sync.budget = { tokens: TX_BUDGET.burst, at: t0 };
  for (const b of muitos) await a.chega(a.A, b); await new Promise((r) => setTimeout(r, 500));
  const teto = TX_BUDGET.burst + TX_BUDGET.perSecond * (Date.now() - t0) / 1000 + 1; assert.ok(n <= teto && n >= TX_BUDGET.burst, `${n} conferidos, teto ${teto}`); a.sync.stop();
});
await t('troco que chega antes do pagamento de origem entra assim que a origem chega', async () => {
  const outra = await copia(); await outra.addTx(pagos[2]); const a = await aparelho();
  const filho = falso([[await txidOf(decodeTx(pagos[2]).tx), 0]]); await a.chega(a.A, filho); await a.calmo(); assert.equal(a.c.pendingTx.size, 1);
  await a.chega(a.B, pagos[2]); await a.calmo(); assert.ok(a.c.mempool.has(await hex(pagos[2]))); assert.equal(a.c.pendingTx.size, 0, 'o filho foi conferido de novo');
});
await t('parar limpa a espera; pagamento já aceito não gasta a vez de novo', async () => {
  const a = await aparelho(); await a.chega(a.A, pagos[3]); await a.calmo(); const antes = a.sync.budget.tokens; await a.chega(a.B, pagos[3]); await a.calmo(); assert.ok(a.sync.budget.tokens >= antes);
  a.sync.budget.tokens = 0; for (let i = 0; i < 50; i++) await a.chega(a.A, inventado()); assert.ok(a.sync.filaTx.tamanho > 0); a.sync.stop(); assert.equal(a.sync.filaTx.tamanho, 0); assert.equal(a.sync.timerTx, null);
});
console.log(`\n${ok} casos · 0 falhas`); process.exit(0);
