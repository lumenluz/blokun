// Crash safety: the exchange node is killed with SIGKILL in the middle of withdrawal bursts.
// After every restart: retried request ids return the same txid, nothing is paid twice, and no
// one-time key ever signs two different transactions.
import { startRelay, startNode, waitFor, check } from './harness.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 6);
const relay = await startRelay({ ratePerMinute: 100_000 });
const nodes = [];
const node = async (o) => { const n = await startNode(o); nodes.push(n); return n; };
const height = (n) => n.rpc('getblockcount');
const synced = (list, h) => waitFor(async () => { for (const n of list) if ((await height(n)) < h) return false; return true; }, { what: `height ${h}` });

try {
  const miner = await node({ relays: [relay.url], name: 'miner', args: ['-spendminconf=1'] });
  const users = await node({ relays: [relay.url], name: 'users', args: ['-spendminconf=1'] });
  let ex = await node({ relays: [relay.url], name: 'exchange', args: ['-spendminconf=1'] });
  await miner.rpc('blokun_generate', 40);
  // Fund the exchange with many separate deposits so withdrawals have inputs to choose from.
  const outs = {};
  for (let i = 0; i < 60; i++) outs[await ex.rpc('getnewaddress', `d${i}`)] = '3';
  await miner.rpc('sendmany', '', outs);
  await miner.rpc('blokun_generate', 2);
  await synced([ex, users], await height(miner));
  check((await ex.rpc('getbalance')) === '180.00000000', 'funded');

  const issued = new Map();   // request id → { to, amount }
  const results = new Map();  // request id → txid
  let crashes = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const batch = [];
    for (let i = 0; i < 8; i++) {
      const id = `r${round}-${i}`;
      const to = await users.rpc('getnewaddress');
      issued.set(id, { to, amount: '0.5' });
      batch.push(id);
    }
    // Fire all requests concurrently and kill the node a few milliseconds later.
    const calls = batch.map((id) => ex.rpc('blokun_send', { [issued.get(id).to]: issued.get(id).amount }, id).then((r) => results.set(id, r.txid)).catch(() => {}));
    await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 60)));
    await ex.kill();
    crashes++;
    await Promise.allSettled(calls);
    ex = await node({ datadir: ex.datadir, relays: [relay.url], name: `exchange-r${round}`, args: ['-spendminconf=1'] });
    await waitFor(async () => (await ex.rpc('blokun_status')).synced, { what: 'resync after crash' });
    // The operator retries every request id; committed ones must come back with the same txid.
    for (const id of batch) {
      const r = await ex.rpc('blokun_send', { [issued.get(id).to]: issued.get(id).amount }, id);
      if (results.has(id)) check(results.get(id) === r.txid, `request ${id}: ${results.get(id)} then ${r.txid}`);
      results.set(id, r.txid);
    }
    await waitFor(async () => { const m = await miner.rpc('getrawmempool'); return batch.every((id) => m.includes(results.get(id))); }, { what: 'withdrawals relayed', timeout: 90_000 });
    await miner.rpc('blokun_generate', 1);
    await synced([ex, users], await height(miner));
  }
  // Deterministic fault points: killed right after the durable intent, and right after signing.
  for (const fault of ['after-spend', 'after-sign']) {
    await ex.stop();
    const faulty = await node({ datadir: ex.datadir, relays: [relay.url], name: `exchange-${fault}`, args: ['-spendminconf=1'], env: { BLOKUND_FAULT: fault } });
    await waitFor(async () => (await faulty.rpc('blokun_status')).synced, { what: 'sync' });
    const id = `fault-${fault}`;
    const to = await users.rpc('getnewaddress');
    issued.set(id, { to, amount: '0.5' });
    await faulty.rpc('blokun_send', { [to]: '0.5' }, id).then(() => { throw new Error('node should have died'); }, () => {});
    await faulty.exited;
    crashes++;
    ex = await node({ datadir: ex.datadir, relays: [relay.url], name: `exchange-after-${fault}`, args: ['-spendminconf=1'] });
    await waitFor(async () => (await ex.rpc('blokun_status')).synced, { what: 'sync' });
    let signedTxid = null;
    if (fault === 'after-sign') {
      // Signed before the crash, never published: the restarted node must put that exact
      // transaction back on the network by itself, before any operator retry and without waiting
      // for the periodic rebroadcast.
      await waitFor(async () => {
        signedTxid = (await ex.rpc('listtransactions', '*', 20)).find((t) => t.category === 'send' && t.address === to)?.txid ?? null;
        return !!signedTxid;
      }, { what: 'restarted node lists the signed withdrawal', timeout: 15_000 });
      await waitFor(async () => (await miner.rpc('getrawmempool')).includes(signedTxid), { what: 'original signed txid reaches the miner after restart', timeout: 15_000 });
    }
    const r = await ex.rpc('blokun_send', { [to]: '0.5' }, id);
    if (signedTxid) check(r.txid === signedTxid, `after-sign: retry returns the republished txid (${signedTxid} vs ${r.txid})`);
    check(r.duplicate === true, `${fault}: retried request returns the recorded transaction`);
    results.set(id, r.txid);
    await waitFor(async () => (await miner.rpc('getrawmempool')).includes(r.txid), { what: `${fault} tx relayed`, timeout: 90_000 });
    await miner.rpc('blokun_generate', 1);
    await synced([ex, users], await height(miner));
  }
  // Every request paid exactly once.
  const txids = new Set(results.values());
  check(txids.size === issued.size, `one transaction per request (${txids.size} vs ${issued.size})`);
  for (const [id, { to }] of issued) {
    const g = await users.rpc('getreceivedbyaddress', to, 1);
    check(g === '0.50000000', `${id} → ${to} received ${g}`);
  }
  // No address of the whole chain is spent by two different transactions.
  const spentBy = new Map();
  for (let h = 1; h <= await height(miner); h++) {
    const b = await miner.rpc('getblock', await miner.rpc('getblockhash', h), 2);
    for (const t of b.tx) for (const vin of t.vin) {
      if (!vin.prevout) continue;
      const prev = spentBy.get(vin.prevout.address);
      check(!prev || prev === t.txid, `address ${vin.prevout.address} spent by ${prev} and ${t.txid}`);
      spentBy.set(vin.prevout.address, t.txid);
    }
  }
  const total = BigInt((await ex.rpc('getbalances')).mine.trusted.replace('.', ''));
  check(total === 180n * 100_000_000n - BigInt(issued.size) * 50_000_000n, `exchange balance ${total}`);
  console.log(`crash test: ${crashes} SIGKILLs during ${issued.size} withdrawals · every request paid once · no key signed twice · ${spentBy.size} addresses audited`);
} catch (e) {
  console.error('FAILED:', e.stack || e.message);
  for (const n of nodes.slice(-2)) console.error(`--- ${n.name}\n${n.lines.slice(-20).join('\n')}`);
  process.exitCode = 1;
} finally {
  for (const n of nodes) await n.stop().catch(() => {});
  await relay.close();
}
