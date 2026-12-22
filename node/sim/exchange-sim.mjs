// blokund · exchange simulator.
//
// Runs a complete exchange integration against real blokund daemons on regtest, connected through
// the production relay code, while things go wrong on purpose:
//   • users deposit and withdraw all the time (one deposit address per deposit, rotated after use)
//   • some users pay an old deposit address again with third-party software (stranded outputs)
//   • the exchange node is killed with SIGKILL at random moments and restarted
//   • an attacker double-spends deposits with a heavier private branch: a shallow reorg (before the
//     deposit is credited) and a deep one (after it is credited → the ledger must reverse it)
//   • a reader hammers the RPC with the calls an exchange back office makes
// At the end it settles the network and proves the accounting invariants.
//
//   node --no-warnings sim/exchange-sim.mjs [--minutes=3] [--users=40] [--relay=fast|production] [--seed=1]

import { mkdtempSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRelay, startNode, waitFor } from '../test/harness.mjs';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { decodeAddress, encodeAddress } from '../lib/addr.mjs';
import { deriveAddress, sign } from '../lib/wots-native.mjs';

installRuntime();
const { encodeTx, txidOf, sighash } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const MINUTES = Number(arg('minutes', 3));
const USERS = Number(arg('users', 40));
const RELAY_MODE = arg('relay', 'fast');
const CONF = 6;               // confirmations to credit a deposit
const SPENDMINCONF = 10;      // confirmations before the hot wallet spends a deposit
const BLOCK_MS = Number(arg('blockms', 1500));
let seed = Number(arg('seed', 1));
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const net = networkParams('regtest', { genesisTime: 1 });
const K = (s) => BigInt(s.replace('.', '')); // "12.34500000" → kostab
const fmt = (k) => { const neg = k < 0n; const a = neg ? -k : k; return `${neg ? '-' : ''}${a / 100000000n}.${(a % 100000000n).toString().padStart(8, '0')}`; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const stats = { deposits: 0, depositKostab: 0n, credited: 0, withdrawRequests: 0, withdrawConfirmed: 0, crashes: 0, reorgs: [], strandedDeposits: 0, reversals: 0, holds: 0, rpcErrors: 0, retries: 0 };
const latency = new Map();
// If the run aborts before the final report (a timeout, a crash of the simulator itself), still leave a
// report behind so CI keeps the evidence.
let reportWritten = false;
process.on('exit', (code) => {
  if (reportWritten) return;
  const partial = JSON.stringify({ aborted: true, exitCode: code, stats }, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
  try { writeFileSync(new URL('./exchange-sim-result.json', import.meta.url), partial); } catch {}
});
function timed(method, ms) { const l = latency.get(method) ?? []; l.push(ms); latency.set(method, l); }

// ------------------------------------------------------------------ network
const relay = await startRelay({ ratePerMinute: process.env.LIMITE ? Number(process.env.LIMITE) : RELAY_MODE === 'production' ? null : 100_000 });
const nodes = [];
const spawnNode = async (o) => { const n = await startNode(o); nodes.push(n); return n; };
const miner = await spawnNode({ relays: [relay.url], name: 'miner', args: ['-spendminconf=1', '-keypool=200'] });
const users = await spawnNode({ relays: [relay.url], name: 'users', args: ['-spendminconf=1', '-keypool=400'] });
let exchange = await spawnNode({ relays: [relay.url], name: 'exchange', args: [`-spendminconf=${SPENDMINCONF}`, '-keypool=300'] });
const exchangeDir = exchange.datadir;
let exchangeUp = true;

/** RPC to the exchange node that survives crashes: retries until the node is back. */
async function ex(method, ...params) {
  for (let attempt = 0; ; attempt++) {
    if (!exchangeUp) { await sleep(100); continue; }
    const t0 = performance.now();
    try {
      const r = await exchange.rpc(method, ...params);
      timed(method, performance.now() - t0);
      return r;
    } catch (e) {
      if (e.code === -10 || e.code === undefined || /fetch failed|ECONNREFUSED|socket/.test(e.message)) { stats.retries++; await sleep(200); continue; }
      throw e;
    }
  }
}

log(`simulation: ${MINUTES} min · ${USERS} users · relay ${RELAY_MODE} · credit at ${CONF} conf · hot wallet spends after ${SPENDMINCONF}`);
await miner.rpc('blokun_generate', 30);
const fundUsers = async () => {
  const outs = {};
  for (let i = 0; i < 40; i++) outs[await users.rpc('getnewaddress')] = '25';
  await miner.rpc('sendmany', '', outs);
};
await fundUsers();
await miner.rpc('blokun_generate', 1);
await waitFor(async () => (await users.rpc('getbalance')) !== '0.00000000', { what: 'users funded' });

// ------------------------------------------------------------------ exchange back office
const accounts = new Map(); // user → { balance, address }
const addrOwner = new Map(); // address text → user
const credited = new Map();  // txid:vout → { user, amount }
const manualReview = new Map(); // stranded deposits (paid to a used address)
const withdrawals = new Map();  // id → { user, to, amount, txid, state }
let lastBlock = '';

async function depositAddress(user) {
  const a = await ex('getnewaddress', `user-${user}`);
  accounts.get(user).address = a;
  addrOwner.set(a, user);
  return a;
}
for (let u = 0; u < USERS; u++) { accounts.set(u, { balance: 0n, address: null }); await depositAddress(u); }

async function pollDeposits() {
  const r = await ex('listsinceblock', lastBlock || null, CONF, false, true);
  // 1) Removed by a reorganisation (gone, or back in the mempool): reverse the credit.
  for (const row of r.removed) {
    const key = `${row.txid}:${row.vout}`;
    if (manualReview.delete(key)) { stats.strandedDeposits--; continue; } // a stranded deposit that vanished
    const c = credited.get(key);
    if (!c) continue;
    accounts.get(c.user).balance -= c.amount; // reverse the credit; the account may go negative
    credited.delete(key);
    stats.reversals++;
    log(`REVERSAL: deposit ${key} of user ${c.user} reorganised away (${fmt(c.amount)} BLUN)`);
  }
  // 2) On the best chain (or in the mempool).
  for (const row of r.transactions) {
    if (row.category !== 'receive') continue;
    const key = `${row.txid}:${row.vout}`;
    if (row.confirmations < CONF) {
      // A credited deposit can come back below the credit depth: its block was reorganised away and
      // the same transaction was mined again in the new branch. It is still on the best chain, so it is
      // listed in `transactions`, not in `removed`. Hold it until it reaches the depth again.
      const c = credited.get(key);
      if (c) { accounts.get(c.user).balance -= c.amount; credited.delete(key); stats.holds++; log(`HOLD: deposit ${key} of user ${c.user} back at ${row.confirmations} confirmation(s), credit held`); }
      continue;
    }
    if (credited.has(key) || manualReview.has(key)) continue;
    const user = addrOwner.get(row.address);
    if (user === undefined) continue;
    if (row.blokun_stranded) { manualReview.set(key, { user, amount: K(row.amount) }); stats.strandedDeposits++; continue; }
    credited.set(key, { user, amount: K(row.amount) });
    accounts.get(user).balance += K(row.amount);
    stats.credited++;
    if (accounts.get(user).address === row.address) await depositAddress(user); // rotate after use
  }
  lastBlock = r.lastblock;
}

let wseq = 0;
async function requestWithdrawal(user) {
  const acc = accounts.get(user);
  if (acc.balance < 100_000_000n) return;
  const amount = (acc.balance * BigInt(10 + Math.floor(rnd() * 50))) / 100n;
  const id = `w-${++wseq}`;
  const to = await users.rpc('getnewaddress', `withdraw-${id}`);
  acc.balance -= amount; // hold the funds before asking the node to pay
  withdrawals.set(id, { user, to, amount, txid: null, state: 'requested' });
  stats.withdrawRequests++;
}

async function processWithdrawals() {
  for (const [id, w] of withdrawals) {
    if (w.state === 'requested') {
      try {
        const r = await ex('blokun_send', { [w.to]: fmt(w.amount) }, id);
        w.txid = r.txid; w.state = 'sent';
      } catch (e) {
        if (e.code === -6) continue; // hot wallet lacks spendable coins right now; retry later
        stats.rpcErrors++; log(`withdrawal ${id} error ${e.code}: ${e.message}`);
      }
    } else if (w.state === 'sent') {
      const g = await ex('gettransaction', w.txid).catch(() => null);
      if (g && g.confirmations >= 1) { w.state = 'confirmed'; stats.withdrawConfirmed++; }
    }
  }
}

// ------------------------------------------------------------------ actors
let running = true;
const tasks = [];

tasks.push((async () => { // miner
  let n = 0;
  while (running) { await miner.rpc('blokun_generate', 1).catch(() => {}); if (++n % 25 === 0) await fundUsers().catch(() => {}); await sleep(BLOCK_MS); }
})());

tasks.push((async () => { // depositors
  while (running) {
    const user = Math.floor(rnd() * USERS);
    const acc = accounts.get(user);
    const amount = (1 + Math.floor(rnd() * 900)) / 100;
    try {
      if (rnd() < 0.05) {
        // third-party wallet pays an address that already received (the exchange cannot spend it)
        const used = [...credited.keys()][Math.floor(rnd() * credited.size)];
        if (used) {
          const row = await miner.rpc('getrawtransaction', used.slice(0, 64), true).catch(() => null);
          const out = row?.vout[Number(used.slice(65))];
          if (out && addrOwner.has(out.scriptPubKey.address)) { await rawPay(out.scriptPubKey.address, 0.5); stats.deposits++; stats.depositKostab += 50_000_000n; }
        }
      } else if (acc.address) {
        await users.rpc('sendtoaddress', acc.address, amount.toFixed(2));
        stats.deposits++; stats.depositKostab += BigInt(Math.round(amount * 100)) * 1_000_000n;
      }
    } catch { /* users wallet waiting for confirmations, or the address just got used */ }
    await sleep(150 + rnd() * 300);
  }
})());

tasks.push((async () => { // back office
  while (running) {
    await pollDeposits().catch((e) => { stats.rpcErrors++; log('poll error', e.message); });
    if (rnd() < 0.5) await requestWithdrawal(Math.floor(rnd() * USERS));
    await processWithdrawals().catch((e) => { stats.rpcErrors++; log('withdraw loop error', e.message); });
    await sleep(300);
  }
})());

tasks.push((async () => { // read load (what dashboards and support tools do)
  const calls = [['getblockcount'], ['getbalances'], ['getblockchaininfo'], ['listtransactions', '*', 50], ['getmempoolinfo'], ['listunspent', 1]];
  while (running) {
    const [m, ...p] = calls[Math.floor(rnd() * calls.length)];
    await ex(m, ...p).catch(() => {});
    await sleep(5);
  }
})());

tasks.push((async () => { // chaos: SIGKILL the exchange node
  while (running) {
    await sleep(15_000 + rnd() * 20_000);
    if (!running) break;
    exchangeUp = false;
    await exchange.kill();
    stats.crashes++;
    log(`CRASH #${stats.crashes}: exchange node killed with SIGKILL`);
    exchange = await spawnNode({ datadir: exchangeDir, relays: [relay.url], name: `exchange-${stats.crashes}`, args: [`-spendminconf=${SPENDMINCONF}`, '-keypool=300'] });
    await waitFor(async () => (await exchange.rpc('blokun_status')).synced, { what: 'exchange resync', timeout: 120_000 });
    exchangeUp = true;
  }
})());

/** A payment signed outside any wallet (third-party software, or an attacker's tool). */
async function rawKey(blun) {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const from = deriveAddress(master, 0);
  const fund = await miner.rpc('sendtoaddress', encodeAddress(net, from), String(blun));
  await waitFor(async () => (await miner.rpc('gettransaction', fund)).confirmations >= 1, { what: 'raw key funded', timeout: 60_000 });
  const raw = await miner.rpc('getrawtransaction', fund, true);
  const vout = raw.vout.find((o) => o.scriptPubKey.hex === toHex(from)).n;
  const spend = async (toHexAddr, value) => {
    const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(fund), prevIndex: vout, sig: new Uint8Array(1120) }], outputs: [{ value, type: 1, addr: fromHex(toHexAddr) }] };
    const id = await txidOf(tx);
    tx.inputs[0].sig = sign(master, 0, await sighash(id, 0));
    return { hex: toHex(encodeTx(tx)), txid: toHex(id) };
  };
  return { master, spend, value: Math.round(blun * 1e8) };
}
async function rawPay(toText, blun) {
  const k = await rawKey(blun);
  const p = await k.spend(decodeAddress(net, toText).hex, k.value);
  return users.rpc('sendrawtransaction', p.hex);
}

/** Double-spend attack with a private branch that becomes public `depth` blocks after the deposit. */
async function attack(depth) {
  const user = Math.floor(rnd() * USERS);
  const k = await rawKey(40);
  const victim = accounts.get(user).address;
  const deposit = await k.spend(decodeAddress(net, victim).hex, k.value);
  const theft = await k.spend(toHex(deriveAddress(k.master, 1)), k.value);
  const forkHeight = await miner.rpc('getblockcount');
  // attacker node: copy of the public chain up to the fork, isolated on its own relay
  const blocks = [];
  for (let h = 1; h <= forkHeight; h++) blocks.push(Buffer.from(await miner.rpc('getblock', await miner.rpc('getblockhash', h), 0), 'hex'));
  const boot = join(mkdtempSync(join(tmpdir(), 'attack-')), 'chain.bin');
  writeFileSync(boot, Buffer.concat(blocks.map((b, i) => { const p = Buffer.alloc(8); p.writeUInt32BE(i + 1); p.writeUInt32BE(b.length, 4); return Buffer.concat([p, b]); })));
  const priv = await startRelay({ ratePerMinute: 100_000 });
  const att = await spawnNode({ relays: [priv.url], name: `attacker-${depth}`, args: [`-bootstrap=${boot}`, '-spendminconf=1'] });
  await waitFor(async () => (await att.rpc('getblockcount')) >= forkHeight, { what: 'attacker bootstrap' });
  await att.rpc('sendrawtransaction', theft.hex);
  await users.rpc('sendrawtransaction', deposit.hex);
  log(`ATTACK: user ${user} deposits 40 BLUN (${deposit.txid.slice(0, 12)}…) while a private branch double-spends it; release after ${depth} confirmations`);
  await waitFor(async () => (await miner.rpc('gettransaction', deposit.txid).catch(() => ({ confirmations: 0 }))).confirmations >= depth
    || (await users.rpc('getrawtransaction', deposit.txid, true).catch(() => ({}))).confirmations >= depth, { what: 'deposit depth', timeout: 300_000 });
  const pub = await miner.rpc('getblockcount');
  await att.rpc('blokun_generate', pub - forkHeight + 15);
  await att.stop();
  unlinkSync(join(att.datadir, 'regtest', 'relays.json'));
  const att2 = await spawnNode({ datadir: att.datadir, relays: [relay.url], name: `attacker-${depth}-public` });
  // The miner must be on the attacker's branch too before the attacker goes away: the relay limits blocks per minute,
  // so the users can switch while the miner is still ahead on the public branch, which then wins back fairly.
  const onBranch = async (n) => (await n.rpc('getrawtransaction', theft.txid, true).catch(() => ({}))).confirmations >= 1;
  const ok = await waitFor(async () => (await onBranch(users)) && (await onBranch(miner)), { what: 'attacker branch adopted', timeout: 120_000 }).then(() => true, () => false);
  if (!ok || process.env.ATTACK_DEBUG) {
    log(`attacker tip ${await att2.rpc('getblockcount')} · public tip ${await miner.rpc('getblockcount')} · users tips ${JSON.stringify((await users.rpc('getchaintips')).slice(0, 3))}`);
    log(`attacker log:\n${att2.lines.slice(-8).join('\n')}`);
  }
  stats.reorgs.push({ depth, deposit: deposit.txid, adopted: ok });
  log(`ATTACK ${ok ? 'branch adopted by the network' : 'branch NOT adopted (public chain grew faster)'} · reorg depth ${depth}`);
  await att2.stop(); await priv.close();
}

tasks.push((async () => { // attacks
  await sleep(15_000);
  if (running) await attack(1).catch((e) => log('attack error', e.message));
  await sleep(5_000);
  if (running) await attack(CONF + 2).catch((e) => log('attack error', e.message));
})());

// progress
const t0 = Date.now();
const progress = setInterval(() => log(`deposits ${stats.deposits} · credited ${stats.credited} · withdrawals ${stats.withdrawConfirmed}/${stats.withdrawRequests} · crashes ${stats.crashes}`), 15_000);
await sleep(MINUTES * 60_000);
running = false;
clearInterval(progress);
log('stopping activity, settling the network…');
await Promise.allSettled(tasks);
exchangeUp = true;
await waitFor(async () => (await exchange.rpc('blokun_status')).synced, { what: 'exchange synced', timeout: 120_000 });

// settle: mine until every withdrawal is confirmed and every deposit is past the credit depth
for (let i = 0; i < 60; i++) {
  await miner.rpc('blokun_generate', 1);
  await sleep(400);
  await pollDeposits();
  await processWithdrawals();
  const open = [...withdrawals.values()].filter((w) => w.state !== 'confirmed').length;
  const mem = (await exchange.rpc('getrawmempool')).length;
  if (!open && !mem && i > CONF + 2) break;
}
// Deposits published late (the production relays allow ~60 transactions per minute per IP, so the users node
// queues them) can still be confirming here. Reconcile only after every payment left the users' mempool and
// every exchange output is past the credit depth; otherwise the ledger is compared before those deposits could
// be credited (the cause of the rare "wallet > ledger" and "stranded ≠ manual review" reports).
for (let i = 0; i < SPENDMINCONF + 2; i++) { await miner.rpc('blokun_generate', 1); await sleep(300); }
for (let i = 0; i < 300; i++) {
  const usersMem = (await users.rpc('getrawmempool')).length;
  const exMem = (await exchange.rpc('getrawmempool')).length;
  const young = (await exchange.rpc('listunspent', 0)).filter((u) => u.confirmations < CONF).length;
  if (!usersMem && !exMem && !young) break;
  await miner.rpc('blokun_generate', 1);
  await sleep(400);
  await pollDeposits();
  await processWithdrawals();
}
// Reconcile only when every node is on the same best block (same hash, not just the same height).
await waitFor(async () => {
  const tip = await miner.rpc('getbestblockhash');
  return (await exchange.rpc('getbestblockhash')) === tip && (await users.rpc('getbestblockhash')) === tip;
}, { what: 'final sync (same tip hash)' });
await pollDeposits();

// ------------------------------------------------------------------ invariants
const failures = [];
for (const [id, w] of withdrawals) if (w.state !== 'confirmed') {
  const g = await exchange.rpc('gettransaction', w.txid, true, true).catch((e) => ({ erro: e.message }));
  console.log('PRESO', id, w.txid, 'conf', g.confirmations, g.blokun_state, g.erro ?? '');
  const hex = g.hex; for (const n of [exchange, miner]) console.log('PRESO aceita?', n.name, JSON.stringify(await n.rpc('testmempoolaccept', [hex]).catch((e) => e.message)), await n.rpc('sendrawtransaction', hex).catch((e) => e.message));
  const { decodeTx } = await import('../../src/core/tx.js'); const { tx } = decodeTx(fromHex(hex));
  for (const i of tx.inputs) { const pid = toHex(i.prevTxid); const chainTx = await miner.rpc('getrawtransaction', pid, true).catch((e) => ({ erro: e.message })); console.log('PRESO entrada', pid.slice(0, 12), i.prevIndex, 'conf', chainTx.confirmations, chainTx.erro ?? '', 'creditada', credited.has(pid + ':' + i.prevIndex), 'reorg', stats.reorgs.map((r) => r.deposit === pid)); }
}
const b = (await exchange.rpc('getbalances')).mine;
const walletClean = K(b.trusted) + K(b.blokun_pending_confirmations) + K(b.blokun_unconfirmed_change) + K(b.untrusted_pending);
let ledger = 0n;
for (const a of accounts.values()) ledger += a.balance;
for (const w of withdrawals.values()) if (w.state !== 'confirmed') ledger += w.amount; // held, not yet paid
const manual = [...manualReview.values()].reduce((s, x) => s + x.amount, 0n);
if (walletClean !== ledger) failures.push(`solvency: wallet ${fmt(walletClean)} ≠ ledger ${fmt(ledger)}`);
if (K(b.blokun_stranded) + K(b.blokun_key_used) !== manual) failures.push(`stranded ${b.blokun_stranded} + key-used ${b.blokun_key_used} ≠ manual review ${fmt(manual)}`);
// every withdrawal paid exactly once and to the right address
const paid = new Map();
for (const [id, w] of withdrawals) {
  if (w.state !== 'confirmed') { failures.push(`withdrawal ${id} not confirmed`); continue; }
  if (paid.has(w.txid) && paid.get(w.txid) !== id) failures.push(`txid ${w.txid} reused by two withdrawals`);
  paid.set(w.txid, id);
  const got = K(await users.rpc('getreceivedbyaddress', w.to, 1));
  if (got !== w.amount) failures.push(`withdrawal ${id}: ${w.to} received ${fmt(got)}, expected ${fmt(w.amount)}`);
}
// no exchange key ever spent twice (best chain), and every exchange-signed input belongs to one txid
const spentBy = new Map();
const chainDeposits = new Map(); // txid:vout → output paid to a user deposit address on the best chain
const tip = await miner.rpc('getblockcount');
for (let h = 1; h <= tip; h++) {
  const blk = await miner.rpc('getblock', await miner.rpc('getblockhash', h), 2);
  for (const t of blk.tx) for (const vin of t.vin) {
    if (!vin.prevout) continue;
    const prev = spentBy.get(vin.prevout.address);
    if (prev && prev !== t.txid && addrOwner.has(vin.prevout.address)) failures.push(`exchange address ${vin.prevout.address} spent by ${prev} and ${t.txid}`);
    spentBy.set(vin.prevout.address, t.txid);
  }
  for (const t of blk.tx) t.vout.forEach((o, n) => {
    const a = o.scriptPubKey?.address;
    if (a && addrOwner.has(a)) chainDeposits.set(`${t.txid}:${n}`, { amount: K(o.value), height: h });
  });
}
const deep = stats.reorgs.find((r) => r.depth > CONF);
// The double-spent deposit of the deep attack must end up uncredited (reversed, held, or never credited),
// and its transaction must not be on the best chain. Whether it was credited first depends on timing.
// If the public branch won, the deposit is good money: it must be on the best chain and credited
// (or in manual review, when its address had already received).
if (deep && !deep.adopted) {
  if (!chainDeposits.has(`${deep.deposit}:0`)) failures.push(`deep attack failed, but deposit ${deep.deposit}:0 is not on the best chain`);
  else if (!credited.has(`${deep.deposit}:0`) && !manualReview.has(`${deep.deposit}:0`)) failures.push(`deep attack failed, but deposit ${deep.deposit}:0 was neither credited nor put in manual review`);
}
if (deep?.adopted) {
  if (credited.has(`${deep.deposit}:0`)) failures.push(`deep reorg: double-spent deposit ${deep.deposit}:0 still credited`);
  if (chainDeposits.has(`${deep.deposit}:0`)) failures.push(`deep reorg: double-spent deposit ${deep.deposit}:0 is on the best chain`);
}
const shallow = stats.reorgs.find((r) => r.depth <= CONF);
if (shallow?.adopted && credited.has(`${shallow.deposit}:0`)) failures.push('shallow reorg: deposit was credited before CONF');

// Diagnostics, printed only when an invariant fails, so a failing CI run explains itself.
let diagnostics;
if (failures.length) {
  const notBooked = [...chainDeposits].filter(([k, d]) => tip - d.height + 1 >= CONF && !credited.has(k) && !manualReview.has(k));
  const bookedOffChain = [...credited].filter(([k]) => !chainDeposits.has(k));
  const belowConf = [...credited].filter(([k]) => chainDeposits.has(k) && tip - chainDeposits.get(k).height + 1 < CONF);
  // Wallet outputs the node keeps out of reach (stranded / key-used) versus the manual-review list, by txid:vout.
  const blocked = (await exchange.rpc('listunspent', 0)).filter((u) => u.blokun_status === 'stranded' || u.blokun_status === 'key-used');
  const blockedKeys = new Set(blocked.map((u) => `${u.txid}:${u.vout}`));
  const blockedNotInReview = blocked.filter((u) => !manualReview.has(`${u.txid}:${u.vout}`)).map((u) => {
    const k = `${u.txid}:${u.vout}`;
    return { key: k, amount: u.amount, status: u.blokun_status, label: u.label, depositAddress: addrOwner.has(u.address), credited: credited.has(k), onChainDeposit: chainDeposits.has(k), confirmations: u.confirmations };
  });
  const reviewNotBlocked = [...manualReview].filter(([k]) => !blockedKeys.has(k)).map(([k, m]) => ({ key: k, amount: fmt(m.amount), user: m.user }));
  // Every exchange output the node counts in walletClean, explained: a credited deposit, change of one of our own
  // payments, or unexplained (listed). Plus the ledger implied by the chain (credits − paid withdrawals − fees).
  const sends = new Map();
  for (const t of await exchange.rpc('listtransactions', '*', 100000)) if (t.category === 'send') sends.set(t.txid, t);
  const counted = (await exchange.rpc('listunspent', 0)).filter((u) => !['stranded', 'key-used', 'spending'].includes(u.blokun_status));
  const unexplained = counted.filter((u) => !credited.has(`${u.txid}:${u.vout}`) && !sends.has(u.txid))
    .map((u) => ({ key: `${u.txid}:${u.vout}`, amount: u.amount, status: u.blokun_status, label: u.label, confirmations: u.confirmations, depositAddress: addrOwner.has(u.address), onChainDeposit: chainDeposits.has(`${u.txid}:${u.vout}`), manual: manualReview.has(`${u.txid}:${u.vout}`) }));
  let fees = 0n;
  for (const t of sends.values()) if (t.fee) fees += K(String(t.fee).replace('-', ''));
  const creditedSum = [...credited.values()].reduce((x, c) => x + c.amount, 0n);
  const paidSum = [...withdrawals.values()].filter((w) => w.state === 'confirmed').reduce((x, w) => x + w.amount, 0n);
  diagnostics = {
    unexplainedWalletOutputs: { count: unexplained.length, total: fmt(unexplained.reduce((x, u) => x + K(u.amount), 0n)), rows: unexplained },
    ledgerFromChain: { credited: fmt(creditedSum), paidWithdrawals: fmt(paidSum), feesFromSends: fmt(fees), countedOutputs: counted.length },
    blockedNotInReview, reviewNotBlocked,
    creditedBelowConf: { count: belowConf.length, rows: belowConf.map(([k, c]) => ({ key: k, amount: fmt(c.amount) })) },
    tips: { exchange: await exchange.rpc('getbestblockhash'), miner: await miner.rpc('getbestblockhash') },
    balances: b,
    exchangeMempool: await exchange.rpc('getrawmempool'),
    depositsOnChainNotBooked: { count: notBooked.length, total: fmt(notBooked.reduce((x, [, d]) => x + d.amount, 0n)), rows: notBooked.map(([k, d]) => ({ key: k, amount: fmt(d.amount), height: d.height })) },
    creditedButNotOnChain: { count: bookedOffChain.length, total: fmt(bookedOffChain.reduce((x, [, c]) => x + c.amount, 0n)), rows: bookedOffChain.map(([k, c]) => ({ key: k, amount: fmt(c.amount) })) },
    openWithdrawals: [...withdrawals].filter(([, w]) => w.state !== 'confirmed').map(([id, w]) => ({ id, state: w.state, txid: w.txid, amount: fmt(w.amount) })),
  };
}

const pct = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]?.toFixed(1); };
const lat = Object.fromEntries([...latency].map(([m, l]) => [m, { calls: l.length, p50_ms: Number(pct(l, 0.5)), p99_ms: Number(pct(l, 0.99)) }]));
const report = {
  minutes: MINUTES, users: USERS, relay: RELAY_MODE, height: tip,
  deposits: stats.deposits, credited: stats.credited, strandedDepositsInManualReview: stats.strandedDeposits,
  withdrawals: { requested: stats.withdrawRequests, confirmed: stats.withdrawConfirmed },
  crashes: stats.crashes, reorgs: stats.reorgs, reversals: stats.reversals, holds: stats.holds, transientRetries: stats.retries, rpcErrors: stats.rpcErrors,
  walletClean: fmt(walletClean), ledger: fmt(ledger), stranded: b.blokun_stranded, keyUsed: b.blokun_key_used, addressesAudited: spentBy.size,
  networkHealth: await exchange.rpc('blokun_networkhealth').then((h) => ({ credit_safe: h.credit_safe, reasons: h.reasons, last_reorg: h.last_reorg }), (e) => ({ error: e.message })),
  rpcLatency: lat, failures, ...(diagnostics ? { diagnostics } : {}),
};
console.log(JSON.stringify(report, null, 2));
writeFileSync(new URL('./exchange-sim-result.json', import.meta.url), JSON.stringify(report, null, 2));
reportWritten = true;
console.log(failures.length ? `\n✗ ${failures.length} invariant(s) failed` : '\n✓ all invariants hold');
for (const n of nodes) await n.stop().catch(() => {});
await relay.close();
process.exit(failures.length ? 1 : 0);
void existsSync;
