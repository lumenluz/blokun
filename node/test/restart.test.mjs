// Restart from blocks this node already validated (verified.json): differential tests against full verification.
// The same block archive is opened with and without the record, and after tampering with it, and both must reach
// the same tip, the same UTXO set and the same outputs. Only the signature check may be skipped, never a rule.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { BlockFile } from '../lib/storage.mjs';
import { VerifiedBlocks } from '../lib/verified.mjs';
import { encodeAddress } from '../lib/addr.mjs';
import { deriveAddress, sign } from '../lib/wots-native.mjs';
import { startNode, waitFor } from './harness.mjs';

installRuntime();
const { Chain } = await import('../../src/core/chain.js');
const { encodeBlock, encodeHeader, hashMeetsTarget, compactToTarget, decodeBlock } = await import('../../src/core/block.js');
const { encodeTx, txidOf, sighash } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const { deriveMaster } = await import('../../src/core/seed.js');

let n = 0;
const ta = async (name, fn) => { const t0 = Date.now(); await fn(); n++; console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); };
console.log('blokund · restart from validated blocks (differential)');

const net = networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 3 });
const clock = () => 2_000_000_000;
const dir = mkdtempSync(join(tmpdir(), 'restart-'));
const file = join(dir, 'blocks.dat');
const master = await deriveMaster(new Uint8Array(32).fill(9));
let keyIndex = 0;
const newKey = () => { const i = keyIndex++; return { i, addr: deriveAddress(master, i) }; };

const chain = await new Chain(new BlockFile(file, net.maxBlockBytes).chainStore(), { net, clock }).init();
async function mine(addr) {
  const tpl = await chain.template(addr, 'restart');
  const tip = chain.tip;
  const header = { ...tpl.header, time: Math.max(tip.header.time + net.blockTime, chain.medianTimePast(tip) + 1) };
  const target = compactToTarget(header.bits);
  const hb = encodeHeader(header);
  for (let nonce = 0; ; nonce++) {
    hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
    if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), target)) break;
  }
  const r = await chain.addBlock(encodeBlock({ ...header, nonce: hb.slice(73, 81) }, tpl.txs));
  assert.equal(r.status, 'aceito', r.reason);
  return r;
}
async function pay(txid, vout, key, outs) {
  const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(txid), prevIndex: vout, sig: new Uint8Array(1120) }], outputs: outs.map((o) => ({ value: o.value, type: 1, addr: o.addr })) };
  const id = await txidOf(tx);
  tx.inputs[0].sig = sign(master, key.i, await sighash(id, 0));
  const r = await chain.addTx(encodeTx(tx));
  assert.equal(r.status, 'aceita', r.reason);
  return toHex(id);
}

// 30 blocks: coinbases to known keys, then blocks carrying payments (each a real W-OTS+ signature).
const cbs = [];
for (let b = 0; b < 12; b++) { const k = newKey(); cbs.push({ k, hex: (await mine(k.addr)).hex }); }
let sigs = 0;
for (let b = 0; b < 8; b++) {
  const cbTx = chain.entries.get(cbs[b].hex).txs[0];
  const v = cbTx.tx.outputs[0].value;
  const outs = Array.from({ length: 6 }, () => ({ key: newKey(), value: Math.floor(v / 6) - 1 }));
  const fan = await pay(cbTx.txidHex, 0, cbs[b].k, outs.map((o) => ({ value: o.value, addr: o.key.addr })));
  sigs++;
  await mine(newKey().addr);
  for (let j = 0; j < 6; j++) { await pay(fan, j, outs[j].key, [{ value: outs[j].value, addr: newKey().addr }]); sigs++; }
  await mine(newKey().addr);
}
const state = (c) => {
  const h = createHash('sha256');
  for (const [k, u] of [...c.utxo].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}|${u.value}|${u.addrHex}|${u.height}|${u.coinbase}\n`);
  return { tip: c.tipHex, height: c.height, utxo: h.digest('hex'), outputs: c.allOutputs.size };
};
const reference = state(chain);
const vfile = join(dir, 'verified.json');
new VerifiedBlocks(vfile, net.id).save(chain);

async function open(blocksFile, { record = null } = {}) {
  const c = new Chain(new BlockFile(blocksFile, net.maxBlockBytes).chainStore(), { net, clock });
  let v = null;
  if (record) { v = new VerifiedBlocks(record, net.id); c.assumeValid = (hex, bytes) => v.check(hex, bytes); }
  let checked = 0;
  const orig = c._checkSigs.bind(c);
  c._checkSigs = async (txs) => { checked += txs.filter((t) => !t.tx.coinbase).length; return orig(txs); };
  await c.init();
  return { c, s: state(c), stats: v?.stats ?? null, checked };
}

await ta(`same archive, with and without the record: identical tip, UTXO set and outputs (${chain.height} blocks, ${sigs} signatures)`, async () => {
  const full = await open(file);
  const fast = await open(file, { record: vfile });
  assert.deepEqual(full.s, reference);
  assert.deepEqual(fast.s, reference);
  assert.equal(fast.stats.trusted, chain.height, 'every stored block trusted');
  assert.equal(fast.checked, 0, 'no signature verified again');
  assert.equal(full.checked, sigs, 'full open verifies every signature');
});

// Rewrites the archive with one block's bytes changed by `edit` (keeps the record as it was).
function tampered(name, height, edit) {
  const recs = new BlockFile(file, net.maxBlockBytes).load();
  const out = join(dir, `${name}.dat`);
  const bf = new BlockFile(out, net.maxBlockBytes);
  for (const r of recs) bf.append(r.height, r.height === height ? edit(Buffer.from(r.bytes)) : r.bytes);
  bf.close();
  return out;
}
const paymentHeight = chain.height - 2; // a block that carries payments
const sigOffset = (bytes) => { const blk = decodeBlock(bytes); assert.ok(blk.txs.length > 1); return bytes.length - 600; }; // inside the last signature

await ta('a signature byte changed on disk: the block is verified in full and rejected, same result as a full open', async () => {
  const f = tampered('badsig', paymentHeight, (b) => { b[sigOffset(b)] ^= 1; return b; });
  const full = await open(f);
  const fast = await open(f, { record: vfile });
  assert.deepEqual(fast.s, full.s);
  assert.ok(full.s.height < reference.height, `tampered block must not be accepted (height ${full.s.height})`);
  assert.equal(fast.stats.mismatch, 1);
});

await ta('a record listing a block with other bytes, or garbage, never skips a check', async () => {
  const r = JSON.parse(readFileSync(vfile, 'utf8'));
  for (const k of Object.keys(r.blocks)) r.blocks[k] = '0'.repeat(32);
  const forged = join(dir, 'forged.json'); writeFileSync(forged, JSON.stringify(r));
  const a = await open(file, { record: forged });
  assert.deepEqual(a.s, reference); assert.equal(a.stats.trusted, 0); assert.equal(a.checked, sigs);
  const junk = join(dir, 'junk.json'); writeFileSync(junk, '{not json');
  const b = await open(file, { record: junk });
  assert.deepEqual(b.s, reference); assert.equal(b.checked, sigs);
  const other = join(dir, 'other.json'); writeFileSync(other, JSON.stringify({ ...JSON.parse(readFileSync(vfile, 'utf8')), network: 'blokun-1' }));
  const c = await open(file, { record: other });
  assert.equal(c.checked, sigs, 'record of another network ignored');
});

await ta('a stored block that breaks a rule other than signatures is still rejected with the record (merkle)', async () => {
  const f = tampered('badmerkle', paymentHeight, (b) => { b[40] ^= 1; return b; }); // header merkle root byte
  const full = await open(f);
  const fast = await open(f, { record: vfile });
  assert.deepEqual(fast.s, full.s);
  assert.ok(full.s.height < reference.height);
});

await ta('the record is rewritten only when the tip moves, and covers exactly the best chain', async () => {
  const v = new VerifiedBlocks(join(dir, 'v2.json'), net.id);
  assert.equal(v.save(chain), true);
  assert.equal(v.save(chain), false);
  const r = JSON.parse(readFileSync(join(dir, 'v2.json'), 'utf8'));
  assert.equal(Object.keys(r.blocks).length, chain.height);
  assert.equal(r.tip, chain.tipHex);
});

await ta('blokund: a restart trusts its own record (same tip and balances); -reverify checks everything again', async () => {
  const a = await startNode({ name: 'restart-a' });
  try {
    await a.rpc('blokun_generate', 15);
    for (let i = 0; i < 3; i++) await a.rpc('sendtoaddress', encodeAddress(net, deriveAddress(master, 5000 + i)), '1');
    await a.rpc('blokun_generate', 1);
    const before = { tip: await a.rpc('getbestblockhash'), bal: JSON.stringify(await a.rpc('getbalances')) };
    await a.stop();
    const b = await startNode({ name: 'restart-b', datadir: a.datadir });
    const line = b.lines.find((l) => /validated earlier by this node/.test(l)) ?? '';
    assert.match(line, / 16 blocks validated earlier by this node.*, 0 verified in full/, b.lines.join('\n'));
    assert.equal(await b.rpc('getbestblockhash'), before.tip);
    await waitFor(async () => JSON.stringify(await b.rpc('getbalances')) === before.bal, { what: 'same balances' });
    await b.stop();
    const c = await startNode({ name: 'restart-c', datadir: a.datadir, args: ['-reverify'] });
    assert.ok(!c.lines.some((l) => /validated earlier/.test(l)), '-reverify ignores the record');
    assert.equal(await c.rpc('getbestblockhash'), before.tip);
    await c.stop();
  } finally { await a.stop().catch(() => {}); }
});

console.log(`${n} restart tests passed`);
process.exit(0);
