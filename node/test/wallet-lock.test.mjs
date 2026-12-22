// One-time keys while a payment is being built. The same phrase may be loaded in another wallet (a restored backup),
// and its payment can reach the mempool between this wallet's input check and its durable intent. Signing then would
// use a one-time key twice.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { deriveAddress, sign } from '../lib/wots-native.mjs';
import { ExchangeWallet } from '../lib/wallet.mjs';

installRuntime();
const { Chain, memoryChainStore } = await import('../../src/core/chain.js');
const { encodeBlock, hashMeetsTarget, powHash } = await import('../../src/core/block.js');
const { encodeTx, txidOf, sighash } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const net = networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 2 });

async function mine(chain, addr) {
  const tpl = await chain.template(addr, 'test');
  const h = new Uint8Array(tpl.headerBytes);
  for (let n = 0; ; n++) { new DataView(h.buffer).setUint32(77, n); if (hashMeetsTarget(await powHash(h, net), tpl.target)) break; }
  const r = await chain.addBlock(encodeBlock({ ...tpl.header, nonce: h.slice(73, 81) }, tpl.txs));
  assert.equal(r.status, 'aceito', r.reason);
}

async function setup() {
  let clock = 1_700_000_100;
  const chain = await new Chain(memoryChainStore(), { net, clock: () => (clock += 60) }).init();
  const wallet = new ExchangeWallet({ net, chain, file: join(mkdtempSync(join(tmpdir(), 'lock-')), 'wallet.log'), seenAddresses: new Set(), policy: { spendMinConf: 1, keypool: 4 } });
  await wallet.open();
  await wallet.toppingUp;
  const { addrHex } = await wallet.newAddress();
  await mine(chain, fromHex(addrHex));
  for (let i = 0; i < 3; i++) await mine(chain, new Uint8Array(32).fill(7));
  const [coin] = wallet.coins();
  // The payment the other copy of the wallet signed with the same key.
  const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(coin.txid), prevIndex: coin.vout, sig: new Uint8Array(1120) }], outputs: [{ value: coin.value, type: 1, addr: new Uint8Array(32).fill(9) }] };
  const id = await txidOf(tx);
  tx.inputs[0].sig = sign(wallet.master, wallet.keys.get(addrHex).index, await sighash(id, 0));
  const foreign = { tx, bytes: encodeTx(tx), txid: id, txidHex: toHex(id), fee: 0, t: Date.now() };
  return { chain, wallet, addrHex, foreign };
}
const pay = (wallet, broadcast = async () => ({})) => wallet.send({ outputs: [{ addrHex: '08'.repeat(32), value: 100_000_000n }] }, broadcast);
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

await test('a payment that uses the key elsewhere, arriving while ours is being built, stops the signature', async () => {
  const { chain, wallet, addrHex, foreign } = await setup();
  const append = wallet.journal.appendSync.bind(wallet.journal);
  const written = [];
  wallet.journal.appendSync = (...records) => {
    append(...records); written.push(...records.map((r) => r.t));
    // The change key is journaled after the input check and before the intent: the exact window.
    if (records.some((r) => r.t === 'take' && r.k === 'change')) queueMicrotask(() => chain.mempool.set(foreign.txidHex, foreign));
  };
  await assert.rejects(pay(wallet), /changed while building|key already used/);
  assert.ok(!written.includes('spend') && !written.includes('signed'), `nothing signed: ${written}`);
  await wallet.syncUsed();
  assert.equal(wallet.used.get(addrHex), foreign.txidHex, 'the key is recorded as used by the other payment');
  await assert.rejects(pay(wallet), /Insufficient|insufficient|funds/);
  wallet.close();
});

await test('the periodic scan waits for a payment in progress and never marks the wallet\'s own payment as foreign', async () => {
  const { chain, wallet, addrHex } = await setup();
  const order = [];
  const sending = pay(wallet, async () => { await new Promise((r) => setTimeout(r, 50)); order.push('sent'); return {}; });
  const scan = wallet.syncUsed().then((n) => { order.push('scan'); return n; });
  const { txid } = await sending;
  assert.equal(await scan, 0);
  assert.deepEqual(order, ['sent', 'scan']);
  assert.equal(wallet.used.get(addrHex), txid);
  assert.ok(chain);
  wallet.close();
});
console.log(`${passed} wallet lock tests passed`);
