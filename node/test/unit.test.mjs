// blokund unit tests: address codec vs the app, exact amounts, journal durability, size model.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { encodeAddress, decodeAddress } from '../lib/addr.mjs';
import { parseAmount, amountJSON, RawNumber } from '../lib/amount.mjs';
import { Journal } from '../lib/storage.mjs';
import { ExchangeWallet } from '../lib/wallet.mjs';

installRuntime();
const { addressToText, addressFromText } = await import('../../src/core/address.js');
const { encodeTx, txidOf } = await import('../../src/core/tx.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const ta = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };
console.log('blokund · unit tests');

const main = networkParams('mainnet');
await ta('addresses: identical to the app (src/core/address.js) on mainnet, both types', async () => {
  for (let i = 0; i < 200; i++) {
    const addr = crypto.getRandomValues(new Uint8Array(32));
    const type = i % 2 ? 1 : 2;
    const ours = encodeAddress(main, addr, type);
    assert.equal(ours, await addressToText(addr, type));
    assert.deepEqual(await addressFromText(ours), addr);
    const d = decodeAddress(main, ours);
    assert.equal(d.type, type);
    assert.deepEqual(d.addr, addr);
  }
});

t('addresses: checksum, network, case and canonical-form checks', () => {
  const a = encodeAddress(main, crypto.getRandomValues(new Uint8Array(32)));
  const flip = a.slice(0, 20) + (a[20] === 'a' ? 'b' : 'a') + a.slice(21);
  assert.equal(decodeAddress(main, flip).error, 'checksum mismatch');
  assert.match(decodeAddress(networkParams('testnet'), a).error, /must start with/);
  assert.equal(decodeAddress(main, a.toUpperCase()).text, a);
  assert.equal(decodeAddress(main, a.slice(0, 8) + a.slice(8).toUpperCase()).error, 'mixed-case address');
  assert.equal(decodeAddress(main, ` ${a}`).error, 'address has surrounding whitespace');
  assert.ok(decodeAddress(main, a + 'a').error);
  assert.ok(decodeAddress(main, 12).error);
});

t('amounts: exact parsing (strings, raw JSON numbers, exponents) and bitcoind -3 errors', () => {
  const k = (v) => parseAmount(typeof v === 'string' && /^[\d.eE+-]+$/.test(v) ? new RawNumber(v) : v);
  assert.equal(k('20999999.99999999'), 2099999999999999n);
  assert.equal(k('21000000'), 2100000000000000n);
  assert.equal(k('0.00000001'), 1n);
  assert.equal(k('1e-8'), 1n);
  assert.equal(k('1.5E2'), 15000000000n);
  assert.equal(k('0.100000000000'), 10000000n);
  assert.equal(parseAmount('12.5'), 1250000000n);
  assert.equal(parseAmount(0.1), 10000000n);
  for (const bad of ['0.000000001', '-1', '21000000.00000001', 'abc', '1,5', '', '0']) {
    assert.throws(() => parseAmount(new RawNumber(bad)), (e) => e.code === -3, bad);
  }
  assert.equal(parseAmount('0', { allowZero: true }), 0n);
  assert.equal(JSON.stringify({ v: amountJSON(2099999999999999n) }), '{"v":20999999.99999999}');
  assert.equal(JSON.stringify({ v: amountJSON(-1n) }), '{"v":-0.00000001}');
  assert.equal(JSON.stringify({ v: amountJSON(0) }), '{"v":0.00000000}');
});

await ta('journal: fsync group commit, torn last line is cut, corruption elsewhere stops the node', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-'));
  const f = join(dir, 'j.log');
  const j = new Journal(f);
  await Promise.all(Array.from({ length: 50 }, (_, i) => j.append({ i, label: 'ünïcødé ✓' })));
  j.close();
  assert.equal(new Journal(f).read().length, 50);
  appendFileSync(f, '0123456789abcdef\t{"i":5'); // power loss mid-write
  assert.equal(new Journal(f).read().length, 50);
  assert.equal(readFileSync(f, 'utf8').split('\n').length, 51, 'torn tail truncated on disk');
  const lines = readFileSync(f, 'utf8').split('\n');
  lines[10] = lines[10].replace('"i":10', '"i":99');
  writeFileSync(f, lines.join('\n'));
  assert.throws(() => new Journal(f).read(), /corrupted record/);
});

await ta('journal ownership is exclusive and a closed writer cannot append after handover', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'blokund-lock-')), 'wallet.log');
  const owner = new Journal(file);
  const successor = new Journal(file);
  await owner.acquireWriter();
  try {
    owner.appendSync({ status: 'reserved' });
    await assert.rejects(successor.acquireWriter(), /already in use/);
  } finally { owner.close(); }
  try {
    await successor.acquireWriter();
    assert.deepEqual(successor.read(), [{ status: 'reserved' }]);
    assert.throws(() => owner.appendSync({ status: 'closed' }), /journal is closed/);
    successor.appendSync({ status: 'signed' });
    assert.deepEqual(successor.read(), [{ status: 'reserved' }, { status: 'signed' }]);
  } finally { successor.close(); }
});

t('size model: ExchangeWallet.txSize equals the encoded size', () => {
  for (const [ins, outs] of [[1, 1], [1, 2], [40, 2], [3, 255]]) {
    const tx = { coinbase: null, inputs: Array.from({ length: ins }, () => ({ prevTxid: new Uint8Array(32), prevIndex: 0, sig: new Uint8Array(1120) })), outputs: Array.from({ length: outs }, () => ({ value: 1, type: 1, addr: new Uint8Array(32) })) };
    assert.equal(ExchangeWallet.txSize(ins, outs), encodeTx(tx).length);
  }
  assert.ok(ExchangeWallet.txSize(50, 2) < 64_000, '50 inputs fit the 64 KB transaction cap');
});

await ta('old watch-only journal resumes the recorded request without changing its bytes', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'blokund-legacy-')), 'wallet.log');
  const journal = new Journal(file);
  const addr = new Uint8Array(32).fill(7);
  const prevTxid = new Uint8Array(32).fill(9);
  const unsigned = { coinbase: null, inputs: [{ prevTxid, prevIndex: 0, sig: new Uint8Array(1120) }], outputs: [{ addr, value: 50 }] };
  const txid = Buffer.from(await txidOf(unsigned)).toString('hex');
  const bytes = Buffer.from(encodeTx(unsigned)).toString('hex');
  const addressHex = Buffer.from(addr).toString('hex');
  journal.appendSync({ t: 'init', v: 1, net: main.id, watchOnly: true }, {
    t: 'spend', kind: 'offline', txid, req: 'legacy-deposit-withdrawal', fee: 0, c: 1,
    tx: bytes, inputs: [[`${Buffer.from(prevTxid).toString('hex')}:0`, 'ab'.repeat(32), 0]],
  });
  journal.close();
  const before = readFileSync(file);
  const wallet = new ExchangeWallet({ file, net: main, chain: { onChange: () => () => {}, allOutputs: new Map() } });
  try {
    await wallet.open();
    const replay = await wallet.createUnsigned({ requestId: 'legacy-deposit-withdrawal', outputs: [{ addrHex: addressHex, value: 50n }] });
    assert.equal(replay.txid, txid);
    assert.equal(replay.unsigned, bytes);
    assert.deepEqual(readFileSync(file), before);
  } finally { wallet.close(); }
});

console.log(`${n} unit tests passed`);
