// blokund · RPC load benchmark (regtest). Measures what an exchange back office stresses:
// concurrent reads, address generation, batch withdrawals and history queries on a busy wallet.
//   node --no-warnings sim/rpc-load.mjs [--clients=32] [--seconds=20]

import { writeFileSync } from 'node:fs';
import { startRelay, startNode, waitFor } from '../test/harness.mjs';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const CLIENTS = Number(arg('clients', 32));
const SECONDS = Number(arg('seconds', 20));
const relay = await startRelay({ ratePerMinute: 100_000 });
const miner = await startNode({ relays: [relay.url], name: 'miner', args: ['-spendminconf=1', '-keypool=600'] });
const ex = await startNode({ relays: [relay.url], name: 'exchange', args: ['-spendminconf=1', '-keypool=2000'] });
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2)); };
const report = { machine: `${(await import('node:os')).cpus().length} CPU cores`, clients: CLIENTS };

try {
  // A wallet with history: 500 deposits in 2 blocks' worth of batches.
  await miner.rpc('blokun_generate', 60);
  const addrs = [];
  let t0 = performance.now();
  for (let i = 0; i < 500; i++) addrs.push(await ex.rpc('getnewaddress', `user-${i}`));
  report.getnewaddress_sequential_per_s = Math.round(500 / ((performance.now() - t0) / 1000));
  for (let i = 0; i < 500; i += 100) {
    const outs = Object.fromEntries(addrs.slice(i, i + 100).map((a) => [a, '0.5']));
    await miner.rpc('sendmany', '', outs);
  }
  await waitFor(async () => (await ex.rpc('getmempoolinfo')).size >= 5, { what: 'deposits relayed' });
  await miner.rpc('blokun_generate', 2);
  await waitFor(async () => (await ex.rpc('getblockcount')) === (await miner.rpc('getblockcount')), { what: 'sync' });

  // Batch withdrawal: one transaction paying 200 users.
  const dests = {};
  for (let i = 0; i < 200; i++) dests[await miner.rpc('getnewaddress')] = '0.01';
  t0 = performance.now();
  const batch = await ex.rpc('blokun_send', dests, 'batch-1');
  report.batch_withdrawal_200_outputs_ms = Math.round(performance.now() - t0);
  const tx = await ex.rpc('getrawtransaction', batch.txid, true);
  report.batch_withdrawal_bytes = tx.size;

  // Let the background keypool derivation finish so it does not compete with the measurement.
  await waitFor(async () => (await ex.rpc('blokun_status')).wallet.pool >= 1500, { what: 'keypool filled', timeout: 300_000 });
  const single = [];
  for (let i = 0; i < 300; i++) { const s = performance.now(); await ex.rpc('getbalances'); single.push(performance.now() - s); }
  report.single_client_getbalances = { p50_ms: pct(single, 0.5), p99_ms: pct(single, 0.99) };
  // Concurrent mixed reads.
  const calls = [['getblockcount'], ['getbalances'], ['getblockchaininfo'], ['listtransactions', '*', 100], ['listsinceblock', await ex.rpc('getblockhash', 50), 6], ['gettransaction', batch.txid], ['listunspent', 1, 9999999, [addrs[7]]], ['validateaddress', addrs[3]]];
  const lat = new Map(calls.map(([m]) => [m, []]));
  let done = 0, errors = 0;
  const until = Date.now() + SECONDS * 1000;
  await Promise.all(Array.from({ length: CLIENTS }, async (_, c) => {
    let i = c;
    while (Date.now() < until) {
      const [m, ...p] = calls[i++ % calls.length];
      const s = performance.now();
      try { await ex.rpc(m, ...p); lat.get(m).push(performance.now() - s); done++; } catch { errors++; }
    }
  }));
  report.mixed_reads = { requests: done, errors, per_second: Math.round(done / SECONDS), by_method: Object.fromEntries([...lat].map(([m, l]) => [m, { p50_ms: pct(l, 0.5), p99_ms: pct(l, 0.99) }])) };

  // Concurrent address generation (exchange onboarding burst).
  t0 = performance.now();
  await Promise.all(Array.from({ length: 200 }, (_, i) => ex.rpc('getnewaddress', `burst-${i}`)));
  report.getnewaddress_200_concurrent_ms = Math.round(performance.now() - t0);
  console.log(JSON.stringify(report, null, 2));
  writeFileSync(new URL('./rpc-load-result.json', import.meta.url), JSON.stringify(report, null, 2));
} finally {
  await miner.stop(); await ex.stop(); await relay.close();
}
