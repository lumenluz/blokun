// Fila de pagamentos sob ataque. Regras locais de quem monta o bloco; o que é um bloco válido não muda.
import assert from 'node:assert/strict';
import { Chain, memoryChainStore, MAX_MEMPOOL_TXS } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { toHex } from '../src/core/bytes.js';

const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 };
let serie = 0;
const id = () => { const u = new Uint8Array(32); new DataView(u.buffer).setUint32(0, ++serie); return u; };
async function cadeia(alturaFalsa = 200) {
  const c = await new Chain(memoryChainStore(), { net: NET, clock: () => NET.genesisTime + 100_000 }).init();
  Object.defineProperty(c, 'height', { value: alturaFalsa });       // só a idade das moedas importa aqui
  c._verifyPaymentSignatures = async () => null;                     // assinatura não é o assunto deste teste
  return c;
}
/** Moeda confirmada e um pagamento que a gasta. */
function moeda(c, valor, altura) { const t = id(), addr = id(); c.utxo.set(toHex(t) + ':0', { value: valor, addr, addrHex: toHex(addr), height: altura, coinbase: false, type: 1 }); return { t, i: 0, valor }; }
const { encodeTx, txidOf } = await import('../src/core/tx.js');
async function pagamento(entradas, taxa, saidas = 1) {
  const total = entradas.reduce((s, e) => s + e.valor, 0) - taxa, cada = Math.floor(total / saidas);
  const tx = { coinbase: null, inputs: entradas.map((e) => ({ prevTxid: e.t, prevIndex: e.i, sig: new Uint8Array(1120), sigs: [new Uint8Array(1120)] })), outputs: Array.from({ length: saidas }, (_, k) => ({ value: k ? cada : total - cada * (saidas - 1), type: 1, addr: id() })) };
  const t = await txidOf(tx); return { bytes: encodeTx(tx), hex: toHex(t), saida: (k = 0) => ({ t, i: k, valor: tx.outputs[k].value }) };
}
const noBloco = async (c) => { const tpl = await c.template(id()); const lista = tpl.txs.slice(1).map((b) => [...c.mempool.values()].find((m) => m.bytes === b).txidHex); return { tpl, lista }; };
let ok = 0; const t = async (nome, fn) => { await fn(); ok++; console.log(`  ✓ ${nome}`); };
const inundar = async (c, n, taxa = 0) => { for (let i = 0; i < n; i++) assert.equal((await c._addTx((await pagamento([moeda(c, 1000 + taxa, 199)], taxa)).bytes, { quiet: true, noRetry: true })).status, 'aceita'); };

await t('fila cheia de lixo sem taxa: um pagamento com taxa entra e vai no próximo bloco', async () => {
  const c = await cadeia(); await inundar(c, MAX_MEMPOOL_TXS);
  const p = await pagamento([moeda(c, 5e8, 150)], 2000);
  assert.equal((await c._addTx(p.bytes)).status, 'aceita');
  assert.ok(c.mempool.size <= MAX_MEMPOOL_TXS);
  const { lista } = await noBloco(c); assert.ok(lista.length < 300); assert.ok(lista.includes(p.hex));
});
await t('fila cheia de lixo sem taxa: um pagamento comum, também sem taxa, passa na frente do lixo recém-criado', async () => {
  const c = await cadeia(); await inundar(c, MAX_MEMPOOL_TXS);
  const p = await pagamento([moeda(c, 5e8, 150)], 0);              // 5 BLUN parados há 50 blocos
  assert.equal((await c._addTx(p.bytes)).status, 'aceita');
  const { lista } = await noBloco(c); assert.ok(lista.length < 300); assert.ok(lista.includes(p.hex));
});
await t('lixo não expulsa pagamento comum', async () => {
  const c = await cadeia(); const bons = [];
  for (let i = 0; i < 50; i++) { const p = await pagamento([moeda(c, 1e8, 100 + i)], 0); bons.push(p.hex); await c._addTx(p.bytes, { quiet: true, noRetry: true }); }
  await inundar(c, MAX_MEMPOOL_TXS - 50);
  for (let i = 0; i < 300; i++) await c._addTx((await pagamento([moeda(c, 1000, 199)], 0)).bytes, { quiet: true, noRetry: true });
  assert.ok(bons.every((h) => c.mempool.has(h)));
  const { lista } = await noBloco(c); assert.ok(lista.length < 300); assert.ok(bons.every((h) => lista.includes(h)));
});
await t('o pagamento de que outro depende vai antes, e a taxa do filho puxa o pai', async () => {
  const c = await cadeia();
  const pai = await pagamento([moeda(c, 5000, 199)], 0); await c._addTx(pai.bytes);
  await inundar(c, 300, 100);
  const filho = await pagamento([pai.saida()], 4000); await c._addTx(filho.bytes);
  const { lista } = await noBloco(c); assert.ok(lista.length < 300);
  assert.ok(lista.includes(pai.hex) && lista.indexOf(filho.hex) > lista.indexOf(pai.hex));
});
await t('pagamento deste aparelho nunca é expulso', async () => {
  const c = await cadeia(); const meu = await pagamento([moeda(c, 1000, 200)], 0);
  await c._addTx(meu.bytes, { remember: true });
  await inundar(c, MAX_MEMPOOL_TXS - 1);
  for (let i = 0; i < 20; i++) await c._addTx((await pagamento([moeda(c, 9000, 150)], 900)).bytes, { quiet: true, noRetry: true });
  assert.ok(c.mempool.has(meu.hex));
});
await t('expulsar um pagamento leva os que dependem dele', async () => {
  const c = await cadeia(); const pai = await pagamento([moeda(c, 1000, 199)], 0); await c._addTx(pai.bytes);
  const filho = await pagamento([pai.saida()], 0); await c._addTx(filho.bytes);
  await inundar(c, MAX_MEMPOOL_TXS - 2, 5);
  for (let i = 0; i < 3; i++) await c._addTx((await pagamento([moeda(c, 1e6, 150)], 500)).bytes, { quiet: true, noRetry: true });
  assert.ok(!(c.mempool.has(filho.hex) && !c.mempool.has(pai.hex)), 'nunca fica um filho sem o pai');
});
await t('o bloco nunca passa do tamanho, não repete e traz sempre o pai antes (500 filas sorteadas)', async () => {
  let s = 12345; const r = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let caso = 0; caso < 500; caso++) {
    const c = await cadeia(); const saidas = [];
    for (let i = 0; i < 40; i++) {
      const pai = saidas.length && r() < 0.5 ? saidas.splice(Math.floor(r() * saidas.length), 1)[0] : moeda(c, 1e6, Math.floor(r() * 200));
      const p = await pagamento([pai], Math.floor(r() * 3) * 1000, 2);
      if ((await c._addTx(p.bytes, { quiet: true, noRetry: true })).status === 'aceita') saidas.push(p.saida(0), p.saida(1));
    }
    c.net = { ...NET, maxBlockBytes: 20_000 };
    const { tpl, lista } = await noBloco(c); assert.equal(new Set(lista).size, lista.length); assert.ok(lista.length);
    assert.ok(81 + tpl.txs.reduce((a, b) => a + b.length + 2, 0) <= 20_000);
    const vistos = new Set(); for (const h of lista) { for (const e of c.mempool.get(h).tx.inputs) { const p = toHex(e.prevTxid); if (c.mempool.has(p)) assert.ok(vistos.has(p), 'pai antes do filho'); } vistos.add(h); }
    assert.equal(tpl.fees, lista.reduce((a, h) => a + c.mempool.get(h).fee, 0));
  }
});
await t('dentro do bloco vale a ordem de chegada: a taxa escolhe quem entra, não quem vem antes', async () => {
  // Dois pagamentos para o mesmo endereço: carteiras e corretoras usam o primeiro. A ordem não pode mudar por causa da
  // taxa nem quando os mesmos pagamentos voltam para a fila numa troca de ramo.
  const c = await cadeia(); const chegada = [];
  for (const [valor, altura, taxa] of [[1000, 199, 0], [5e8, 10, 9000], [2e6, 150, 100], [1e6, 199, 0], [9e8, 1, 50]]) { const p = await pagamento([moeda(c, valor, altura)], taxa); chegada.push(p.hex); await c._addTx(p.bytes, { quiet: true, noRetry: true }); }
  assert.deepEqual((await noBloco(c)).lista, chegada);
});
await t('rápido com a fila cheia e com uma corrente de 2.000 pagamentos encadeados', async () => {
  const c = await cadeia(); let e = moeda(c, 1e9, 100);
  for (let i = 0; i < MAX_MEMPOOL_TXS; i++) { const p = await pagamento([e], 1); await c._addTx(p.bytes, { quiet: true, noRetry: true }); e = p.saida(); }
  const t0 = performance.now(); await c.template(id()); const ms = performance.now() - t0; assert.ok(ms < 1500, `${ms} ms`); console.log(`    montar o bloco: ${Math.round(ms)} ms`);
});
console.log(`Fila de pagamentos: ${ok} testes passaram`);
