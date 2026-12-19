// Incremental reorganisation (Chain.incrementalReorg, blokund) against the full rebuild from genesis (the app's
// engine): two chains are fed exactly the same random history — forks, deep and shallow reorganisations,
// blocks that break UTXO rules (double spends, immature coinbase), out-of-order arrival, mempool payments — and
// after every block both must agree on tip, best chain, UTXO set, minted amount, tx locations, mempool,
// block statuses and the addBlock result.
//   node test/reorg.test.mjs [--seeds=40] [--blocks=150]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { deriveAddress, sign } from '../lib/wots-native.mjs';

installRuntime();
const { Chain, memoryChainStore } = await import('../../src/core/chain.js');
const { encodeBlock, encodeHeader, hashMeetsTarget, compactToTarget, headerHash } = await import('../../src/core/block.js');
const { encodeTx, txidOf, sighash } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const { deriveMaster } = await import('../../src/core/seed.js');
const blockMod = await import('../../src/core/block.js');
const merkle = blockMod.merkleRoot;
const { blockReward } = await import('../../src/core/params.js');

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split('=')[1]) : d; };
const SEEDS = arg('seeds', 25), BLOCKS = arg('blocks', 150), UNDO = arg('undo', 0);
const net = networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 2 });
const clock = () => 2_100_000_000;
const master = await deriveMaster(new Uint8Array(32).fill(5));
const KEYS = Array.from({ length: 64 }, (_, i) => ({ i, addr: deriveAddress(master, i) }));

function rng(seed) { let x = seed * 2654435761 >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

const digest = (c) => {
  const h = createHash('sha256');
  for (const [k, u] of [...c.utxo].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}|${u.value}|${u.addrHex}|${u.height}|${u.coinbase}\n`);
  h.update(`#${c.mined}#${c.tipHex}#${c.best.join(',')}`);
  for (const [k, v] of [...c.txLoc].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}=${v};`);
  h.update(`|mempool:${[...c.mempool.keys()].sort().join(',')}|pending:${[...c.pendingTx.keys()].sort().join(',')}`);
  for (const [k, e] of [...c.entries].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}:${e.status}:${e.invalidReason ?? ''};`);
  return h.digest('hex');
};

async function payment(spends, outs) {
  const tx = { coinbase: null, inputs: spends.map((s) => ({ prevTxid: fromHex(s.txid), prevIndex: s.vout, sig: new Uint8Array(1120) })), outputs: outs.map((o) => ({ value: o.value, type: 1, addr: o.addr })) };
  const id = await txidOf(tx);
  for (let k = 0; k < spends.length; k++) tx.inputs[k].sig = sign(master, spends[k].key.i, await sighash(id, k));
  return { bytes: encodeTx(tx), txid: toHex(id), outputs: outs };
}

let totalBlocks = 0, reorgs = 0, deepest = 0, invalid = 0, fullFallbacks = 0;
for (let seed = 1; seed <= SEEDS; seed++) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const A = await new Chain(memoryChainStore(), { net, clock }).init();
  const B = await new Chain(memoryChainStore(), { net, clock }).init();
  A.incrementalReorg = true;
  if (UNDO) A.undoDepth = UNDO; else A.undoDepth = 1 + Math.floor(r() * 12); // shallow windows also exercise the fallback
  const origFull = A._rebuildFull.bind(A);
  let sawFull = false;
  A._rebuildFull = () => { sawFull = true; return origFull(); };
  // Our own view of each block we built: height, time, and the outputs available on its branch.
  const info = new Map([[A.genesisHex, { height: 0, avail: [], hex: A.genesisHex }]]);
  const built = [A.genesisHex];
  const delayed = [];
  let fork = null;
  const feed = async (bytes) => {
    const ra = await A.addBlock(bytes), rb = await B.addBlock(bytes);
    assert.deepEqual({ s: ra.status, t: !!ra.tipChanged }, { s: rb.status, t: !!rb.tipChanged }, `seed ${seed}: addBlock result`);
    assert.equal(digest(A), digest(B), `seed ${seed}: state differs after block ${totalBlocks}`);
    if (ra.status === 'inválido') invalid++;
    return ra;
  };
  for (let n = 0; n < BLOCKS; n++) {
    // parent: usually the tip; sometimes an older block (fork) or the tip of another branch
    // parent: the tip; or a competing branch grown from 1–15 blocks back until it overtakes (reorganisation);
    // or any earlier block (stale side blocks)
    let parentHex = A.tipHex;
    const roll = r();
    if (fork && fork.left > 0) { parentHex = fork.tip; fork.left--; }
    else if (roll < 0.12) { const back = 1 + Math.floor(r() * 15); parentHex = A.best[Math.max(0, A.height - back)]; fork = { left: back + Math.floor(r() * 3), tip: null }; }
    else if (roll < 0.20) parentHex = pick(built);
    const parent = A.entries.get(parentHex) ?? null;
    if (!parent) continue;
    const pinfo = info.get(parentHex);
    const height = parent.height + 1;
    const avail = pinfo.avail.slice();
    const txs = [], spentKeys = new Set();
    const nTx = Math.floor(r() * 3);
    for (let t = 0; t < nTx && avail.length; t++) {
      const mature = avail.filter((o) => !o.coinbase || height - o.height >= net.coinbaseMaturity);
      let src;
      const bad = r();
      if (bad < 0.05 && avail.some((o) => o.coinbase && height - o.height < net.coinbaseMaturity)) src = avail.find((o) => o.coinbase && height - o.height < net.coinbaseMaturity); // immature
      else if (bad < 0.10 && pinfo.spent?.length) src = pick(pinfo.spent); // already spent on this branch
      else if (mature.length) src = pick(mature);
      if (!src || spentKeys.has(`${src.txid}:${src.vout}`)) continue;
      spentKeys.add(`${src.txid}:${src.vout}`);
      const parts = 1 + Math.floor(r() * 2);
      const outs = Array.from({ length: parts }, () => ({ value: Math.floor(src.value / parts) - 1, addr: pick(KEYS).addr }));
      const p = await payment([src], outs);
      txs.push({ p, src });
    }
    const cb = { coinbase: { height, extra: new TextEncoder().encode(`s${seed}n${n}`) }, inputs: [], outputs: [{ value: 0, addr: pick(KEYS).addr }] };
    cb.outputs[0].value = blockReward(height, net);
    const cbBytes = encodeTx(cb);
    const cbId = toHex(await txidOf(cb));
    const ids = [await txidOf(cb), ...await Promise.all(txs.map(async (t) => fromHex(t.p.txid)))];
    const time = Math.max(parent.header.time + net.blockTime, A.medianTimePast(parent) + 1);
    const header = { version: blockMod.BLOCK_VERSION, prev: parent.hash, merkle: await merkle(ids), time, bits: A.nextBits(parent), nonce: new Uint8Array(8) };
    const hb = encodeHeader(header);
    const target = compactToTarget(header.bits);
    for (let nonce = 0; ; nonce++) {
      hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), target)) break;
    }
    const bytes = encodeBlock({ ...header, nonce: hb.slice(73, 81) }, [cbBytes, ...txs.map((t) => t.p.bytes)]);
    const hex = toHex(await headerHash(bytes.subarray(0, 81)));
    // branch view for children (if the block is invalid, children are invalid too: still a good test)
    const next = avail.filter((o) => !spentKeys.has(`${o.txid}:${o.vout}`));
    const spent = [...(pinfo.spent ?? []), ...avail.filter((o) => spentKeys.has(`${o.txid}:${o.vout}`))].slice(-20);
    next.push({ txid: cbId, vout: 0, value: cb.outputs[0].value, coinbase: true, height, key: KEYS.find((k) => toHex(k.addr) === toHex(cb.outputs[0].addr)) });
    for (const t of txs) t.p.outputs.forEach((o, vout) => next.push({ txid: t.p.txid, vout, value: o.value, coinbase: false, height, key: KEYS.find((k) => toHex(k.addr) === toHex(o.addr)) }));
    info.set(hex, { height, avail: next.slice(-40), spent, hex });
    if (fork) fork.tip = hex;
    built.push(hex);
    const tipBefore = A.tipHex, hBefore = A.height, bestBefore = A.best.slice();
    // out-of-order arrival now and then
    if (r() < 0.08) { delayed.push(bytes); continue; }
    sawFull = false;
    await feed(bytes);
    while (delayed.length && r() < 0.5) await feed(delayed.shift());
    if (A.tipHex !== tipBefore && A.best[hBefore] !== tipBefore) {
      reorgs++;
      let f = hBefore; while (f > 0 && A.best[f] !== bestBefore[f]) f--;
      deepest = Math.max(deepest, hBefore - f);
      if (sawFull) fullFallbacks++;
    }
    // a payment to the mempool on the current tip (both chains)
    if (r() < 0.3) {
      const tinfo = info.get(A.tipHex);
      const m = tinfo?.avail.filter((o) => !o.coinbase || A.height + 1 - o.height >= net.coinbaseMaturity);
      if (m?.length) {
        const src = pick(m);
        const p = await payment([src], [{ value: src.value - 1, addr: pick(KEYS).addr }]);
        const ra = await A.addTx(p.bytes), rb = await B.addTx(p.bytes);
        assert.equal(ra.status, rb.status, `seed ${seed}: addTx`);
        assert.equal(digest(A), digest(B), `seed ${seed}: state differs after a payment`);
      }
    }
    totalBlocks++;
  }
  for (const b of delayed) await feed(b);
}
console.log(`  ✓ incremental reorganisation ≡ full rebuild: ${SEEDS} random histories, ${totalBlocks} blocks, ${reorgs} reorganisations (deepest ${deepest}), ${invalid} invalid blocks, ${fullFallbacks} fallbacks to the full rebuild`);
console.log('1 reorg test passed');
process.exit(0);
