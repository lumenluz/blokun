// blokund: one fixed deposit address per customer (Root Address proposal, dormant). Approved on 24 Dec 2026: at most 1,000
// addresses in a row without a deposit, 512 deposits per address, a new one at half; past the limit, a one-time address.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';

installRuntime();
const { decodeAddress } = await import('../lib/addr.mjs');
const { trackOutputAddresses } = await import('../lib/chainview.mjs');
const { ExchangeWallet, ROOT_GAP } = await import('../lib/wallet.mjs');
const { RootWorkers } = await import('../lib/root-workers.mjs');
const { History } = await import('../lib/history.mjs');
const { Chain, memoryChainStore } = await import('../../src/core/chain.js');
const { criarRaiz, resumirRaiz, abrirRaiz } = await import('../../src/core/raiz.js');
const { decodeTx, encodeTx } = await import('../../src/core/tx.js');
const { KeyWallet, memoryKeyStore } = await import('../../src/core/keys.js');
const { seedToPhrase } = await import('../../src/core/seed.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const { ATIVA_EM, COIN, NET, bloco: montar, chave, minerar, moedaSimples, pagar, vazios } = await import('../../tests/raiz-util.mjs');
const { startNode, startRelay, waitFor } = await import('./harness.mjs');

let n = 0;
const amt = (a) => JSON.stringify(a);
const t = async (name, fn) => { if (process.env.SO && !new RegExp(process.env.SO).test(name)) return; const t0 = performance.now(); await fn(); n++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); };
const ok = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const net = { ...NET, name: 'regtest' }, workers = new RootWorkers(2), arquivo = () => join(mkdtempSync(join(tmpdir(), 'blokund-dep-')), 'wallet.log');
/** Instant engine: addresses look real but cannot sign. For limits and bookkeeping only. */
const falso = { executores: () => [0, 1].map(() => ({ galho: async (m, c, p) => { await null; return new Uint8Array(createHash('sha256').update(m).update(`${p}`).digest()); }, fechar() {} })) };
const falha = (p, re, code) => assert.rejects(p, (e) => { assert.match(e.message, re); if (code) assert.equal(e.code, code); return true; });
const comum = async (i, valor) => { const a = (await chave(i)).addr; return { addrHex: toHex(a), type: 1, value: BigInt(valor), text: `one-time ${i}` }; };
console.log('blokund · fixed deposit address tests');

async function no({ file = arquivo(), seed = null, cadeia = null, policy = {}, motor = workers } = {}) {
  const chain = cadeia ?? new Chain(memoryChainStore(), { net, clock: () => 2_100_000_000 }), seen = trackOutputAddresses(chain);
  if (!cadeia) await chain.init();
  const w = new ExchangeWallet({ net, file, chain, seenAddresses: seen, rootWorkers: motor, policy: { spendMinConf: 1, keypool: 12, fixedPool: 2, ...policy } });
  await w.open({ restoreSeed: seed });
  const enviar = async (bytes) => { const r = await chain.addTx(bytes); assert.ok(['aceita', 'duplicada'].includes(r.status), r.reason); return r; };
  const bloco = async () => { const m = await chain.template((await chave(900)).addr); const r = ok(await minerar(chain, { txs: m.txs.slice(1), taxas: m.fees })); await w.exclusive(() => w.notePicks()); return r; };
  const h = new History({ chain, net, wallet: w, decodeTxBytes: (b) => decodeTx(b, 0, { raiz: true }) });
  return { chain, w, file, enviar, bloco, seen, h };
}
const ativo = async (o) => { const x = await no(o); await vazios(x.chain, Math.max(0, ATIVA_EM - x.chain.height - 1)); return x; };
const fixo = async (w, label) => { for (;;) { const d = await w.depositAddress(label); if (d.fixed || !['preparing'].includes(d.reason)) return d; await w.fillingRoots; } };
const alvo = (d) => { const a = decodeAddress(net, d.address); return { addr: a.addr, type: a.type, hex: a.hex }; };
/** Customers paying from outside: one block with all these payments. */
const depositar = async (x, moeda, itens, minConf = 0) => { const total = itens.reduce((s, [, v]) => s + v, 0), p = await pagar([moeda], [...itens.map(([d, value]) => ({ value, addr: alvo(d).addr, type: alvo(d).type })), { value: moeda.value - total, addr: (await chave(910 + (x.troco = (x.troco ?? 0) + 1))).addr }]); ok(await minerar(x.chain, { txs: [p.bytes] })); if (minConf > 1) await vazios(x.chain, minConf - 1); return p; };
const fora = async (x, i) => moedaSimples(x.chain, 700 + i);

await t('the workers give the same root and the same signing path as the reference', async () => {
  const s = new Uint8Array(32).fill(4), certo = resumirRaiz(await criarRaiz(s, 3, 2)), { montarRaiz } = await import('../../src/core/raiz-criar.js'); assert.deepEqual(await montarRaiz({ semente: s, tipo: 3, conta: 2, executores: workers.executores() }), certo);
  const a = await abrirRaiz(s, certo, [5, 700]), b = await abrirRaiz(s, certo, [5, 700], { folhas: (...x) => workers.folhas(...x) }); for (const c of [5, 700]) assert.deepEqual(b.caminho(c), a.caminho(c)); assert.equal(ROOT_GAP, 1000);
});

await t('before activation: a one-time address per customer, the same one until it receives', async () => {
  const x = await no(), a = await x.w.depositAddress('ana'); assert.deepEqual([a.fixed, a.reason], [false, 'not-active']); assert.equal((await x.w.depositAddress('ana')).address, a.address); const b = await x.w.depositAddress('bia'); assert.notEqual(b.address, a.address);
  await depositar(x, await (async () => { const m = await fora(x, 1); await vazios(x.chain, 3); return m; })(), [[a, COIN]]); assert.notEqual((await x.w.depositAddress('ana')).address, a.address, 'one-time: a new one after the deposit'); assert.equal((await x.w.depositAddress('bia')).address, b.address);
  await falha(x.w.depositAddress(''), /label/, -8); assert.equal(x.w.info().fixed, 0);
});

await t('three deposits at one customer address: credited one by one, spent together, balance exact', async () => {
  const x = await ativo(), ms = [await fora(x, 1), await fora(x, 2)]; await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'), e = await fixo(x.w, 'bia'); assert.ok(d.fixed && e.fixed); assert.equal(d.deposits_left, 512); assert.notEqual(d.address, e.address); assert.equal((await x.w.depositAddress('ana')).address, d.address);
  const p = await depositar(x, ms[0], [[d, 10 * COIN], [d, 5 * COIN], [e, 7 * COIN]]); await depositar(x, ms[1], [[d, 3 * COIN]]);
  const linhas = x.h.listTransactions('*', 100, 0).filter((l) => l.category === 'receive'); assert.deepEqual(linhas.map((l) => [l.label, amt(l.amount)]), [['ana', '10.00000000'], ['ana', '5.00000000'], ['bia', '7.00000000'], ['ana', '3.00000000']]); assert.ok(linhas.every((l) => !l.blokun_stranded)); assert.equal(x.h.receivedBy(alvo(d).hex, 1), BigInt(18 * COIN)); void p;
  assert.equal((await x.w.depositAddress('ana')).deposits_left, 509); assert.equal(x.w.balances().spendable, 0n, 'fixed-address coins mature in 12 blocks'); assert.equal(x.w.balances().pendingConfirmations, BigInt(25 * COIN)); await vazios(x.chain, 12); assert.equal(x.w.balances().spendable, BigInt(25 * COIN)); assert.equal(x.w.balances().stranded, 0n);
  const r = await x.w.send({ outputs: [await comum(30, 24 * COIN)] }, x.enviar), tx = decodeTx(fromHex(x.w.intents.get(r.txid).signedHex), 0, { raiz: true }).tx; assert.equal(tx.inputs.length, 4); assert.equal(tx.grupos.length, 1, 'three coins of one address share the proof'); assert.equal(tx.devolucao, null, 'only root coins: they go back to their own address'); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid)); assert.equal(x.w.balances().spendable, BigInt(COIN));
  const m = await fora(x, 3); await vazios(x.chain, 3); await depositar(x, m, [[d, 2 * COIN]], 13); const q = await x.w.send({ outputs: [await comum(31, 3 * COIN - 1000)] }, x.enviar); assert.ok(decodeTx(fromHex(x.w.intents.get(q.txid).signedHex), 0, { raiz: true }).tx.devolucao, 'mixed payment carries a return address'); await x.bloco(); assert.ok(x.chain.txLoc.has(q.txid));
});

await t('the coin changes key while the payment is being built: refused, nothing signed', async () => {
  const x = await ativo(), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'), p = await depositar(x, m, [[d, 10 * COIN]], 13), u = x.chain.utxo.get(`${toHex(p.txid ?? x.chain.entries.get(x.chain.best[x.chain.height - 12]).txs[1].txid)}:0`); assert.equal(u.chave, 0); x.w.findOrphans = async () => { u.chave = 9; return { transacoes: [], desde: 0 }; };
  await falha(x.w.send({ outputs: [await comum(39, COIN)] }, x.enviar), /changed/); assert.equal(x.w.rootUsed.size, 0); assert.equal(x.w.intents.size, 0);
});

await t('half used: the customer gets a new address and the old one keeps working', async () => {
  const x = await ativo(), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'), nome = `3:${alvo(d).hex}`; x.chain.raizes.set(nome, { comum: 255, coinbase: 0 }); assert.equal((await fixo(x.w, 'ana')).address, d.address);
  x.chain.raizes.set(nome, { comum: 256, coinbase: 0 }); const e = await fixo(x.w, 'ana'); assert.ok(e.fixed); assert.notEqual(e.address, d.address); assert.equal((await fixo(x.w, 'ana')).address, e.address); x.chain.raizes.set(nome, { comum: 1, coinbase: 0 }); await depositar(x, m, [[d, COIN]]); assert.equal(x.h.receivedBy(alvo(d).hex, 1), BigInt(COIN));
});

await t('limit: after 5 unused in a row (1,000 in production) the next customer gets a one-time address, until a confirmed deposit frees it', async () => {
  const x = await ativo({ motor: falso, policy: { rootGap: 5, fixedPool: 3, spendMinConf: 3 } }), m = await fora(x, 1); await vazios(x.chain, 3); const ds = []; for (let i = 0; i < 5; i++) { const d = await fixo(x.w, `c${i}`); assert.ok(d.fixed, `c${i}`); ds.push(d); }
  const s = await fixo(x.w, 'c5'); assert.deepEqual([s.fixed, s.reason], [false, 'limit']); assert.equal((await fixo(x.w, 'c5')).address, s.address); assert.equal((await fixo(x.w, 'c2')).address, ds[2].address, 'who already has one keeps it'); const k2 = `3:${alvo(ds[2]).hex}`; x.chain.raizes.set(k2, { comum: 300, coinbase: 0 }); assert.equal((await fixo(x.w, 'c2')).address, ds[2].address, 'past half, but there is no new one: keeps the one that still has room'); x.chain.raizes.delete(k2); await x.w.fillRoots(); assert.ok(x.w.info().fixed <= 5, 'does not even create past the limit');
  await depositar(x, m, [[ds[2], COIN]]); assert.equal((await fixo(x.w, 'c5')).fixed, false, 'one confirmation can still be undone'); await vazios(x.chain, 2); const f = await fixo(x.w, 'c5'); assert.ok(f.fixed); for (const c of ['c6', 'c7']) assert.ok((await fixo(x.w, c)).fixed); assert.equal((await fixo(x.w, 'c8')).reason, 'limit');
});

await t('restart, and a locked wallet: addresses already created keep flowing, then one-time ones; labels survive', async () => {
  const x = await ativo({ motor: falso }), d = await fixo(x.w, 'ana'); await x.w.fillRoots(); await x.w.encrypt('senha de teste longa'); const e = await x.w.depositAddress('bia'), f = await x.w.depositAddress('caio'); assert.ok(e.fixed && f.fixed); const g = await x.w.depositAddress('duda'); assert.deepEqual([g.fixed, g.reason], [false, 'preparing']); x.w.close();
  const y = await no({ file: x.file, cadeia: x.chain, motor: falso }); for (const [l, a] of [['ana', d], ['bia', e], ['caio', f], ['duda', g]]) assert.equal((await y.w.depositAddress(l)).address, a.address, l); await y.w.unlock('senha de teste longa', 60); await y.w.fillRoots(); const h = await y.w.depositAddress('duda'); assert.ok(h.fixed); assert.equal(new Set([d, e, f, h].map((q) => q.address)).size, 4); y.w.close();
});

await t('restored from the 17 words: finds every used address inside the limit, never hands an old one to another customer', async () => {
  const x = await ativo({ policy: { rootGap: 3, fixedPool: 1 } }), seed = Uint8Array.from(x.w.seedBytes), m = await fora(x, 1), m2 = await fora(x, 2); await vazios(x.chain, 3); const d0 = await fixo(x.w, 'c0'), d1 = await fixo(x.w, 'c1'), d2 = await fixo(x.w, 'c2'); await depositar(x, m, [[d2, 9 * COIN], [d2, COIN]], 13); void d0;
  const y = await no({ cadeia: x.chain, seed, policy: { rootGap: 3, fixedPool: 1 } }); assert.equal((await y.w.reconcileRestore()).done, true); const antes = await y.w.depositAddress('novo'); assert.deepEqual([antes.fixed, antes.reason], [false, 'searching']); const passos = []; await y.w.searchRoots({ onProgress: (p) => passos.push(p.checked) }); assert.deepEqual(passos, [1, 2, 3, 4, 5, 6]);
  assert.equal(y.w.balances().spendable, BigInt(10 * COIN)); await y.w.send({ outputs: [await comum(32, 9 * COIN)] }, y.enviar); await y.bloco();
  assert.equal((await fixo(y.w, 'novo')).reason, 'limit', 'the three after the last used may belong to customers of the old wallet'); await depositar(y, m2, [[d1, COIN]]); assert.equal(y.h.receivedBy(alvo(d1).hex, 1), BigInt(COIN), 'an old customer deposits after the restore');
  await y.w.assignFixed({ [d1.address]: 'c1', [d2.address]: 'c2' }, { release: true }); assert.equal((await y.w.depositAddress('c1')).address, d1.address); const nv = await fixo(y.w, 'novo'); assert.ok(nv.fixed); assert.ok(![d0, d1, d2].some((q) => q.address === nv.address)); await falha(y.w.assignFixed({ [nv.address]: 'outro' }), /already belongs/, -8);
  y.w.close(); const z = await no({ file: y.file, cadeia: x.chain, policy: { rootGap: 3, fixedPool: 1 } }); assert.equal((await z.w.depositAddress('c1')).address, d1.address); assert.equal((await z.w.depositAddress('novo')).address, nv.address);
});

await t('restored when no fixed address had received yet: old addresses are still found and never go to another customer', async () => {
  const pol = { rootGap: 4, fixedPool: 1 }, x = await ativo({ motor: falso, policy: pol }), seed = Uint8Array.from(x.w.seedBytes), m = await fora(x, 1); await vazios(x.chain, 3); const a = await fixo(x.w, 'ana'), b = await fixo(x.w, 'bia');
  const y = await no({ cadeia: x.chain, seed, motor: falso, policy: pol }); await y.w.reconcileRestore(); await y.w.searchRoots(); const novo = await fixo(y.w, 'novo'); assert.ok(![a, b].some((q) => q.address === novo.address), 'would credit the deposit of ana to somebody else'); assert.equal(novo.reason, 'limit');
  const p = await pagar([m], [{ value: 50 * COIN, addr: alvo(b).addr, type: 3 }]); await y.enviar(p.bytes); assert.deepEqual(await y.w.assignFixed({ [a.address]: 'ana' }, { release: true }), { assigned: 1, released: 2 }); const n2 = await fixo(y.w, 'novo'); assert.ok(n2.fixed); assert.ok(![a, b].some((q) => q.address === n2.address), 'a deposit waiting for a block also counts'); await y.bloco(); assert.equal(y.h.receivedBy(alvo(b).hex, 1), BigInt(50 * COIN));
});

await t('scale: 200,000 customers with fixed addresses, each request stays fast', async () => {
  const x = await ativo({ motor: falso }), w = x.w; await fixo(w, 'c0'); const base = w.roots.get(w.customers.get('c0').root); await w.fillRoots(); const medir = async (nome) => { const l = []; for (let i = 0; i < 3; i++) { const t0 = performance.now(); assert.ok((await w.depositAddress(nome + i)).fixed); l.push(performance.now() - t0); } return Math.min(...l); }; w.policy = { ...w.policy, fixedPool: 12 }; await w.fillRoots(); const vazio = await medir('antes'); await w.fillRoots(); for (let i = 0; i < 200_000; i++) { const a = i.toString(16).padStart(40, 'a'); w.roots.set(a, { ...base, addr: a, conta: -1 - i, taken: true, owner: `v${i}` }); } w.policy.fixedPool = 0; const cheio = await medir('novo'); console.log(`    best of 3: ${vazio.toFixed(3)} ms for a new customer in an empty wallet, ${cheio.toFixed(3)} ms with 200,000`); assert.ok(cheio < 3 * vazio + 1, `grew with the number of customers: ${vazio} -> ${cheio} ms`);
});

await t('an old copy of the wallet file: an address that already received is not given to another customer', async () => {
  const x = await ativo({ motor: falso, policy: { fixedPool: 3 } }), m = await fora(x, 1); await vazios(x.chain, 3); const a = await fixo(x.w, 'ana'); await x.w.fillRoots(); const copia = arquivo(); copyFileSync(x.file, copia); const b = await fixo(x.w, 'bia'); await depositar(x, m, [[b, COIN]]); x.w.close();
  const y = await no({ file: copia, cadeia: x.chain, motor: falso, policy: { fixedPool: 3 } }), c = await fixo(y.w, 'caio'); assert.ok(c.fixed); assert.notEqual(c.address, b.address); assert.equal((await fixo(y.w, 'ana')).address, a.address); await y.w.assignFixed({ [b.address]: 'bia' }); assert.equal((await fixo(y.w, 'bia')).address, b.address);
});

await t('interrupted search resumes where it stopped', async () => {
  const x = await ativo({ motor: falso, policy: { rootGap: 6 } }), seed = Uint8Array.from(x.w.seedBytes), m = await fora(x, 1); await vazios(x.chain, 3); await depositar(x, m, [[await fixo(x.w, 'a'), COIN]]); const y = await no({ cadeia: x.chain, seed, motor: falso, policy: { rootGap: 6 } }); await y.w.reconcileRestore(); let k = 0;
  await assert.rejects(y.w.searchRoots({ onProgress: () => { if (++k === 3) throw new Error('stop'); } }), /stop/); y.w.close(); const z = await no({ file: y.file, cadeia: x.chain, motor: falso, policy: { rootGap: 6 } }), p = []; assert.equal((await z.w.depositAddress('q')).reason, 'searching'); await z.w.searchRoots({ onProgress: (q) => p.push(q.checked) }); assert.deepEqual(p, [4, 5, 6, 7]); assert.equal((await z.w.depositAddress('q')).reason, 'limit');
});

await t('reorganisation gives a signed key to another deposit: nothing is signed twice, the coin is unlocked and is not a new deposit', async () => {
  const x = await ativo(), m = await fora(x, 1), m2 = await fora(x, 2); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'), base = x.chain.tip; const pa = await pagar([m], [{ value: 50 * COIN, addr: alvo(d).addr, type: 3 }]), pb = await pagar([m2], [{ value: 20 * COIN, addr: alvo(d).addr, type: 3 }, { value: 30 * COIN, addr: (await chave(940)).addr }]);
  ok(await minerar(x.chain, { txs: [pa.bytes] })); await vazios(x.chain, 12); const r = await x.w.send({ outputs: [await comum(33, 45 * COIN)] }, x.enviar); const id = `3:${alvo(d).hex}:0`; assert.equal(x.w.rootUsed.get(id).txid, r.txid);
  let pai = base; for (let i = 0; i < 16; i++) pai = ok(await minerar(x.chain, { pai, txs: i === 0 ? [pb.bytes] : i === 1 ? [pa.bytes] : [] })).entry; assert.equal(x.chain.tipHex, pai.hex); x.w.coinsCache = null;
  const l = x.w.coins().filter((c) => c.type === 3); assert.deepEqual(l.map((c) => [c.value / COIN, c.chave, c.status]).sort(), [[20, 0, 'recoverable'], [50, 1, 'spendable']]); assert.ok(x.h.listTransactions('*', 1000, 0).every((q) => !q.blokun_stranded), 'a coin to unlock does not flag the other deposits of the address'); const [v] = await x.w.recover(x.enviar); assert.deepEqual([v.kind, v.amount, v.fee], ['unlock', 20 * COIN - 200_000, 200_000]); await x.bloco(); assert.ok(x.chain.txLoc.has(v.txid));
  assert.equal(x.h.listTransactions('*', 1000, 0).filter((q) => q.txid === v.txid).length, 0, 'the unlocked coin must not be credited again'); assert.equal(x.w.isDead(r.txid), true); await vazios(x.chain, 12); assert.equal(x.w.balances().spendable, BigInt(70 * COIN - 200_000)); await x.w.send({ outputs: [await comum(34, 69 * COIN)] }, x.enviar); await x.bloco(); assert.equal(x.w.balances().spendable, BigInt(COIN - 200_000));
});

await t('payment from a fixed address to a destination that fills up: unlocked back to the customer address', async () => {
  const x = await ativo(), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'); await depositar(x, m, [[d, 40 * COIN]], 13); const L = await criarRaiz(new Uint8Array(32).fill(5), 3), k = `3:${toHex(L.endereco)}`; const r = await x.w.send({ outputs: [{ addrHex: toHex(L.endereco), type: 3, value: BigInt(30 * COIN), text: 'loja' }] }, x.enviar); assert.deepEqual(await x.w.recover(x.enviar), []); const viva = x.chain.mempool.get(r.txid); x.chain.mempool.delete(r.txid); x.w.coinsCache = null; assert.deepEqual(await x.w.recover(x.enviar), [], 'out of the queue but it can still confirm'); await x.enviar(viva.bytes ?? fromHex(x.w.intents.get(r.txid).signedHex));
  x.chain.raizes.set(k, { comum: 512, coinbase: 0 }); await x.bloco(); assert.equal(x.w.isDead(r.txid), true); const [v] = await x.w.recover(x.enviar); assert.deepEqual([v.kind, v.amount], ['unlock', 40 * COIN - 400_000]); await x.bloco(); await vazios(x.chain, 12); assert.equal(x.w.balances().spendable, BigInt(40 * COIN - 400_000));
});

await t('another copy of the phrase signed: seen on chain, in a stale branch, or only in the relay archive; the key never signs again', async () => {
  for (const onde of ['cadeia', 'ramo', 'relay']) {
    const x = await ativo(), seed = Uint8Array.from(x.w.seedBytes), m = await fora(x, 1), m2 = await fora(x, 2); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'); const base = x.chain.tip, dep = await depositar(x, m, [[d, 40 * COIN]]); await vazios(x.chain, 12);
    const app = new KeyWallet(memoryKeyStore()); await app.restore(await seedToPhrase(seed), x.chain); await app.recuperarRaizes(x.chain); const p = await app.pay(x.chain, (await chave(35)).addr, 5 * COIN, 1000), id = `3:${alvo(d).hex}:0`; assert.equal(x.w.rootUsed.has(id), false);
    if (onde === 'cadeia') { await x.enviar(p.bytes); await falha(x.w.send({ outputs: [await comum(36, COIN)] }, x.enviar), /Insufficient|changed/); await x.w.syncUsed(); assert.ok(x.w.rootUsed.has(id)); continue; }
    const pb = await pagar([m2], [{ value: 20 * COIN, addr: alvo(d).addr, type: 3 }, { value: 30 * COIN, addr: (await chave(941)).addr }]); if (onde === 'ramo') { await x.enviar(p.bytes); await x.bloco(); } let pai = base; for (let i = 0; i < 17; i++) pai = ok(await minerar(x.chain, { pai, txs: i === 0 ? [pb.bytes] : [] })).entry; assert.equal(x.chain.tipHex, pai.hex); void dep; x.chain.mempool.clear(); x.w.coinsCache = null;
    let pedidos = 0; if (onde === 'relay') x.w.findOrphans = async () => { pedidos++; return { transacoes: [p.bytes, new Uint8Array(40), dep.bytes], desde: 0 }; }; else await x.w.syncUsed();
    if (onde === 'relay') { await falha(x.w.send({ outputs: [await comum(37, COIN)] }, x.enviar), /already used|Insufficient/); assert.equal(pedidos, 1); } assert.ok(x.w.rootUsed.has(id), onde); const [v] = await x.w.recover(x.enviar); assert.equal(v.kind, 'unlock'); assert.equal(v.amount, 20 * COIN - 200_000); await x.bloco(); assert.ok(x.chain.txLoc.has(v.txid));
  }
});

await t('relay archive: an empty answer only counts from a relay that declares it kept the history since the activation', async () => {
  const x = await ativo(), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'); await depositar(x, m, [[d, 40 * COIN]], 13);
  let n = 0, answer; x.w.findOrphans = async () => { n++; return answer; };
  const ativa = x.chain.estadoRaiz().ativaEm;
<<<<<<< HEAD
  for (const r of [null, { transacoes: [], desde: null }]) { answer = r; await falha(x.w.send({ outputs: [await comum(37, COIN)] }, x.enviar), /history.*spendunverified/s); assert.equal(x.w.intents.size, 0, 'nothing signed'); }
  assert.equal(n, 2, 'asked every time'); assert.equal(x.w.orphansAsked.size, 0);
  x.w.policy.spendUnverified = true; await x.w.send({ outputs: [await comum(37, COIN)] }, x.enviar); assert.equal(x.w.intents.size, 1, 'the operator can accept the risk');
  for (const [desde, tamanho] of [[ativa + 1, 0], [ativa, 1]]) { const y = await ativo(), k = await fora(y, 1); await vazios(y.chain, 3); const e = await fixo(y.w, 'bia'); await depositar(y, k, [[e, 40 * COIN]], 13); y.w.findOrphans = async () => ({ transacoes: [], desde }); const s = y.w.send({ outputs: [await comum(38, COIN)] }, y.enviar); if (tamanho) await s; else await falha(s, /history/); assert.equal(y.w.orphansAsked.size, tamanho); }
=======
  answer = { transacoes: [], desde: null }; await x.w.send({ outputs: [await comum(37, COIN)] }, x.enviar); assert.equal(n, 1); assert.equal(x.w.orphansAsked.size, 0, 'no declaration: asks again next time');
  for (const [desde, tamanho] of [[ativa + 1, 0], [ativa, 1]]) { const y = await ativo(), k = await fora(y, 1); await vazios(y.chain, 3); const e = await fixo(y.w, 'bia'); await depositar(y, k, [[e, 40 * COIN]], 13); y.w.findOrphans = async () => ({ transacoes: [], desde }); await y.w.send({ outputs: [await comum(38, COIN)] }, y.enviar); assert.equal(y.w.orphansAsked.size, tamanho); }
>>>>>>> origin/main
});

await t('a relay that lies: a payment with a false signature does not block the coin', async () => {
  const x = await ativo(), seed = Uint8Array.from(x.w.seedBytes), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'); await depositar(x, m, [[d, 40 * COIN]], 13); const app = new KeyWallet(memoryKeyStore()); await app.restore(await seedToPhrase(seed), x.chain); await app.recuperarRaizes(x.chain); const p = await app.pay(x.chain, (await chave(35)).addr, 5 * COIN, 1000); x.chain.mempool.clear(); x.w.coinsCache = null;
  const { tx } = decodeTx(p.bytes, 0, { raiz: true }); tx.inputs[0].sig = tx.inputs[0].sigs[0].slice(); tx.inputs[0].sig[7] ^= 1; tx.inputs[0].sigs = [tx.inputs[0].sig]; const falsa = encodeTx(tx); assert.equal(falsa.length, p.bytes.length); let k = 0; x.w.findOrphans = async () => { k++; return { transacoes: [falsa], desde: 0 }; };
  const r = await x.w.send({ outputs: [await comum(37, COIN)] }, x.enviar); assert.equal(k, 1); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid));
});

await t('60 deposits: a payment never passes the transaction size limit', async () => {
  const x = await ativo({ policy: { maxInputs: 60 } }), m = await fora(x, 1); await vazios(x.chain, 3); const d = await fixo(x.w, 'ana'); await depositar(x, m, Array.from({ length: 60 }, () => [d, COIN / 2]), 13); await falha(x.w.send({ outputs: [await comum(38, 29.9 * COIN)] }, x.enviar), /consolidate/, -6); const r = await x.w.send({ outputs: [], kind: 'consolidate' }, x.enviar); assert.ok(x.w.intents.get(r.txid).signedHex.length / 2 <= 64_000); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid)); const s = await x.w.send({ outputs: [await comum(38, 29.9 * COIN)] }, x.enviar); await x.bloco(); assert.ok(x.chain.txLoc.has(s.txid));
});

await t('over RPC: two deposits from another node to one customer address, credited by label, then withdrawn', async () => {
  const relay = await startRelay({ ratePerMinute: 100_000, raiz: ['blokun-regtest'] }), args = ['-regtestraiz=1,4,4', '-spendunverified=1', '-spendminconf=1', '-fixedpool=2', '-verifythreads=2']; const a = await startNode({ relays: [relay.url], args, name: 'a' }), b = await startNode({ relays: [relay.url], args, name: 'b' });
  try {
    await b.rpc('blokun_generate', 25); await waitFor(async () => (await a.rpc('getblockcount')) === 25, { what: 'sync' }); const d = await waitFor(async () => { const r = await a.rpc('blokun_getdepositaddress', 'user-7'); return r.fixed ? r : null; }, { what: 'fixed address', timeout: 120_000 });
    for (const [v, id] of [['1.5', 'x1'], ['2.25', 'x2']]) await b.rpc('blokun_send', { [d.address]: v }, id); await waitFor(async () => (await a.rpc('getrawmempool')).length === 2, { what: 'deposits' }); await b.rpc('blokun_generate', 13); await waitFor(async () => (await a.rpc('getblockcount')) === 38, { what: 'blocks' });
    const l = (await a.rpc('listsinceblock')).transactions.filter((q) => q.category === 'receive'); assert.deepEqual(l.map((q) => [q.label, String(q.amount)]).sort(), [['user-7', '1.50000000'], ['user-7', '2.25000000']]); const i = await a.rpc('getaddressinfo', d.address); assert.deepEqual([i.ismine, i.blokun_fixed, i.blokun_deposits, i.blokun_outputs.length], [true, true, 2, 2]);
    const s = await a.rpc('blokun_send', { [await b.rpc('getnewaddress')]: '3.7' }, 'w1'); await waitFor(async () => (await b.rpc('getrawmempool')).includes(s.txid), { what: 'withdrawal' }); await b.rpc('blokun_generate', 1); await waitFor(async () => (await a.rpc('gettransaction', s.txid)).confirmations === 1, { what: 'confirmation' }); assert.equal(String(await a.rpc('getbalance')), '0.05000000');
  } finally { await a.stop(); await b.stop(); await relay.close(); }
});

console.log(`\n${n} fixed deposit address tests passed`);
process.exit(0);
