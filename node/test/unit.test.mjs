// blokund unit tests: address codec vs the app, exact amounts, journal durability, size model.
import { VERSION as VERSION } from '../lib/version.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { encodeAddress, decodeAddress } from '../lib/addr.mjs';
import { parseAmount, amountJSON, RawNumber } from '../lib/amount.mjs';
import { Journal } from '../lib/storage.mjs';
import { ExchangeWallet } from '../lib/wallet.mjs';
import { RpcServer, parseCidr, allowed } from '../lib/rpc-server.mjs';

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

t('rpcallowip: IPv4 and IPv6 CIDR masks, IPv4-mapped IPv6, invalid specs refused', () => {
  const R = (...x) => x.map(parseCidr);
  const cases = [
    [R('127.0.0.1/32', '::1'), '::1', true], [R('127.0.0.1/32'), '::1', true], [R('127.0.0.1/32'), '::ffff:127.0.0.1', true],
    [R('10.0.0.0/8'), '10.9.8.7', true], [R('10.0.0.0/8'), '11.0.0.1', false], [R('10.0.0.0/8'), '::ffff:10.1.1.1', true],
    [R('fd00::/8'), 'fd12:3456::1', true], [R('fd00::/8'), 'fe80::1', false], [R('2001:db8::/32'), '2001:db8:ffff::1', true],
    [R('2001:db8::/32'), '2001:db9::1', false], [R('2001:db8::1'), '2001:0db8:0000:0000:0000:0000:0000:0001', true],
    [R('2001:db8::1'), '2001:db8::2', false], [R('::/0'), '2a00:1450::5', true], [R('::/0'), '1.2.3.4', false],
    [R('0.0.0.0/0'), '1.2.3.4', true], [R('fe80::/10'), 'fe80::1%eth0', true], [R('1.2.3.4'), 'garbage', false],
    [R('fd00::/8'), 'fd00::1::2', false], [R('64:ff9b::/96'), '64:ff9b::1.2.3.4', true], [R('2001:db8:abcd::/48'), '2001:db8:abcd:12::1', true],
    [R('2001:db8:abcd::/48'), '2001:db8:abce::1', false],
  ];
  for (const [rules, ip, want] of cases) assert.equal(allowed(rules, ip), want, `${ip} → ${want}`);
  for (const bad of ['1.2.3.4/33', '1.2.3/8', 'fd00::/129', 'zz::1', '1.2.3.4/8/1', '1:2:3:4:5:6:7:8:9', '1.2.3.4/-1', '256.1.1.1']) assert.throws(() => parseCidr(bad), bad);
});

await ta('RPC batch: a time budget stops a long batch; refused calls keep their ids and say why', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const methods = { slow: { params: [], fn: async () => { await sleep(300); return 'done'; } } };
  const srv = new RpcServer({ methods, bind: '127.0.0.1', port: 0, user: 'u', password: 'p', allowIps: [], maxBody: 1e6, workQueue: 4, batchBudgetMs: 1000, log: () => {}, health: () => true });
  const port = await srv.listen();
  try {
    const body = JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'slow' })));
    const t0 = Date.now();
    const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body, headers: { authorization: 'Basic ' + Buffer.from('u:p').toString('base64') } });
    const out = await r.json();
    const ms = Date.now() - t0;
    assert.equal(out.length, 8);
    assert.deepEqual(out.map((x) => x.id), [0, 1, 2, 3, 4, 5, 6, 7]);
    const ran = out.filter((x) => x.result === 'done').length;
    assert.ok(ran >= 3 && ran <= 5, `ran ${ran}`);
    for (const x of out.slice(ran)) assert.match(x.error.message, /budget exceeded/);
    assert.ok(ms < 2200, `batch took ${ms} ms`);
  } finally { await srv.close(); }
});

await ta('backupwallet: consistent copy under the wallet lock, written atomically (temp file + rename, mode 600)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bk-'));
  const file = join(dir, 'wallet.log');
  const wallet = new ExchangeWallet({ file, net: main, chain: { onChange: () => () => {}, allOutputs: new Map(), utxo: new Map(), mempool: new Map() } });
  try {
    await wallet.open({ watchOnly: true });
    for (let i = 0; i < 50; i++) await wallet.setLabel('ab'.repeat(16) + String(i).padStart(32, '0').slice(0, 32), `label ${i}`);
    const dest = join(dir, 'backup.log');
    // Labels written concurrently: each backup is a whole journal (never a torn last line) and parses.
    const writes = Promise.all(Array.from({ length: 50 }, (_, i) => wallet.setLabel('cd'.repeat(32), `w${i}`)));
    for (let k = 0; k < 10; k++) {
      await wallet.backupTo(dest);
      const text = readFileSync(dest, 'utf8');
      assert.ok(text.endsWith('\n'), 'backup ends on a record boundary');
      const j = new Journal(dest); assert.ok(j.read().length >= 51); j.close();
    }
    await writes;
    await wallet.backupTo(dest);
    assert.deepEqual(readFileSync(dest), readFileSync(file));
    assert.equal(statSync(dest).mode & 0o777, 0o600);
    assert.ok(!readdirSync(dir).some((f) => f.includes('.tmp-')), 'no temp file left behind');
  } finally { wallet.close(); }
});

t('package.json and the binary report the same version', () => {
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, VERSION.text);
});

console.log(`${n} unit tests passed`);
