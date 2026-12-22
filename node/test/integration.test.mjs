// blokund integration tests: real daemons on regtest, talking through the production relay code.
//   node test/integration.test.mjs        (VERBOSE=1 shows node logs)
import { writeFileSync, readFileSync, mkdtempSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startRelay, startNode, waitFor, check } from './harness.mjs';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { decodeAddress, encodeAddress } from '../lib/addr.mjs';
import { deriveAddress, sign } from '../lib/wots-native.mjs';
import { Journal } from '../lib/storage.mjs';

installRuntime();
const { encodeTx, txidOf, sighash, decodeTx } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const { deriveMaster } = await import('../../src/core/seed.js');

let passed = 0;
const started = [];
async function test(name, fn) {
  const t0 = performance.now();
  await fn();
  passed++;
  console.log(`  ✓ ${name} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}
const node = async (o) => { const n = await startNode(o); started.push(n); return n; };
const net = networkParams('regtest', { genesisTime: 1 });
const height = (n) => n.rpc('getblockcount');
const synced = (nodes, h) => waitFor(async () => { for (const n of nodes) if ((await height(n)) !== h) return false; return true; }, { what: `height ${h}` });

/** Pays `to` from a throw-away key signed outside any wallet (like third-party software would). */
async function rawPay(to, blun) {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const from = deriveAddress(master, 0);
  const fund = await miner.rpc('sendtoaddress', encodeAddress(net, from), String(blun));
  await miner.rpc('blokun_generate', 1);
  await synced([miner, users, exchange], await height(miner));
  const raw = await miner.rpc('getrawtransaction', fund, true);
  const vout = raw.vout.find((o) => o.scriptPubKey.hex === toHex(from)).n;
  const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(fund), prevIndex: vout, sig: new Uint8Array(1120) }], outputs: [{ value: Math.round(blun * 1e8), type: 1, addr: decodeAddress(net, to).addr }] };
  const id = await txidOf(tx);
  tx.inputs[0].sig = sign(master, 0, await sighash(id, 0));
  return users.rpc('sendrawtransaction', toHex(encodeTx(tx)));
}

console.log('blokund · integration tests');
const relay = await startRelay({ ratePerMinute: 100_000 });
const miner = await node({ relays: [relay.url], name: 'miner', args: ['-spendminconf=1'] });
const users = await node({ relays: [relay.url], name: 'users', args: ['-spendminconf=1'] });
const exchange = await node({ relays: [relay.url], name: 'exchange', args: ['-spendminconf=3'] });

try {
  await test('a second node cannot open an active wallet directory', async () => {
    const result = spawnSync(process.execPath, ['--no-warnings', new URL('../blokund.mjs', import.meta.url).pathname,
      '-regtest', `-datadir=${exchange.datadir}`, '-rpcport=0'], { encoding: 'utf8', timeout: 10_000 });
    check(result.status === 1 && /Wallet journal already in use/.test(result.stderr), 'second process refused');
    check(!result.stdout.includes('RPC listening'), 'second node never opened RPC');
    const a = await exchange.rpc('getnewaddress', 'original-owner');
    check(decodeAddress(net, a).hex, 'original owner is still operational');
  });

  await test('regtest mining pays fresh addresses; peers sync through the relay', async () => {
    await miner.rpc('blokun_generate', 25);
    await synced([miner, users, exchange], 25);
    const b = await miner.rpc('getbalances');
    // A reward at height h can be spent in block h + maturity (10 here): at tip 25, heights 1..16 are mature.
    check(b.mine.trusted === '800.00000000', `16 mature rewards expected, got ${b.mine.trusted}`);
    check(b.mine.immature === '450.00000000', `9 immature rewards, got ${b.mine.immature}`);
  });

  let fundTx;
  await test('funding many user addresses with one sendmany', async () => {
    const outs = {};
    for (let i = 0; i < 12; i++) outs[await users.rpc('getnewaddress', `u${i}`)] = '10';
    fundTx = await miner.rpc('sendmany', '', outs);
    await waitFor(async () => (await users.rpc('getrawmempool')).includes(fundTx), { what: 'mempool propagation' });
    await miner.rpc('blokun_generate', 1);
    await synced([miner, users, exchange], 26);
    const tx = await users.rpc('gettransaction', fundTx);
    check(tx.amount === '120.00000000' && tx.confirmations === 1, JSON.stringify(tx).slice(0, 200));
  });

  let depAddr, depTx;
  await test('deposit: seen in mempool at 0 conf, then confirmed; spendable only after -spendminconf', async () => {
    depAddr = await exchange.rpc('getnewaddress', 'alice');
    const info = await exchange.rpc('getaddressinfo', depAddr);
    check(info.ismine && info.labels[0] === 'alice' && !info.blokun_received, 'fresh deposit address');
    await users.rpc('blokun_generate', 3); // users need confirmations on their coins too
    await synced([miner, users, exchange], 29);
    depTx = await users.rpc('sendtoaddress', depAddr, '7.25');
    const seen = await waitFor(async () => (await exchange.rpc('listsinceblock')).transactions.find((t) => t.txid === depTx), { what: 'deposit in mempool' });
    check(seen.confirmations === 0 && seen.category === 'receive' && seen.amount === '7.25000000' && seen.label === 'alice', JSON.stringify(seen));
    await miner.rpc('blokun_generate', 1);
    await synced([exchange], 30);
    let u = await exchange.rpc('listunspent', 1);
    check(u.length === 1 && u[0].spendable === false && u[0].blokun_status === 'pending-confirmations', JSON.stringify(u));
    await miner.rpc('blokun_generate', 2);
    await synced([exchange], 32);
    u = await exchange.rpc('listunspent', 1);
    check(u[0].spendable === true && u[0].confirmations === 3, JSON.stringify(u));
    check((await exchange.rpc('getreceivedbyaddress', depAddr, 1)) === '7.25000000', 'getreceivedbyaddress');
    check((await exchange.rpc('getbalance')) === '7.25000000', 'getbalance');
  });

  await test('a second deposit to the same address is flagged as stranded (one-time keys)', async () => {
    // blokund and the Blokun app refuse to pay a used address; other software might not.
    check((await users.raw('sendtoaddress', [depAddr, '1'])).body.error.code === -5, 'users node refuses');
    const again = await rawPay(depAddr, 1);
    await waitFor(async () => (await exchange.rpc('getrawmempool')).includes(again), { what: 'second deposit' });
    await miner.rpc('blokun_generate', 1);
    await synced([exchange], await height(miner));
    const b = await exchange.rpc('getbalances');
    check(b.mine.blokun_stranded === '1.00000000' && b.mine.trusted === '7.25000000', JSON.stringify(b.mine));
    const rows = (await exchange.rpc('listsinceblock')).transactions.filter((t) => t.txid === again);
    check(rows[0]?.blokun_stranded === true, 'row carries blokun_stranded');
    const v = await exchange.rpc('validateaddress', depAddr);
    check(v.isvalid && v.blokun_used === true, 'validateaddress reports used');
  });

  await test('withdrawals refuse addresses that already received, duplicates and own addresses', async () => {
    const used = await users.rpc('getnewaddress');
    const t = await miner.rpc('sendtoaddress', used, '1');
    await waitFor(async () => (await exchange.rpc('getrawmempool')).includes(t), { what: 'tx' });
    for (const [args, code] of [
      [[used, '1'], -5],
      [[depAddr, '1'], -5],
    ]) {
      const r = await exchange.raw('sendtoaddress', args);
      check(r.body.error?.code === code, `expected ${code}: ${JSON.stringify(r.body.error)}`);
    }
    const fresh = await users.rpc('getnewaddress');
    const d = await exchange.raw('sendmany', ['', { [fresh]: '1', [fresh.toUpperCase()]: '1' }]);
    check(d.body.error?.code === -8 || d.body.error?.code === -5, `duplicate: ${JSON.stringify(d.body.error)}`);
  });

  let wd;
  await test('withdrawal with blokun_send is idempotent (same request_id → same txid, also after restart)', async () => {
    const to = await users.rpc('getnewaddress', 'alice-withdraw');
    const attempts = await Promise.all([
      exchange.rpc('blokun_send', { [to]: '2.5' }, 'wd-0001'),
      exchange.rpc('blokun_send', [{ address: to.toUpperCase(), amount: '2.50000000' }], 'wd-0001'),
    ]);
    const r1 = attempts.find(r => !r.duplicate);
    const r2 = attempts.find(r => r.duplicate);
    check(r1.txid === r2.txid && r2.duplicate === true && !r1.duplicate, JSON.stringify([r1, r2]));
    const other = await users.rpc('getnewaddress');
    for (const params of [[{ [other]: '2.5' }, 'wd-0001'], [{ [to]: '2.50000001' }, 'wd-0001'], [{ [to]: '2.5' }, 'wd-0001', [0]]]) {
      const mismatch = await exchange.raw('blokun_send', params);
      check(mismatch.body.error?.code === -8, 'same request ID with different withdrawal details');
    }
    wd = r1.txid;
    await waitFor(async () => (await users.rpc('getrawmempool')).includes(wd), { what: 'withdrawal propagated' });
    const g = await exchange.rpc('gettransaction', wd);
    check(g.amount === '-2.50000000' && g.details[0].category === 'send', JSON.stringify(g).slice(0, 300));
    await exchange.stop();
    const again = await node({ datadir: exchange.datadir, relays: [relay.url], name: 'exchange2', args: ['-spendminconf=3'] });
    started.push(again);
    Object.assign(exchange, again);
    await waitFor(async () => (await exchange.rpc('blokun_status')).synced, { what: 'exchange synced after restart' });
    const r3 = await exchange.rpc('blokun_send', { [to]: '2.5' }, 'wd-0001');
    check(r3.txid === wd && r3.duplicate, 'idempotent after restart');
    const mismatch = await exchange.raw('blokun_send', [{ [to]: '2.50000001' }, 'wd-0001']);
    check(mismatch.body.error?.code === -8, 'withdrawal details are bound after restart');
    await miner.rpc('blokun_generate', 1);
    await synced([exchange, users], await height(miner));
    check((await users.rpc('gettransaction', wd)).amount === '2.50000000', 'user received withdrawal');
  });

  await test('amounts are exact decimals; bad amounts and addresses get bitcoind error codes', async () => {
    const to = await users.rpc('getnewaddress');
    const res = await fetch(`http://127.0.0.1:${exchange.port}/`, { method: 'POST', headers: { authorization: exchange.auth }, body: `{"jsonrpc":"1.0","id":1,"method":"sendtoaddress","params":["${to}", 0.000000001]}` });
    check((await res.json()).error.code === -3, 'more than 8 decimals');
    const big = await exchange.raw('sendtoaddress', [to, '21000000.00000001']);
    check(big.body.error.code === -3, 'above max money');
    const bad = await exchange.raw('sendtoaddress', [to.slice(0, -1) + (to.endsWith('a') ? 'b' : 'a'), 1]);
    check(bad.body.error.code === -5, 'checksum');
    const mixed = await exchange.raw('validateaddress', [to.slice(0, 10).toUpperCase() + to.slice(10)]);
    check(mixed.body.result.isvalid === false, 'mixed case rejected');
    const upper = await exchange.raw('validateaddress', [to.toUpperCase()]);
    check(upper.body.result.isvalid === true && upper.body.result.address === to, 'uppercase accepted, canonical lowercase returned');
    const main = encodeAddress(networkParams('mainnet'), decodeAddress(net, to).addr);
    check((await exchange.raw('validateaddress', [main])).body.result.isvalid === false, 'mainnet address on regtest');
  });

  await test('JSON-RPC transport: 401, parse error, unknown method, batch, named params, 2.0, body limit', async () => {
    const url = `http://127.0.0.1:${exchange.port}/`;
    check((await fetch(url, { method: 'POST', body: '{}' })).status === 401, '401');
    check((await fetch(url, { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from('x:y').toString('base64') }, body: '{}' })).status === 401, 'wrong password');
    const pe = await fetch(url, { method: 'POST', headers: { authorization: exchange.auth }, body: '{nope' });
    check(pe.status === 500 && (await pe.json()).error.code === -32700, 'parse error');
    const nf = await exchange.raw('nosuchmethod');
    check(nf.status === 404 && nf.body.error.code === -32601, 'method not found');
    const batch = await (await fetch(url, { method: 'POST', headers: { authorization: exchange.auth }, body: JSON.stringify([{ id: 1, method: 'getblockcount' }, { id: 2, method: 'getbestblockhash' }]) })).json();
    check(batch.length === 2 && batch[0].result === await height(miner) && batch[1].result.length === 64, 'batch');
    const named = await (await fetch(url, { method: 'POST', headers: { authorization: exchange.auth }, body: JSON.stringify({ jsonrpc: '2.0', id: 'x', method: 'getblockhash', params: { height: 1 } }) })).json();
    check(named.jsonrpc === '2.0' && named.result.length === 64 && named.id === 'x', 'named params / 2.0');
    const huge = await fetch(url, { method: 'POST', headers: { authorization: exchange.auth }, body: 'x'.repeat(5_000_000) }).catch(() => ({ status: 413 }));
    check(huge.status === 413, `body limit ${huge.status}`);
    check((await (await fetch(`http://127.0.0.1:${exchange.port}/health`)).json()).status === 'ok', 'health');
  });

  await test('reorg: a confirmed deposit that is double-spent in a heavier branch is reported as removed', async () => {
    // An attacker controls a key with coins and signs two conflicting transactions with it.
    const attackerSeed = crypto.getRandomValues(new Uint8Array(32));
    const master = await deriveMaster(attackerSeed);
    const attackerAddr = deriveAddress(master, 0);
    const fund = await miner.rpc('sendtoaddress', encodeAddress(net, attackerAddr), '30');
    await waitFor(async () => (await users.rpc('getrawmempool')).includes(fund), { what: 'fund' });
    await miner.rpc('blokun_generate', 1);
    const h0 = await height(miner);
    await synced([exchange], h0);
    const fundRaw = await miner.rpc('getrawtransaction', fund, true);
    const vout = fundRaw.vout.find((o) => o.scriptPubKey.hex === toHex(attackerAddr)).n;
    const mk = async (toHexAddr) => {
      const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(fund), prevIndex: vout, sig: new Uint8Array(1120) }], outputs: [{ value: 30 * 1e8, type: 1, addr: fromHex(toHexAddr) }] };
      const id = await txidOf(tx);
      tx.inputs[0].sig = sign(master, 0, await sighash(id, 0));
      return { hex: toHex(encodeTx(tx)), txid: toHex(id) };
    };
    const victimAddr = decodeAddress(net, await exchange.rpc('getnewaddress', 'mallory')).hex;
    const deposit = await mk(victimAddr);
    const theft = await mk(toHex(deriveAddress(master, 1)));
    // Private branch: an isolated attacker node on its own relay mines the theft.
    const privRelay = await startRelay({ ratePerMinute: 100_000 });
    const attacker = await node({ relays: [privRelay.url], name: 'attacker' });
    // Give the attacker the public chain first (blocks file copy is the simplest isolated bootstrap).
    const best = [];
    for (let h = 1; h <= h0; h++) best.push(await miner.rpc('getblock', await miner.rpc('getblockhash', h), 0));
    const bootstrap = join(mkdtempSync(join(tmpdir(), 'boot-')), 'chain.bin');
    writeFileSync(bootstrap, Buffer.concat(best.map((hex, i) => { const b = Buffer.from(hex, 'hex'); const p = Buffer.alloc(8); p.writeUInt32BE(i + 1); p.writeUInt32BE(b.length, 4); return Buffer.concat([p, b]); })));
    await attacker.stop();
    const att = await node({ datadir: attacker.datadir, relays: [privRelay.url], name: 'attacker', args: [`-bootstrap=${bootstrap}`] });
    await synced([att], h0);
    await att.rpc('sendrawtransaction', theft.hex);
    // Public: the deposit confirms once.
    await users.rpc('sendrawtransaction', deposit.hex);
    await waitFor(async () => (await exchange.rpc('getrawmempool')).includes(deposit.txid), { what: 'deposit relayed' });
    await miner.rpc('blokun_generate', 1);
    await synced([exchange], h0 + 1);
    const before = await exchange.rpc('listsinceblock');
    check((await exchange.rpc('gettransaction', deposit.txid)).confirmations === 1, 'deposit confirmed once');
    await att.rpc('blokun_generate', 3); // heavier private branch with the theft
    // The attacker publishes its branch on the public relay.
    await att.stop();
    // Its relay receipts say "already published"; drop them so it republishes on the public relay.
    unlinkSync(join(attacker.datadir, 'regtest', 'relays.json'));
    const att2 = await node({ datadir: attacker.datadir, relays: [relay.url], name: 'attacker2' });
    await synced([exchange, att2], h0 + 3);
    const since = await exchange.rpc('listsinceblock', before.lastblock);
    check(since.removed.some((r) => r.txid === deposit.txid), `removed list: ${JSON.stringify(since.removed)}`);
    const g = await exchange.rpc('gettransaction', deposit.txid);
    check(g.confirmations === -1 && g.blokun_state === 'reorged-out' && g.walletconflicts.includes(theft.txid), JSON.stringify(g).slice(0, 400));
    check(!(await exchange.rpc('listunspent', 0)).some((u) => u.txid === deposit.txid), 'reversed deposit not in listunspent');
    await att2.stop(); await privRelay.close();
  });

  await test('reorg: a credited deposit mined again in the new branch comes back below the credit depth; it is held and released only at full depth', async () => {
    const CONF = 3;
    const h0 = await height(miner);
    await synced([exchange, users], h0);
    // Isolated branch that starts at h0, before the deposit exists.
    const privRelay = await startRelay({ ratePerMinute: 100_000 });
    const best = [];
    for (let h = 1; h <= h0; h++) best.push(await miner.rpc('getblock', await miner.rpc('getblockhash', h), 0));
    const bootstrap = join(mkdtempSync(join(tmpdir(), 'boot-')), 'chain.bin');
    writeFileSync(bootstrap, Buffer.concat(best.map((hex, i) => { const b = Buffer.from(hex, 'hex'); const p = Buffer.alloc(8); p.writeUInt32BE(i + 1); p.writeUInt32BE(b.length, 4); return Buffer.concat([p, b]); })));
    const fresh = await node({ relays: [privRelay.url], name: 'branch-init' });
    await fresh.stop();
    const att = await node({ datadir: fresh.datadir, relays: [privRelay.url], name: 'branch', args: [`-bootstrap=${bootstrap}`] });
    await synced([att], h0);
    // Public chain: an honest deposit confirms CONF times and is credited.
    const addr = await exchange.rpc('getnewaddress', 'remined');
    const txid = await users.rpc('sendtoaddress', addr, '2');
    await waitFor(async () => (await miner.rpc('getrawmempool')).includes(txid), { what: 'deposit relayed' });
    const raw = await miner.rpc('getrawtransaction', txid);
    await miner.rpc('blokun_generate', CONF);
    await synced([exchange], h0 + CONF);
    // The exchange ledger rule from docs/EXCHANGE-INTEGRATION.md, keyed by txid:vout.
    const credited = new Set();
    let cursor = null;
    const poll = async () => {
      const r = await exchange.rpc('listsinceblock', cursor, CONF, false, true);
      for (const row of r.transactions) {
        if (row.category !== 'receive' || row.address !== addr) continue;
        const key = `${row.txid}:${row.vout}`;
        if (row.confirmations >= CONF) credited.add(key); else credited.delete(key); // below depth → held
      }
      for (const row of r.removed) credited.delete(`${row.txid}:${row.vout}`);
      cursor = r.lastblock;
      return r;
    };
    await poll();
    check(credited.size === 1, 'deposit credited at full depth');
    // The branch mines CONF empty blocks, then the same deposit, then nothing: CONF + 1 blocks, heavier.
    await att.rpc('blokun_generate', CONF);
    await att.rpc('sendrawtransaction', raw);
    await att.rpc('blokun_generate', 1);
    await att.stop();
    unlinkSync(join(att.datadir, 'regtest', 'relays.json'));
    const pub = await node({ datadir: att.datadir, relays: [relay.url], name: 'branch-public' });
    await synced([exchange, miner], h0 + CONF + 1);
    await waitFor(async () => (await exchange.rpc('getbestblockhash')) === (await pub.rpc('getbestblockhash')), { what: 'exchange on the new branch' });
    const after = await poll();
    const row = after.transactions.find((t) => t.txid === txid);
    check(row && row.confirmations === 1, `deposit listed again with 1 confirmation: ${JSON.stringify(row)}`);
    check(!after.removed.some((t) => t.txid === txid), 'not in removed (it is still on the best chain)');
    check(credited.size === 0, 'credit held below the depth');
    await pub.stop(); await privRelay.close();
    // It is released again only once it is CONF deep.
    await miner.rpc('blokun_generate', CONF - 2);
    await synced([exchange], h0 + CONF + 1 + CONF - 2);
    await poll();
    check(credited.size === 0, `still held at ${CONF - 1} confirmations`);
    await miner.rpc('blokun_generate', 1);
    await synced([exchange], h0 + 2 * CONF);
    await poll();
    check(credited.size === 1, 'released at full depth');
  });

  await test('encrypted wallet: addresses keep flowing from the keypool while locked; signing needs the passphrase', async () => {
    const vault = await node({ relays: [relay.url], name: 'vault', args: ['-spendminconf=1'] });
    await synced([vault], await height(miner));
    const r = await vault.rpc('encryptwallet', 'correct horse battery staple');
    check(/encrypted/.test(r), r);
    const a = await vault.rpc('getnewaddress', 'locked-deposit');
    check(decodeAddress(net, a).hex, 'address while locked');
    const t = await miner.rpc('sendtoaddress', a, '3');
    await waitFor(async () => (await vault.rpc('getrawmempool')).includes(t), { what: 'vault deposit' });
    await miner.rpc('blokun_generate', 1);
    await synced([vault], await height(miner));
    const to = await users.rpc('getnewaddress');
    check((await vault.raw('sendtoaddress', [to, '1'])).body.error.code === -13, 'locked → -13');
    check((await vault.raw('walletpassphrase', ['wrong passphrase!!', 10])).body.error.code === -14, 'wrong passphrase → -14');
    await vault.rpc('walletpassphrase', 'correct horse battery staple', 30);
    const w = await vault.rpc('sendtoaddress', to, '1');
    check(w.length === 64, 'sent after unlock');
    await vault.rpc('walletlock');
    check((await vault.raw('blokun_backupphrase')).body.error.code === -13, 'phrase needs unlock');
    await vault.stop();
  });

  await test('cold wallet: watch-only node + offline blokun-signer; the signer refuses a second transaction for the same key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'signer-'));
    const env = { ...process.env, BLOKUN_SIGNER_PASSPHRASE: 'signer passphrase for tests' };
    const signer = (...a) => {
      const r = spawnSync(process.execPath, [new URL('../blokun-signer.mjs', import.meta.url).pathname, ...a, `-dir=${dir}`, '-network=regtest'], { env, encoding: 'utf8' });
      return r;
    };
    check(signer('init').status === 0, 'signer init');
    const signerJournal = new Journal(join(dir, 'signer.log'));
    await signerJournal.acquireWriter();
    try {
      const blocked = signer('export', '-count=1', `-out=${join(dir, 'blocked.json')}`);
      check(blocked.status === 1 && /Wallet journal already in use/.test(blocked.stderr), 'second offline process refused');
      check(!existsSync(join(dir, 'blocked.json')), 'no output from second offline process');
    } finally { signerJournal.close(); }
    const ex = signer('export', '-count=30', `-out=${join(dir, 'keys.json')}`);
    check(ex.status === 0, ex.stderr);
    const cold = await node({ relays: [relay.url], name: 'cold', args: ['-watchonly', '-spendminconf=1'] });
    await synced([cold], await height(miner));
    const imp = await cold.rpc('blokun_importsignerkeys', JSON.parse(readFileSync(join(dir, 'keys.json'), 'utf8')));
    check(imp.imported === 30, JSON.stringify(imp));
    const dep = await cold.rpc('getnewaddress', 'cold-1');
    const t = await miner.rpc('sendtoaddress', dep, '20');
    await waitFor(async () => (await cold.rpc('getrawmempool')).includes(t), { what: 'cold deposit' });
    await miner.rpc('blokun_generate', 1);
    await synced([cold], await height(miner));
    check((await cold.rpc('getbalances')).watchonly.trusted === '20.00000000', 'watch-only balance');
    const to = await users.rpc('getnewaddress');
    const pkg = await cold.rpc('blokun_createunsigned', { [to]: '5' }, 'cold-wd-1');
    const replay = await cold.rpc('blokun_createunsigned', [{ address: to, amount: '5.00000000' }], 'cold-wd-1');
    check(replay.unsigned === pkg.unsigned && replay.txid === pkg.txid, 'offline replay returns the original intent');
    check((await cold.raw('blokun_createunsigned', [{ [to]: '5.00000001' }, 'cold-wd-1'])).body.error?.code === -8, 'offline intent binds the authorised amount');
    check(pkg.prevtxs && Object.keys(pkg.prevtxs).length >= 1, 'package carries the previous transactions');
    // The signer computes the fee from prevtxs; every way of lying about it is refused before anything is signed.
    const refuse = async (name, mutate, re) => {
      const bad = structuredClone(pkg);
      await mutate(bad);
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(bad));
      const r = signer('sign', `-in=${join(dir, `${name}.json`)}`, `-out=${join(dir, `${name}-out.json`)}`, '-yes');
      check(r.status !== 0 && re.test(r.stderr), `${name}: ${r.stderr}`);
      check(!existsSync(join(dir, `${name}-out.json`)), `${name}: no output written`);
    };
    const ptx = Object.keys(pkg.prevtxs)[0];
    await refuse('no-prevtxs', (b) => { delete b.prevtxs; }, /no prevtxs/);
    await refuse('missing-prevtx', (b) => { delete b.prevtxs[ptx]; }, /missing from prevtxs/);
    await refuse('forged-prevtx', (b) => {
      const { tx: p } = decodeTx(fromHex(b.prevtxs[ptx]));
      for (const o of p.outputs) o.value += 1_000_000_000; // claims bigger inputs (hides a fee)
      b.prevtxs[ptx] = toHex(encodeTx(p));
    }, /does not hash/);
    await refuse('fee-field', (b) => { b.fee = Number(b.fee) + 1; }, /package says fee/);
    const retarget = async (b, edit) => { const { tx: x } = decodeTx(fromHex(b.unsigned)); edit(x); b.unsigned = toHex(encodeTx(x)); b.txid = toHex(await txidOf(x)); };
    await refuse('high-fee', (b) => retarget(b, (x) => { x.outputs[0].value -= 50_000_000; b.fee = Number(b.fee) + 50_000_000; }), /above -maxfee/);
    await refuse('pays-input-address', (b) => retarget(b, (x) => { x.outputs[0].addr = decodeAddress(net, b.inputs[0].address).addr; }), /input address/);
    // A package whose "change" was redirected shows no verified change: the person sees the whole amount leaving.
    const { tx: stolen } = decodeTx(fromHex(pkg.unsigned));
    for (const o of stolen.outputs) if (toHex(o.addr) !== decodeAddress(net, to).hex) o.addr = new Uint8Array(32).fill(3);
    const fake = { ...pkg, unsigned: toHex(encodeTx(stolen)), txid: toHex(await txidOf(stolen)) };
    writeFileSync(join(dir, 'fake.json'), JSON.stringify(fake));
    const f = signer('sign', `-in=${join(dir, 'fake.json')}`, `-out=${join(dir, 'fake-out.json')}`, '-dryrun');
    check(f.status === 0 && !/change, verified/.test(f.stdout) && /total leaving this wallet: 20(\.0+)? BLUN/.test(f.stdout), f.stdout + f.stderr);
    check(!existsSync(join(dir, 'fake-out.json')), 'dry run signs nothing');
    writeFileSync(join(dir, 'u.json'), JSON.stringify(pkg));
    const s = signer('sign', `-in=${join(dir, 'u.json')}`, `-out=${join(dir, 's.json')}`, '-yes');
    check(s.status === 0 && /values proven from prevtxs/.test(s.stdout), s.stderr + s.stdout);
    // The signer proves which output is change (its own key) instead of trusting the package.
    const lines = s.stdout.split('\n').filter((l) => l.includes('BLUN →'));
    const back = lines.filter((l) => !l.includes(to));
    check(lines.length === 2 && back.length === 1, `one payment and one change: ${s.stdout}`);
    check(/change, verified: signer key \d+/.test(back[0]) && /PAYMENT/.test(lines.find((l) => l.includes(to))), s.stdout);
    check(/total leaving this wallet: 5(\.0+)? BLUN \+ fee/.test(s.stdout), s.stdout);
    const signed = JSON.parse(readFileSync(join(dir, 's.json'), 'utf8'));
    const sub = await cold.rpc('blokun_submitsigned', signed.txid, signed.hex);
    check(sub.state === 'mempool', JSON.stringify(sub));
    // A forged package reusing the same key for a different transaction must be refused.
    const evil = { ...pkg };
    const { tx } = decodeTx(fromHex(pkg.unsigned));
    tx.outputs[0].value -= 1;
    evil.fee = Number(pkg.fee) + 1; // consistent fee, so the one-time-key rule is what refuses it
    evil.unsigned = toHex(encodeTx(tx));
    evil.txid = toHex(await txidOf(tx));
    writeFileSync(join(dir, 'evil.json'), JSON.stringify(evil));
    const e = signer('sign', `-in=${join(dir, 'evil.json')}`, `-out=${join(dir, 'e.json')}`, '-yes');
    check(e.status !== 0 && /refusing/.test(e.stderr), `signer must refuse: ${e.stderr}`);
    check(!existsSync(join(dir, 'e.json')), 'no output written');
    await waitFor(async () => (await miner.rpc('getrawmempool')).includes(signed.txid), { what: 'cold withdrawal relayed' });
    await miner.rpc('blokun_generate', 1);
    await synced([cold], await height(miner));
    check((await users.rpc('gettransaction', signed.txid)).confirmations === 1, 'cold withdrawal confirmed');

    // Signer restored from its phrase: signs nothing until it loads the node's reservations; then the key that
    // already signed refuses a different transaction, exactly as the original signer did.
    const phrase = signer('phrase').stdout.trim();
    const dir2 = mkdtempSync(join(tmpdir(), 'signer-restored-'));
    writeFileSync(join(dir2, 'phrase.txt'), phrase, { mode: 0o600 });
    const signer2 = (...a) => spawnSync(process.execPath, [new URL('../blokun-signer.mjs', import.meta.url).pathname, ...a, `-dir=${dir2}`, '-network=regtest'], { env, encoding: 'utf8' });
    check(signer2('init', `-restorephrasefile=${join(dir2, 'phrase.txt')}`).status === 0, 'restored signer init');
    const r1 = signer2('sign', `-in=${join(dir, 'evil.json')}`, `-out=${join(dir2, 'x.json')}`, '-yes');
    check(r1.status !== 0 && /restored from its phrase/.test(r1.stderr), `restored signer must wait: ${r1.stderr}`);
    const resv = await cold.rpc('blokun_signerreservations');
    check(resv.format === 'blokun-signer-reservations-v1' && resv.entries.some((e) => e.txid === signed.txid), JSON.stringify(resv));
    writeFileSync(join(dir2, 'r.json'), JSON.stringify(resv));
    const rc = signer2('reconcile', `-in=${join(dir2, 'r.json')}`);
    check(rc.status === 0, rc.stderr);
    const r2 = signer2('sign', `-in=${join(dir, 'evil.json')}`, `-out=${join(dir2, 'x.json')}`, '-yes');
    check(r2.status !== 0 && /refusing to sign a different transaction/.test(r2.stderr), `reconciled signer keeps the one-time rule: ${r2.stderr}`);
    // A reservation that contradicts the signer's own journal stops everything.
    const contra = structuredClone(resv); contra.entries = contra.entries.map((e) => ({ ...e, txid: 'cd'.repeat(32) }));
    writeFileSync(join(dir2, 'c.json'), JSON.stringify(contra));
    const rc2 = signer2('reconcile', `-in=${join(dir2, 'c.json')}`);
    check(rc2.status !== 0 && /Two transactions for one one-time key/.test(rc2.stderr), rc2.stderr);
    await cold.stop();
  });

  await test('restore from the 17-word phrase finds the same coins (app-compatible derivation)', async () => {
    const { phrase } = await exchange.rpc('blokun_backupphrase');
    check(phrase.split(' ').length === 17, 'phrase');
    const file = join(mkdtempSync(join(tmpdir(), 'phrase-')), 'p.txt');
    writeFileSync(file, phrase, { mode: 0o600 });
    const restored = await node({ relays: [relay.url], name: 'restored', args: [`-restorephrasefile=${file}`, '-spendminconf=3', '-restorewait=4'] });
    // Until synced and reconciled: no address, no payment (a used one-time key could be handed out or signed again).
    const early = await restored.raw('getnewaddress', []);
    check(early.body.error && /restored from its phrase/.test(early.body.error.message), JSON.stringify(early.body));
    const earlySend = await restored.raw('sendtoaddress', [await users.rpc('getnewaddress'), '1']);
    check(earlySend.body.error && /restored from its phrase|Insufficient|downloading/.test(earlySend.body.error.message), JSON.stringify(earlySend.body));
    check((await restored.rpc('blokun_walletrestore')).pending === true, 'restore pending');
    await synced([restored], await height(miner));
    const st = await waitFor(async () => { const x = await restored.rpc('blokun_walletrestore'); return x.pending ? false : x; }, { what: 'restore reconciled', timeout: 120_000, every: 1000 });
    check(st.status === 'ready' && st.reconciled_height >= 1, JSON.stringify(st));
    await waitFor(async () => JSON.stringify((await restored.rpc('getbalances')).mine) === JSON.stringify((await exchange.rpc('getbalances')).mine), { what: 'same balances', timeout: 30_000 });
    // A restored wallet must not hand out addresses the original already used.
    const fresh = await restored.rpc('getnewaddress');
    check(!(await restored.rpc('validateaddress', fresh)).blokun_used, 'fresh address after restore');
    await restored.stop();
  });

  await test('reorg that swaps the order of two payments to one address keeps the same output spendable (no flip)', async () => {
    // Two third-party payments to one exchange address: A first (credited), then B (stranded, manual review).
    // A reorganisation mines them in the opposite order. The spendable one must stay A, otherwise the
    // credited deposit silently becomes stranded and the hot wallet's balance no longer matches the ledger.
    const X = await exchange.rpc('getnewaddress', 'flip');
    const signed = async (blun) => {
      const master = crypto.getRandomValues(new Uint8Array(32));
      const from = deriveAddress(master, 0);
      const fund = await miner.rpc('sendtoaddress', encodeAddress(net, from), String(blun));
      await waitFor(async () => (await miner.rpc('getrawmempool')).includes(fund), { what: 'fund' });
      return { master, from, fund, blun };
    };
    const fa = await signed(5), fb = await signed(1);
    await miner.rpc('blokun_generate', 1);
    const h0 = await height(miner);
    await synced([exchange, users], h0);
    const build = async ({ master, from, fund, blun }) => {
      const raw = await miner.rpc('getrawtransaction', fund, true);
      const vout = raw.vout.find((o) => o.scriptPubKey.hex === toHex(from)).n;
      const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(fund), prevIndex: vout, sig: new Uint8Array(1120) }], outputs: [{ value: Math.round(blun * 1e8), type: 1, addr: decodeAddress(net, X).addr }] };
      const id = await txidOf(tx);
      tx.inputs[0].sig = sign(master, 0, await sighash(id, 0));
      return { hex: toHex(encodeTx(tx)), txid: toHex(id) };
    };
    const A = await build(fa), B = await build(fb);
    // Isolated branch from h0.
    const privRelay = await startRelay({ ratePerMinute: 100_000 });
    const best = [];
    for (let h = 1; h <= h0; h++) best.push(await miner.rpc('getblock', await miner.rpc('getblockhash', h), 0));
    const bootstrap = join(mkdtempSync(join(tmpdir(), 'boot-')), 'chain.bin');
    writeFileSync(bootstrap, Buffer.concat(best.map((hex, i) => { const b = Buffer.from(hex, 'hex'); const p = Buffer.alloc(8); p.writeUInt32BE(i + 1); p.writeUInt32BE(b.length, 4); return Buffer.concat([p, b]); })));
    const fresh = await node({ relays: [privRelay.url], name: 'flip-init' });
    await fresh.stop();
    const br = await node({ datadir: fresh.datadir, relays: [privRelay.url], name: 'flip-branch', args: [`-bootstrap=${bootstrap}`] });
    await synced([br], h0);
    // Public chain: A, then B.
    await users.rpc('sendrawtransaction', A.hex);
    await waitFor(async () => (await miner.rpc('getrawmempool')).includes(A.txid), { what: 'A relayed' });
    await miner.rpc('blokun_generate', 1);
    await users.rpc('sendrawtransaction', B.hex);
    await waitFor(async () => (await miner.rpc('getrawmempool')).includes(B.txid), { what: 'B relayed' });
    await miner.rpc('blokun_generate', 1);
    await synced([exchange], h0 + 2);
    const status = async () => Object.fromEntries((await exchange.rpc('listunspent', 0)).filter((u) => u.address === X).map((u) => [u.txid, u.blokun_status]));
    const before = await status();
    check(before[A.txid] !== 'stranded' && before[B.txid] === 'stranded', `before: A chosen, B stranded ${JSON.stringify(before)}`);
    // Branch: B, then A, then one more block (heavier).
    await br.rpc('sendrawtransaction', B.hex); await br.rpc('blokun_generate', 1);
    await br.rpc('sendrawtransaction', A.hex); await br.rpc('blokun_generate', 1);
    await br.rpc('blokun_generate', 1);
    await br.stop();
    unlinkSync(join(br.datadir, 'regtest', 'relays.json'));
    const pub = await node({ datadir: br.datadir, relays: [relay.url], name: 'flip-public' });
    await synced([exchange, miner], h0 + 3);
    await waitFor(async () => (await exchange.rpc('getbestblockhash')) === (await pub.rpc('getbestblockhash')), { what: 'exchange on the branch' });
    const after = await status();
    check(after[A.txid] !== 'stranded' && after[B.txid] === 'stranded', `after the reorg A must stay the spendable output: ${JSON.stringify(after)}`);
    const rows = (await exchange.rpc('listsinceblock')).transactions.filter((t) => t.address === X);
    check(rows.find((r) => r.txid === B.txid)?.blokun_stranded === true && !rows.find((r) => r.txid === A.txid)?.blokun_stranded, 'listsinceblock flags B, not A');
    // The choice lives in the wallet journal. A wallet restored from the phrase alone recomputes it from the
    // current chain (here: B is older on the branch), which is why custody restores keep the journal.
    await pub.stop(); await privRelay.close();
  });

  console.log(`\n${passed} integration tests passed`);
} catch (e) {
  console.error('\nFAILED:', e.stack || e.message);
  for (const n of started) if (n.lines.length) console.error(`--- ${n.name} (last lines)\n${n.lines.slice(-15).join('\n')}`);
  process.exitCode = 1;
} finally {
  for (const n of started) await n.stop().catch(() => {});
  await relay.close();
}
