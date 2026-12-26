// blokund and the Root Address proposal (docs/ENDERECO-RAIZ.md): the node reads every new format, pays fixed addresses,
// signs a return address on every payment and recovers coins stuck behind a one-time key. Dormant on every public network.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';

installRuntime();
const { networkParams } = await import('../lib/networks.mjs');
const { encodeAddress, decodeAddress } = await import('../lib/addr.mjs');
const { trackOutputAddresses } = await import('../lib/chainview.mjs');
const { ExchangeWallet } = await import('../lib/wallet.mjs');
const { History } = await import('../lib/history.mjs');
const { Chain, memoryChainStore } = await import('../../src/core/chain.js');
const { criarRaiz } = await import('../../src/core/raiz.js');
const { decodeTx, encodeTx, txidOf } = await import('../../src/core/tx.js');
const { KeyWallet, memoryKeyStore } = await import('../../src/core/keys.js');
const { seedToPhrase } = await import('../../src/core/seed.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const u = await import('../../tests/raiz-util.mjs');
const { startNode, startRelay, waitFor } = await import('./harness.mjs');
const { ATIVA_EM, COIN, NET, chave, minerar, moedaSimples, moedasDaRaiz, pagar, saidaRaiz, vazios } = u;

let n = 0;
const t = async (name, fn) => { const t0 = performance.now(); await fn(); n++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); };
const ok = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const net = { ...NET, name: 'regtest' }, LOJA = await criarRaiz(new Uint8Array(32).fill(5), 3), kLoja = `3:${toHex(LOJA.endereco)}`;
const alvo = (r, valor) => ({ addrHex: toHex(r.endereco), type: r.tipo, value: BigInt(valor), text: encodeAddress(net, r.endereco, r.tipo) });
const comum = async (i, valor) => { const a = (await chave(i)).addr; return { addrHex: toHex(a), type: 1, value: BigInt(valor), text: encodeAddress(net, a) }; };
const falha = (p, re, code) => assert.rejects(p, (e) => { assert.match(e.message, re); if (code) assert.equal(e.code, code); return true; });
const arquivo = () => join(mkdtempSync(join(tmpdir(), 'blokund-raiz-')), 'wallet.log');
console.log('blokund · root address tests');

async function no({ rede = net, file = arquivo(), seed = null, cadeia = null, policy = {} } = {}) {
  const chain = cadeia ?? new Chain(memoryChainStore(), { net: rede, clock: () => 2_100_000_000 });
  const seen = trackOutputAddresses(chain);
  if (!cadeia) await chain.init();
  const w = new ExchangeWallet({ net: rede, file, chain, seenAddresses: seen, policy: { spendMinConf: 1, keypool: 12, ...policy } });
  await w.open({ restoreSeed: seed });
  const enviar = async (bytes) => { const r = await chain.addTx(bytes); assert.ok(['aceita', 'duplicada'].includes(r.status), r.reason); return r; };
  const bloco = async () => { const m = await chain.template((await chave(900)).addr); const r = ok(await minerar(chain, { txs: m.txs.slice(1), taxas: m.fees })); await w.exclusive(() => w.notePicks()); return r; };
  const ganhar = async (addrHex) => { const r = ok(await minerar(chain, { cb: [{ value: 50 * COIN, addr: fromHex(addrHex) }] })); return { txid: r.cbId, idx: 0, value: 50 * COIN }; };
  return { chain, w, file, enviar, bloco, ganhar, seen };
}
const ativo = async (o) => { const x = await no(o); await vazios(x.chain, ATIVA_EM - x.chain.height - 1); return x; };
const novo = async (w) => (await w.newAddress()).addrHex;
const lerTx = (hex) => decodeTx(fromHex(hex), 0, { raiz: true }).tx;

await t('public networks: mainnet counts from block 3,200; without the proposal, fixed addresses are unknown', async () => {
  assert.deepEqual({ ...networkParams('mainnet').raiz }, { inicio: 3200, janela: 1008, limiar: 907 }); const main = { ...networkParams('mainnet'), raiz: null }; assert.equal(networkParams('testnet').raiz, null); assert.equal(networkParams('regtest', { genesisTime: 1 }).raiz, null);
  assert.throws(() => encodeAddress(main, LOJA.endereco, 3), /unknown address type/);
  const comRaiz = { ...main, raiz: { inicio: 1, janela: 4, limiar: 4 } }, texto = encodeAddress(comRaiz, LOJA.endereco, 3); assert.equal(decodeAddress(main, texto).error, 'unsupported address type'); assert.equal(decodeAddress(comRaiz, texto).type, 3);
  for (const tipo of [3, 4, 5]) { const { addressToText } = await import('../../src/core/address.js'); assert.equal(encodeAddress({ ...comRaiz }, LOJA.endereco, tipo), await addressToText(LOJA.endereco, tipo), 'same text as the app'); }
  assert.throws(() => encodeAddress(comRaiz, LOJA.endereco, 6), /unknown/);
});

await t('before activation: payments are byte-for-byte version 1, and fixed addresses are refused before any key is used', async () => {
  const x = await no(); await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); assert.equal(x.chain.estadoRaiz().estado, 'travada');
  await falha(x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar), /not active/, -5); assert.equal(x.w.used.size, 0);
  const r = await x.w.send({ outputs: [await comum(10, COIN)] }, x.enviar), i = x.w.intents.get(r.txid); assert.equal(i.unsignedHex.slice(0, 2), '01'); assert.equal(i.signedHex.length / 2, ExchangeWallet.txSize(1, 2));
});

await t('withdrawal to a fixed address, twice to the same one; every payment carries its own return address', async () => {
  const x = await ativo(); for (let i = 0; i < 3; i++) await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); const voltas = new Set();
  for (const v of [30, 20]) { const r = await x.w.send({ outputs: [alvo(LOJA, v * COIN)] }, x.enviar), tx = lerTx(x.w.intents.get(r.txid).signedHex); assert.equal(tx.version, 2); assert.equal(tx.devolucao.type, 1); voltas.add(toHex(tx.devolucao.addr)); assert.ok(x.w.isMine(toHex(tx.devolucao.addr))); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid)); }
  assert.equal(voltas.size, 2); assert.deepEqual(moedasDaRaiz(x.chain, LOJA).map((m) => m.value).sort(), [20 * COIN, 30 * COIN]);
  await falha(x.w.send({ outputs: [alvo(LOJA, 999)] }, x.enviar), /at least 0\.01/, -8); const usadas = x.w.used.size;
  x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await falha(x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar), /full/, -5); x.chain.raizes.set(kLoja, { comum: 510, coinbase: 0 });
  await x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar); await x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar); await falha(x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar), /full/, -5); assert.equal(x.w.used.size, usadas + 2, 'counts payments still waiting');
});

await t('the 50 BLUN attack: the fixed address fills before the block; the node shows the coins and recovers them', async () => {
  const x = await ativo(); await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); const r = await x.w.send({ outputs: [alvo(LOJA, 20 * COIN)], requestId: 'wd-1' }, x.enviar);
  assert.equal(x.w.isDead(r.txid), false); assert.deepEqual(await x.w.recover(x.enviar), []);
  x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); assert.ok(!x.chain.txLoc.has(r.txid)); assert.equal(x.w.isDead(r.txid), true);
  assert.equal(x.w.balances().recoverable, BigInt(50 * COIN)); assert.deepEqual(x.w.pendingOwn(), [], 'a dead payment is not re-announced');
  const [v] = await x.w.recover(x.enviar); assert.deepEqual([v.kind, v.amount, v.fee, v.of], ['return', 50 * COIN - 500_000, 500_000, r.txid]); await x.bloco(); assert.equal(x.w.balances().spendable, BigInt(50 * COIN - 500_000)); assert.equal(x.w.balances().recoverable, 0n);
  assert.equal((await x.w.send({ outputs: [alvo(LOJA, 20 * COIN)], requestId: 'wd-1' }, x.enviar)).duplicate, true, 'the same request never pays twice');
  await x.w.send({ outputs: [await comum(11, 40 * COIN)], requestId: 'wd-1b' }, x.enviar); await x.bloco(); assert.equal(x.w.balances().spendable, BigInt(10 * COIN - 500_000));
});

await t('second deposit at a one-time address that already paid: recovered; before the key signs it is only reported', async () => {
  const x = await ativo(), a = await novo(x.w), fora = await moedaSimples(x.chain, 20); await x.ganhar(a); await vazios(x.chain, 3); await x.w.exclusive(() => x.w.notePicks());
  ok(await minerar(x.chain, { txs: [(await pagar([fora], [{ value: 10 * COIN, addr: fromHex(a) }, { value: 40 * COIN, addr: (await chave(21)).addr }])).bytes] }));
  assert.equal(x.w.balances().stranded, BigInt(10 * COIN)); assert.deepEqual(await x.w.recover(x.enviar), [], 'the first coin goes first'); await x.w.send({ outputs: [await comum(12, 45 * COIN)] }, x.enviar); await x.bloco();
  assert.equal(x.w.balances().recoverable, BigInt(10 * COIN)); const [v] = await x.w.recover(x.enviar); assert.deepEqual([v.kind, v.amount, v.fee], ['second-deposit', 10 * COIN - 100_000, 100_000]); await x.bloco();
  assert.equal(x.w.balances().spendable, BigInt(15 * COIN - 100_000));
});

await t('restart: journal keeps the return keys; locked wallet shows coins but does not sign', async () => {
  const x = await ativo(); await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); await x.w.send({ outputs: [alvo(LOJA, 20 * COIN)] }, x.enviar); x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); x.w.close();
  const y = await no({ file: x.file, cadeia: x.chain }); assert.equal(y.w.balances().recoverable, BigInt(50 * COIN)); await y.w.encrypt('senha de teste longa'); await falha(y.w.recover(y.enviar), /walletpassphrase/, -13);
  await y.w.unlock('senha de teste longa', 60); await y.w.recover(y.enviar); await y.bloco(); assert.equal(y.w.balances().spendable, BigInt(50 * COIN - 500_000)); y.w.close();
});

await t('restored from the phrase, in the node and in the app: returned coins and app-style change are found and spendable', async () => {
  const x = await ativo(), seed = Uint8Array.from(x.w.seedBytes), a = await novo(x.w); await x.ganhar(a); const fora = await moedaSimples(x.chain, 20); await vazios(x.chain, 3); await x.w.send({ outputs: [alvo(LOJA, 20 * COIN)] }, x.enviar);
  x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); await x.w.recover(x.enviar); await x.bloco();
  ok(await minerar(x.chain, { txs: [(await pagar([fora], [{ value: 10 * COIN, addr: fromHex(a) }, { value: 40 * COIN, addr: (await chave(22)).addr }])).bytes] }));
  const y = await no({ cadeia: x.chain, seed }); await falha(y.w.recover(y.enviar), /re-scanned/); assert.equal((await y.w.reconcileRestore()).done, true); assert.equal(y.w.balances().spendable, BigInt(50 * COIN - 500_000)); assert.equal(y.w.balances().recoverable, BigInt(10 * COIN));
  const app = new KeyWallet(memoryKeyStore()); await app.restore(await seedToPhrase(seed), x.chain); await app.sincronizarRaizes(x.chain); assert.equal(app.balance(x.chain).spendable, 50 * COIN - 500_000); assert.equal(app.balance(x.chain).travado, 10 * COIN);
  await y.w.recover(y.enviar); await y.bloco(); const p = await app.pay(x.chain, (await chave(23)).addr, 5 * COIN, 1000); await y.enviar(p.bytes); await y.bloco();
  const z = await no({ cadeia: x.chain, seed }); await z.w.reconcileRestore(); assert.equal(z.w.balances().spendable, BigInt(45 * COIN - 500_000 - 1000), 'change made by the app'); assert.equal(z.w.balances().recoverable, BigInt(10 * COIN - 100_000), 'both returns went to one address: the app spent one, the other is recovered next'); await z.w.recover(z.enviar); await z.bloco(); assert.equal(z.w.balances().recoverable, 0n); await z.w.send({ outputs: [await comum(24, 54 * COIN)] }, z.enviar); await z.bloco();
});

await t('encrypted restore that needs the seed to find a returned coin waits for the passphrase', async () => {
  const x = await ativo(), seed = Uint8Array.from(x.w.seedBytes); await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); await x.w.send({ outputs: [alvo(LOJA, 20 * COIN)] }, x.enviar); x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); await x.w.recover(x.enviar); await x.bloco();
  const w = new ExchangeWallet({ net, file: arquivo(), chain: x.chain, seenAddresses: x.seen, policy: { keypool: 12 } }); await w.open({ restoreSeed: seed, passphrase: 'senha de teste longa' }); assert.ok(w.locked);
  const r = await w.reconcileRestore(); assert.equal(r.done, false); assert.match(r.reason, /can only be found with the seed/); await w.unlock('senha de teste longa', 60); assert.equal((await w.reconcileRestore()).done, true); assert.equal(w.balances().pendingConfirmations + w.balances().spendable, BigInt(50 * COIN - 500_000)); w.close();
});

await t('a payment out of the mempool that can still confirm is never recovered, only re-announced; old payments are not touched', async () => {
  const x = await no(); await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); const v1 = await x.w.send({ outputs: [await comum(30, COIN)] }, x.enviar); x.chain.mempool.delete(v1.txid); await vazios(x.chain, ATIVA_EM - x.chain.height); assert.equal(x.w.isDead(v1.txid), false); assert.deepEqual(x.w.pendingOwn().map((p) => p.txid), [v1.txid]);
  const y = await ativo(); await y.ganhar(await novo(y.w)); await vazios(y.chain, 3); let bytes; const p = await y.w.send({ outputs: [alvo(LOJA, COIN)] }, async (b) => { bytes = b; }); y.w.coinsCache = null;
  assert.equal(y.w.balances().recoverable, 0n); assert.equal(y.w.balances().keyUsed, BigInt(50 * COIN)); assert.deepEqual(await y.w.recover(y.enviar), []); assert.deepEqual(y.w.pendingOwn().map((q) => q.txid), [p.txid]);
  const s = await y.chain.addTx(bytes, { simular: true }); assert.equal(s.status, 'aceita'); assert.equal(y.chain.mempool.size, 0, 'a dry run stores nothing'); const ruim = bytes.slice(); ruim[600] ^= 1; assert.equal((await y.chain.addTx(ruim, { simular: true })).status, 'inválida');
});

await t('consolidation and a 254-output batch in the new format fit and confirm; history does not list returns as deposits', async () => {
  const x = await ativo(); for (let i = 0; i < 4; i++) await x.ganhar(await novo(x.w)); await vazios(x.chain, 3); await x.w.send({ outputs: [], kind: 'consolidate' }, x.enviar); await x.bloco(); assert.equal(x.w.balances().spendable, BigInt(200 * COIN));
  const outs = []; for (let i = 0; i < 253; i++) outs.push(await comum(2000 + i, 100_000)); outs.push(alvo(LOJA, 7 * COIN)); const r = await x.w.send({ outputs: outs }, x.enviar); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid));
  const p = await x.w.send({ outputs: [alvo(LOJA, COIN)] }, x.enviar); x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); const [v] = await x.w.recover(x.enviar); await x.bloco();
  const h = new History({ chain: x.chain, net, wallet: x.w, decodeTxBytes: (b) => decodeTx(b, 0, { raiz: true }) }), g = h.getTransaction(v.txid); assert.deepEqual(g.details, []); assert.equal(h.getTransaction(p.txid).blokun_state, 'dead'); assert.ok(!h.listTransactions('*', 1000, 0).some((l) => l.txid === v.txid && l.category === 'receive'));
});

await t('over RPC: decode, validate, testmempoolaccept and send between two nodes through a relay', async () => {
  const relay = await startRelay({ ratePerMinute: 100_000, raiz: ['blokun-regtest'] }), args = ['-regtestraiz=1,4,4', '-spendminconf=1']; const a = await startNode({ relays: [relay.url], args, name: 'a' }), b = await startNode({ relays: [relay.url], args, name: 'b' });
  try {
    await a.rpc('blokun_generate', 25); await waitFor(async () => (await b.rpc('getblockcount')) === 25, { what: 'b to sync' });
    const rede = { hrp: 'rblk1', name: 'regtest', raiz: {} }, loja = encodeAddress(rede, LOJA.endereco, 3), v = await a.rpc('validateaddress', loja); assert.deepEqual([v.isvalid, v.type, v.blokun_fixed, v.blokun_active, v.blokun_room], [true, 'fixed-1024', true, true, 512]);
    const s = await a.rpc('blokun_send', { [loja]: '1.5' }, 'rpc-1'); assert.equal(s.state, 'mempool'); const bruto = await a.rpc('getrawtransaction', s.txid, true); assert.equal(bruto.version, 2); assert.ok(bruto.blokun_return.startsWith('rblk1')); assert.ok(bruto.vout.some((o) => o.scriptPubKey.type === 'fixed-1024')); assert.equal((await a.rpc('decoderawtransaction', bruto.hex)).txid, s.txid);
    await waitFor(async () => (await b.rpc('getrawmempool')).includes(s.txid), { what: 'v2 payment through the relay' }); await a.rpc('blokun_generate', 1); await waitFor(async () => (await b.rpc('getblockcount')) === 26, { what: 'block with a v2 payment' });
    const v2 = await b.rpc('validateaddress', loja); assert.equal(v2.blokun_room, 511); assert.equal(v2.blokun_used, false, 'may receive again'); assert.deepEqual(await a.rpc('blokun_recover'), { recovered: [] });
    const [t1] = await b.rpc('testmempoolaccept', [bruto.hex]); assert.equal(t1.allowed, false); assert.equal(t1['reject-reason'], 'txn-already-known');
    const ruim = lerTx(bruto.hex); ruim.inputs[0].sigs[0][5] ^= 1; const [t2] = await b.rpc('testmempoolaccept', [toHex(encodeTx(ruim))]); assert.equal(t2.allowed, false);
    const antes = await b.rpc('getmempoolinfo'); assert.equal(antes.size, 0); await assert.rejects(a.rpc('blokun_send', { [loja]: '0.000001' }, 'rpc-2'), (e) => e.code === -8);
  } finally { await a.stop(); await b.stop(); await relay.close(); }
});

console.log(`\n${n} root address tests passed`);
process.exit(0);
