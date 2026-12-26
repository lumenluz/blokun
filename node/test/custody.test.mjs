// Custody hardening: wallets encrypted from birth on public networks, and RPC credentials with roles.
//  • A new wallet on testnet/mainnet never writes its seed in plain text; without a passphrase it refuses
//    to start (unless -insecureplaintextwallet). With -walletpassphrasefile it is encrypted from the first
//    record, starts locked, keeps handing out deposit addresses and signs only after walletpassphrase.
//  • read / send / admin credentials: a read login cannot pay, export, back up, unlock or stop; a send login
//    cannot export, back up, unlock or stop; anything not classified needs admin.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRelay, startNode, waitFor, check } from './harness.mjs';
import { makeRpcAuth, READ_METHODS, SEND_METHODS } from '../lib/rpc-server.mjs';

let passed = 0;
const nodes = [];
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); passed++; console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
  catch (e) { console.error(`  ✗ ${name}\n${e.stack || e.message}`); for (const n of nodes.slice(-2)) console.error(`--- ${n.name}\n${(n.lines ?? []).slice(-15).join('\n')}`); process.exitCode = 1; throw e; }
}

// A testnet node with no reachable relay (offline), started as a plain child process.
async function testnetNode(datadir, extra = [], name = 'testnet') {
  const argv = [new URL('../blokund.mjs', import.meta.url).pathname, '-testnet', `-datadir=${datadir}`, '-rpcport=0', '-relay=wss://127.0.0.1:9', '-keypool=20', '-verifythreads=1', ...extra];
  const env = { ...process.env }; for (const k of Object.keys(env)) if (k.startsWith('BLOKUN_TEST_')) delete env[k];
  const child = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'], env });
  const lines = []; let port = null;
  const on = (b) => { for (const l of b.toString().split('\n')) { if (!l) continue; lines.push(l); const m = /RPC listening on [^:]+:(\d+)/.exec(l); if (m) port = Number(m[1]); } };
  child.stdout.on('data', on); child.stderr.on('data', on);
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const n = { name, lines, child, exited, datadir, async stop() { if (child.exitCode === null) { child.kill('SIGTERM'); await exited; } } };
  nodes.push(n);
  for (let i = 0; i < 600 && !port && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  if (!port) { await exited; return { ...n, port: null, code: child.exitCode }; }
  const cookie = readFileSync(join(datadir, 'testnet', '.cookie'), 'utf8');
  const auth = 'Basic ' + Buffer.from(cookie).toString('base64');
  const rpc = async (method, ...params) => {
    const body = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).json();
    if (body.error) throw Object.assign(new Error(`${method}: ${body.error.message}`), { code: body.error.code });
    return body.result;
  };
  return { ...n, port, rpc };
}
const journalOf = (datadir) => join(datadir, 'testnet', 'wallet', 'wallet.log');
const journalText = (datadir) => (existsSync(journalOf(datadir)) ? readFileSync(journalOf(datadir), 'utf8') : '');

console.log('blokund · custody tests');
try {
  await test('public network: no passphrase → the node refuses to create a wallet and writes no seed', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cust-'));
    const n = await testnetNode(d);
    check(n.port === null && n.code !== 0, 'node must not start');
    check(n.lines.some((l) => /Refusing to create a wallet with an unencrypted seed/.test(l)), n.lines.slice(-3).join(' | '));
    check(!/"seed"/.test(journalText(d)), 'no plaintext seed on disk');
  });

  await test('public network: a passphrase shorter than 12 characters is refused before anything is written', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cust-'));
    const pf = join(d, 'pass.txt'); writeFileSync(pf, 'short\n');
    const n = await testnetNode(d, [`-walletpassphrasefile=${pf}`]);
    check(n.port === null, 'node must not start');
    check(!/"init"/.test(journalText(d)), `journal must stay empty: ${journalText(d).slice(0, 80)}`);
  });

  await test('public network: -walletpassphrasefile encrypts from the first record; locked start; addresses while locked; signing needs the passphrase', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cust-'));
    const pass = 'correct horse battery staple 2026';
    const pf = join(d, 'pass.txt'); writeFileSync(pf, `${pass}\n`);
    let n = await testnetNode(d, [`-walletpassphrasefile=${pf}`]);
    check(n.port, `node started: ${n.lines.slice(-3).join(' | ')}`);
    const first = JSON.parse(journalText(d).split('\n')[0].split('\t')[1]); // "<checksum>\t<json>"
    check(first.t === 'init' && first.secret?.enc === true && first.secret.box && first.secret.seed === undefined, `first record is encrypted: ${JSON.stringify(first).slice(0, 120)}`);
    check(!/"seed"/.test(journalText(d)), 'no plaintext seed anywhere in the journal');
    check(n.lines.some((l) => /encrypted \(locked\)/.test(l)), 'starts locked');
    const info = await n.rpc('getwalletinfo');
    check(info.unlocked_until === 0, `locked: ${JSON.stringify(info)}`);
    const a1 = await n.rpc('getnewaddress', 'deposit-1');
    check(/^tblk1/.test(a1), `deposit address while locked: ${a1}`);
    const e = await n.rpc('blokun_backupphrase').then(() => null, (x) => x);
    check(e && e.code === -13, `phrase export needs unlock (got ${e?.code})`);
    await n.rpc('walletpassphrase', pass, 30);
    const ph = await n.rpc('blokun_backupphrase');
    check(ph.phrase.split(' ').length === 17, '17-word phrase after unlock');
    await n.rpc('walletlock');
    await n.stop();
    // Second start: the wallet exists, the passphrase file is no longer needed (and is ignored if given).
    n = await testnetNode(d, [], 'testnet-restart');
    check(n.port, 'restart without the passphrase file');
    check((await n.rpc('getwalletinfo')).unlocked_until === 0, 'still locked after restart');
    const a2 = await n.rpc('getnewaddress');
    check(a2 !== a1, 'next deposit address');
    await n.stop();
  });

  await test('public network: -restorephrasefile + -walletpassphrasefile restores into an encrypted wallet', async () => {
    const src = mkdtempSync(join(tmpdir(), 'cust-'));
    const pass = 'another long passphrase 2026';
    const pf = join(src, 'pass.txt'); writeFileSync(pf, pass);
    let n = await testnetNode(src, [`-walletpassphrasefile=${pf}`]);
    const addr = await n.rpc('getnewaddress');
    await n.rpc('walletpassphrase', pass, 30);
    const phrase = (await n.rpc('blokun_backupphrase')).phrase;
    await n.stop();
    const d = mkdtempSync(join(tmpdir(), 'cust-'));
    const phf = join(d, 'phrase.txt'); writeFileSync(phf, phrase);
    const pf2 = join(d, 'pass.txt'); writeFileSync(pf2, pass);
    n = await testnetNode(d, [`-restorephrasefile=${phf}`, `-walletpassphrasefile=${pf2}`], 'testnet-restored');
    check(n.port, `restored node started: ${n.lines.slice(-3).join(' | ')}`);
    check(!/"seed"/.test(journalText(d)), 'restored wallet: no plaintext seed');
    check((await n.rpc('getaddressinfo', addr)).ismine === true, 'same derivation: the first address is ours');
    // Not synced (no relay reachable): restored wallets hand out no address and sign nothing until reconciled.
    const r = await n.rpc('getnewaddress').then(() => null, (e) => e);
    check(r && /restored from its phrase/.test(r.message), `getnewaddress must wait: ${r?.message}`);
    check((await n.rpc('blokun_walletrestore')).pending === true, 'restore pending while not synced');
    await n.stop();
  });

  await test('public network: -insecureplaintextwallet is the explicit override (warned at startup)', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cust-'));
    const n = await testnetNode(d, ['-insecureplaintextwallet']);
    check(n.port, 'starts with the override');
    // The warning is logged right after start-up; wait for it instead of reading the log once (raced in CI).
    await waitFor(() => n.lines.some((l) => /not encrypted/.test(l)), { timeout: 15_000, what: 'unencrypted-wallet warning' });
    await n.stop();
  });

  await test('every RPC method is classified: read, send, or admin by default', async () => {
    const src = readFileSync(new URL('../lib/rpc-methods.mjs', import.meta.url), 'utf8');
    const all = [...src.matchAll(/def\('([a-z_]+)'/g)].map((m) => m[1]);
    const ADMIN = new Set(['stop', 'encryptwallet', 'walletpassphrase', 'walletlock', 'backupwallet', 'blokun_backupphrase', 'importaddress',
      'blokun_importsignerkeys', 'blokun_importprojectkeys', 'blokun_assignfixed', 'keypoolrefill', 'settxfee', 'generatetoaddress', 'blokun_generate', 'setmocktime']);
    const unclassified = all.filter((m) => !READ_METHODS.has(m) && !SEND_METHODS.has(m) && !ADMIN.has(m));
    check(!unclassified.length, `new methods must be classified on purpose (rpc-server.mjs and this test): ${unclassified.join(', ')}`);
    for (const m of ADMIN) check(!READ_METHODS.has(m) && !SEND_METHODS.has(m), `${m} must stay admin-only`);
    for (const m of [...READ_METHODS, ...SEND_METHODS]) check(all.includes(m), `${m} listed but not defined`);
  });

  await test('RPC roles: read cannot pay, export, back up, unlock or stop; send cannot export, back up or stop; bad logins get 401', async () => {
    const relay = await startRelay({ ratePerMinute: 100_000 });
    const reader = makeRpcAuth('reader'), payer = makeRpcAuth('payer');
    const miner = await startNode({ relays: [relay.url], name: 'miner', args: ['-spendminconf=1'] }); nodes.push(miner);
    const ex = await startNode({ relays: [relay.url], name: 'exchange', args: ['-spendminconf=1', `-rpcauth=${reader.line}`, '-rpcrole=reader:read', `-rpcauth=${payer.line}`, '-rpcrole=payer:send'] }); nodes.push(ex);
    const call = async (user, pass, method, params = [], batch = null) => {
      const res = await fetch(`http://127.0.0.1:${ex.port}/`, { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') }, body: JSON.stringify(batch ?? { id: 1, method, params }) });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    const R = (m, p) => call('reader', reader.password, m, p), S = (m, p) => call('payer', payer.password, m, p);
    await miner.rpc('blokun_generate', 15);
    const dep = await R('getnewaddress', ['d1']);
    check(dep.status === 200 && typeof dep.body.result === 'string', `read: getnewaddress ${JSON.stringify(dep)}`);
    await miner.rpc('sendtoaddress', dep.body.result, '5');
    await miner.rpc('blokun_generate', 2);
    await waitFor(async () => (await ex.rpc('getbalance')) === '5.00000000', { what: 'exchange funded' });
    for (const m of ['getblockcount', 'getbalances', 'listsinceblock', 'listunspent', 'getwalletinfo', 'blokun_status']) {
      const r = await R(m); check(r.status === 200 && !r.body.error, `read: ${m} allowed (${r.status} ${JSON.stringify(r.body?.error)})`);
    }
    const to = await miner.rpc('getnewaddress');
    for (const [m, p] of [['sendtoaddress', [to, '1']], ['blokun_send', [{ [to]: '1' }, 'r-1']], ['blokun_backupphrase', []], ['backupwallet', ['/tmp/x']],
      ['walletpassphrase', ['x'.repeat(12), 10]], ['encryptwallet', ['x'.repeat(12)]], ['importaddress', [to]], ['stop', []], ['setlabel', [to, 'x']]]) {
      const r = await R(m, p);
      check(r.status === 403 && /Forbidden/.test(r.body.error.message), `read: ${m} must be refused (${r.status} ${JSON.stringify(r.body?.error)})`);
    }
    const b = await call('reader', reader.password, null, null, [{ id: 1, method: 'getblockcount', params: [] }, { id: 2, method: 'blokun_backupphrase', params: [] }]);
    check(b.status === 200 && !b.body[0].error && /Forbidden/.test(b.body[1].error.message), `batch: per-call roles ${JSON.stringify(b.body)}`);
    const paid = await S('blokun_send', [{ [to]: '1' }, 's-1']);
    check(paid.status === 200 && paid.body.result.txid.length === 64, `send: blokun_send allowed ${JSON.stringify(paid.body)}`);
    for (const m of ['blokun_backupphrase', 'backupwallet', 'walletpassphrase', 'encryptwallet', 'stop', 'importaddress', 'settxfee', 'blokun_generate']) {
      const r = await S(m, m === 'backupwallet' ? ['/tmp/x'] : []);
      check(r.status === 403, `send: ${m} must be refused (${r.status})`);
    }
    check((await call('reader', 'wrong-password', 'getblockcount')).status === 401, 'wrong password → 401');
    check((await call('nobody', reader.password, 'getblockcount')).status === 401, 'unknown user → 401');
    check((await call('payer', reader.password, 'getblockcount')).status === 401, "another user's password → 401");
    check((await ex.rpc('getblockcount')) > 0, 'cookie (admin) still works and the node is alive');
    const ph = await ex.rpc('blokun_backupphrase');
    check(ph.phrase.split(' ').length === 17, 'admin can export');
    await relay.close();
  });
} catch { /* reported above */ }
finally { for (const n of nodes) await n.stop?.().catch(() => {}); }
if (!process.exitCode) console.log(`${passed} custody tests passed`);
