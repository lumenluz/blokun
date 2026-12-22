// Network view for exchanges (blokun_networkhealth): the node says when its chain is NOT corroborated, so the
// exchange can pause credits and withdrawals. Deterministic regtest scenarios with two relays:
//  • quorum met · a relay that never delivered our tip · our own republication does not count · recovery
//  • stale tip and wrong clock (mock time) · deep reorganisation raises recent_reorg, then expires · relay down
import { mkdtempSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRelay, startNode, waitFor, check } from './harness.mjs';

let passed = 0;
const nodes = [];
const node = async (o) => { const n = await startNode(o); nodes.push(n); return n; };
const height = (n) => n.rpc('getblockcount');
const synced = (list, h) => waitFor(async () => { for (const n of list) if ((await height(n)) < h) return false; return true; }, { what: `height ${h}` });
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); passed++; console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
  catch (e) { console.error(`  ✗ ${name}\n${e.stack || e.message}`); for (const n of nodes.slice(-3)) console.error(`--- ${n.name}\n${n.lines.slice(-12).join('\n')}`); throw e; }
}
const health = (n) => n.rpc('blokun_networkhealth');
const has = (h, r) => h.reasons.includes(r);

console.log('blokund · network health tests');
const A = await startRelay({ ratePerMinute: 100_000 });
const B = await startRelay({ ratePerMinute: 100_000 });
const branchRelay = await startRelay({ ratePerMinute: 100_000 });
try {
  const miner = await node({ relays: [A.url, B.url], name: 'miner' });
  const minerA = await node({ relays: [A.url], name: 'miner-A-only' });
  const ex = await node({ relays: [A.url, B.url], name: 'exchange', args: ['-minrelays=2', '-maxtipage=10000000'] });

  await test('two relays deliver our tip (published by the miner) → credit_safe, no reasons', async () => {
    await miner.rpc('blokun_generate', 5);
    await synced([ex, minerA], 5);
    const h = await waitFor(async () => { const x = await health(ex); return x.credit_safe ? x : false; }, { what: 'credit_safe' });
    check(h.status === 'ok' && h.reasons.length === 0 && h.relays_with_tip === 2 && h.relays_connected === 2 && h.min_relays === 2, JSON.stringify(h));
    check((await ex.rpc('getblockchaininfo')).warnings === '', 'getblockchaininfo has no warnings');
  });

  await test('a block seen through one relay only: not confirmed by the quorum', async () => {
    await minerA.rpc('blokun_generate', 1);
    await synced([ex], 6);
    await new Promise((r) => setTimeout(r, 1000));
    const h = await health(ex);
    check(!h.credit_safe && has(h, 'tip_not_confirmed_by_quorum') && h.relays_with_tip === 1, JSON.stringify(h));
    const rA = h.relays.find((r) => r.url === A.url), rB = h.relays.find((r) => r.url === B.url);
    check(rA.has_tip === true && rB.has_tip === false, JSON.stringify(h.relays));
    check(/tip_not_confirmed_by_quorum/.test((await ex.rpc('getblockchaininfo')).warnings), 'getblockchaininfo warns');
  });

  await test('a block the node published itself does not count, even though both relays hold it', async () => {
    await synced([miner], 6);
    const blocks = (r) => (r.counts().find((x) => x.kind === 4747)?.n ?? 0);
    const a0 = blocks(A), b0 = blocks(B);
    await ex.rpc('blokun_generate', 1); // regtest: the exchange node mines one block and publishes it
    await waitFor(async () => blocks(A) > a0 && blocks(B) > b0, { what: 'both relays store the self-published block' });
    await new Promise((r) => setTimeout(r, 1000));
    const h = await health(ex);
    check(!h.credit_safe && has(h, 'tip_not_confirmed_by_quorum') && h.relays_with_tip === 0, JSON.stringify(h));
  });

  await test('the next block published to both relays restores the quorum', async () => {
    await synced([miner], 7);
    await miner.rpc('blokun_generate', 1);
    await synced([ex], 8);
    const h = await waitFor(async () => { const x = await health(ex); return x.credit_safe ? x : false; }, { what: 'credit_safe again' });
    check(h.relays_with_tip === 2, JSON.stringify(h));
  });

  await test('stale tip and a clock behind the chain are reported (mock time)', async () => {
    const tipTime = (await health(ex)).tip_time;
    const ex2 = await node({ relays: [A.url, B.url], name: 'exchange-2', args: ['-minrelays=2', '-maxtipage=3600'] });
    await synced([ex2], 8);
    await ex2.rpc('setmocktime', tipTime + 600);
    let h = await health(ex2);
    check(!has(h, 'stale_tip') && !has(h, 'clock'), `fresh tip: ${h.reasons}`);
    await ex2.rpc('setmocktime', tipTime + 3601);
    h = await health(ex2);
    check(has(h, 'stale_tip') && !h.credit_safe && h.tip_age_seconds === 3601, JSON.stringify(h.reasons));
    await ex2.rpc('setmocktime', tipTime - 601);
    h = await health(ex2);
    check(has(h, 'clock') && !has(h, 'stale_tip'), JSON.stringify(h.reasons));
    await ex2.stop();
  });

  await test('a deep reorganisation raises recent_reorg with its depth, which expires after the window', async () => {
    const h0 = await height(miner);
    await synced([ex], h0);
    // Private branch from h0 (bootstrap copy of the public chain), mined while the public chain grows.
    const best = [];
    for (let h = 1; h <= h0; h++) best.push(await miner.rpc('getblock', await miner.rpc('getblockhash', h), 0));
    const bootstrap = join(mkdtempSync(join(tmpdir(), 'boot-')), 'chain.bin');
    writeFileSync(bootstrap, Buffer.concat(best.map((hex, i) => { const b = Buffer.from(hex, 'hex'); const p = Buffer.alloc(8); p.writeUInt32BE(i + 1); p.writeUInt32BE(b.length, 4); return Buffer.concat([p, b]); })));
    const fresh = await node({ relays: [branchRelay.url], name: 'branch-init' });
    await fresh.stop();
    const br = await node({ datadir: fresh.datadir, relays: [branchRelay.url], name: 'branch', args: [`-bootstrap=${bootstrap}`] });
    await synced([br], h0);
    await miner.rpc('blokun_generate', 3);
    await synced([ex], h0 + 3);
    await br.rpc('blokun_generate', 4);
    await br.stop();
    unlinkSync(join(br.datadir, 'regtest', 'relays.json'));
    const pub = await node({ datadir: br.datadir, relays: [A.url, B.url], name: 'branch-public' });
    await waitFor(async () => (await ex.rpc('getbestblockhash')) === (await pub.rpc('getbestblockhash')), { what: 'exchange on the branch' });
    const h = await health(ex);
    check(has(h, 'recent_reorg') && h.last_reorg.depth === 3 && h.last_reorg.fork_height === h0 && !h.credit_safe, JSON.stringify(h.last_reorg));
    await ex.rpc('setmocktime', h.last_reorg.at + 3601);
    check(!has(await health(ex), 'recent_reorg'), 'warning expires after -reorgalertwindow');
    await ex.rpc('setmocktime', 0);
    await pub.stop();
  });

  // A relay (or anyone who can publish to it) controls the event's "h" tag. Before Etapa C a single forged event
  // with h=999999999 made the exchange node "not synced" and "behind" forever (credits stopped by anyone).
  await test('forged heights: an unproven h tag never counts; a real higher block does, then expires', async () => {
    const { makeEvent, KIND_BLOCK } = await import('../../src/transport/nostr.js');
    const sk = crypto.getRandomValues(new Uint8Array(32));
    const tag = (await ex.rpc('blokun_status')).network;
    const publish = async (url, tags, bytes) => {
      const ev = await makeEvent(sk, KIND_BLOCK, [['t', tag], ...tags], Buffer.from(bytes).toString('base64'));
      const ws = new WebSocket(url);
      await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
      const reply = await new Promise((ok) => { ws.onmessage = (m) => { const x = JSON.parse(m.data); if (x[0] === 'OK') ok(x); }; ws.send(JSON.stringify(['EVENT', ev])); setTimeout(() => ok(null), 5000); });
      ws.close();
      return reply;
    };
    const sha = async (b) => Buffer.from(await crypto.subtle.digest('SHA-256', b)).toString('hex');
    const h0 = await height(ex);
    const quiet = async () => { await new Promise((r) => setTimeout(r, 1500)); return health(ex); };
    // (recent_reorg from the previous test may still be active; only the two reasons under test matter here.)
    const base = await waitFor(async () => { const x = await health(ex); return !has(x, 'behind_relays') && !has(x, 'not_synced') ? x : false; }, { what: 'synced, not behind, before the forged events' });
    check(base.relays_connected === 2, JSON.stringify(base));

    // 1. Garbage block bytes with a huge height tag whose header does not meet the proof of work. Regtest's limit is
    //    1 bit, so the bytes are drawn until the header hash's top bit is set (fails any target); on mainnet a
    //    passing header costs as much as a real block at today's difficulty (that case is number 4 below).
    let junk;
    do junk = crypto.getRandomValues(new Uint8Array(400)); while (Buffer.from(await crypto.subtle.digest('SHA-256', junk.subarray(0, 81)))[0] < 0x80);
    await publish(A.url, [['x', await sha(junk.subarray(0, 81))], ['h', '999999999']], junk);
    // 2. A real block we already hold, republished by a stranger with an inflated height tag.
    const real = Buffer.from(await ex.rpc('getblock', await ex.rpc('getblockhash', 3), 0), 'hex');
    await publish(B.url, [['x', await ex.rpc('getblockhash', 3)], ['h', '888888888']], real);
    // 3. Height tag whose x does not match the content.
    await publish(A.url, [['x', 'ab'.repeat(32)], ['h', '777777777']], real);
    let h = await quiet();
    check(!has(h, 'behind_relays') && !has(h, 'not_synced'), `forged tags must not count: ${JSON.stringify(h.reasons)} height ${h.height} h0 ${h0} relays ${JSON.stringify(h.relays)}`);
    check(h.relays.every((r) => r.max_height === null || r.max_height <= h0), JSON.stringify(h.relays));
    const bi = await ex.rpc('getblockchaininfo');
    check(bi.headers === bi.blocks && bi.initialblockdownload === false, `headers ${bi.headers} blocks ${bi.blocks}`);

    // 4. A real block higher than our tip on a branch we cannot connect (its parents are not on any relay):
    //    proven by its proof of work, so behind_relays and not_synced are raised…
    const priv = await node({ relays: [], name: 'private-branch' });
    await priv.rpc('blokun_generate', h0 + 3);
    const top = await priv.rpc('getbestblockhash');
    const topBytes = Buffer.from(await priv.rpc('getblock', top, 0), 'hex');
    await priv.stop();
    await publish(A.url, [['x', top], ['h', String(h0 + 3)]], topBytes);
    h = await waitFor(async () => { const x = await health(ex); return has(x, 'behind_relays') ? x : false; }, { what: 'behind_relays from a proven block' });
    check(!h.credit_safe && has(h, 'not_synced') && h.relays.find((r) => r.url === A.url).max_height === h0 + 3, JSON.stringify(h));
    // …and the claim expires after -relayclaimwindow (default 3600 s), so one block cannot stop credits forever.
    const now = Math.floor(Date.now() / 1000);
    await ex.rpc('setmocktime', now + 3601);
    h = await health(ex);
    check(!has(h, 'behind_relays') && !has(h, 'not_synced'), `claim expired: ${JSON.stringify(h.reasons)}`);
    await ex.rpc('setmocktime', 0);
  });

  await test('a relay that goes down: below quorum, not synced, credit_safe false', async () => {
    await B.close();
    const h = await waitFor(async () => { const x = await health(ex); return has(x, 'relays_below_quorum') ? x : false; }, { what: 'relay down seen' });
    check(!h.credit_safe && has(h, 'not_synced') && h.relays_connected === 1, JSON.stringify(h));
    check((await ex.rpc('getblockchaininfo')).initialblockdownload === true, 'getblockchaininfo reports not synced');
  });

  console.log(`${passed} network health tests passed`);
} catch (e) {
  if (!/check failed|timeout/.test(e.message)) console.error(e.stack || e.message);
  process.exitCode = 1;
} finally {
  for (const n of nodes) await n.stop().catch(() => {});
  for (const r of [A, B, branchRelay]) await Promise.race([r.close(), new Promise((ok) => setTimeout(ok, 2000))]);
  process.exit(process.exitCode ?? 0);
}
