// Mainnet smoke test (needs internet access to the public relays; runs in CI).
// Starts blokund on mainnet from the verified bootstrap file, waits until it catches up with the
// relays and checks the public chain through the RPC.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const datadir = mkdtempSync(join(tmpdir(), 'blokund-mainnet-'));
const boot = new URL('../../miner/cadeia-inicial.bin', import.meta.url).pathname;
const child = spawn(process.execPath, [new URL('../blokund.mjs', import.meta.url).pathname, `-datadir=${datadir}`, `-bootstrap=${boot}`, '-rpcport=0', '-disablewallet'], { stdio: ['ignore', 'pipe', 'pipe'] });
let port = null;
const lines = [];
const on = (b) => { for (const l of b.toString().split('\n')) if (l) { lines.push(l); console.log(l); const m = /RPC listening on [^:]+:(\d+)/.exec(l); if (m) port = Number(m[1]); } };
child.stdout.on('data', on); child.stderr.on('data', on);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
try {
  for (let i = 0; i < 1800 && !port; i++) { await sleep(100); if (child.exitCode !== null) throw new Error('node exited'); }
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  const rpc = async (method, ...params) => {
    const r = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).json();
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  let info;
  for (let i = 0; i < 120; i++) {
    info = await rpc('getblockchaininfo');
    if (!info.initialblockdownload && info.blocks > 1000) break;
    await sleep(5000);
  }
  console.log(JSON.stringify(info, null, 2));
  if (info.initialblockdownload) throw new Error('did not catch up with the relays in 10 minutes');
  const tip = await rpc('getblock', info.bestblockhash, 2);
  console.log(`tip #${tip.height} ${tip.hash} · ${tip.nTx} tx · ${new Date(tip.time * 1000).toISOString()}`);
  const donation = 'blk1ae3swd3lb6g3fobxuq64gxi7jk5qk2rq5z5zu5v6pxexfkhfvumvp6zpyn2q';
  const v = await rpc('validateaddress', donation);
  if (!v.isvalid) throw new Error('mainnet address rejected');
  console.log(`validateaddress ${donation}: valid · used=${v.blokun_used}`);
  const tips = await rpc('getchaintips');
  console.log(`chain tips: ${tips.length} (${tips.filter((t) => t.status !== 'active').length} side branches)`);
  console.log('MAINNET SMOKE OK');
} catch (e) { failed = true; console.error('MAINNET SMOKE FAILED:', e.message); }
child.kill('SIGTERM');
process.exit(failed ? 1 : 0);
