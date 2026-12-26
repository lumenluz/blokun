// Test harness: a local relay (the production relay code) + blokund child processes on regtest.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../relay/package.json', import.meta.url));
const { WebSocketServer } = require('ws');
const ROOT = new URL('../../', import.meta.url);

/**
 * Starts the production relay code (relay/relay.js) in-process.
 * @param {{ ratePerMinute?: number }} o  ratePerMinute overrides the production limit (60/min per IP) for speed.
 *   raiz: network ids that already carry the Root Address proposal (tests only)
 */
export async function startRelay({ ratePerMinute = null, raiz = null } = {}) {
  const lib = readFileSync(new URL('src/vendor/noble-schnorr.js', ROOT), 'utf8');
  globalThis.nobleSchnorr ??= new Function(`${lib}; return nobleSchnorr;`)();
  let src = readFileSync(new URL('relay/relay.js', ROOT), 'utf8').replace(/nobleSchnorr\./g, 'globalThis.nobleSchnorr.');
  if (ratePerMinute) src = src.replace(/const RATE = \{[^}]*\};/, `const RATE = { 4747: ${ratePerMinute}, 4748: ${ratePerMinute}, 4749: ${ratePerMinute}, 4750: ${ratePerMinute} };`);
  const file = join(mkdtempSync(join(tmpdir(), 'blokun-relay-')), 'relay.mjs');
  writeFileSync(file, src);
  const { Relay } = await import(file);
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const sockets = new Set();
  const relay = new Relay({ storage: { sql }, acceptWebSocket() {}, getWebSockets: () => [...sockets] }, raiz ? { leitorRaiz: (await import('../../relay/raiz.js')).leitorRaiz(raiz.map((id) => ({ id, raiz: {} }))) } : {});
  const wss = new WebSocketServer({ port: 0, maxPayload: 400_000 });
  let ipSeq = 0;
  wss.on('connection', (raw) => {
    let att = { subs: {}, ip: `10.0.0.${++ipSeq}` }; // each connection is its own client (like distinct IPs)
    const ws = { send: (m) => { if (raw.readyState === 1) raw.send(m); }, serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att };
    sockets.add(ws);
    raw.on('message', (d) => relay.webSocketMessage(ws, d.toString()).catch(() => {}));
    raw.on('close', () => sockets.delete(ws));
    raw.on('error', () => sockets.delete(ws));
  });
  await new Promise((r) => wss.on('listening', r));
  return {
    url: `ws://127.0.0.1:${wss.address().port}`,
    counts: () => db.prepare('SELECT kind, COUNT(*) n FROM events GROUP BY kind').all(),
    close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }),
  };
}

export const GENESIS = Math.floor(Date.now() / 1000) - 86400;

/** Starts blokund as a child process. Returns an RPC client and process controls. */
export async function startNode({ datadir = mkdtempSync(join(tmpdir(), 'blokund-')), relays = [], args = [], genesis = GENESIS, name = 'node', env: extraEnv = {} } = {}) {
  const argv = [new URL('../blokund.mjs', import.meta.url).pathname, '-regtest', `-datadir=${datadir}`, '-rpcport=0', `-regtestgenesis=${genesis}`,
    '-regtestmaturity=10', '-publishgap=20', '-keypool=40', '-verifythreads=1', ...relays.map((r) => `-relay=${r}`), ...args];
  const env = { ...process.env, ...extraEnv };
  for (const k of Object.keys(env)) if (k.startsWith('BLOKUN_TEST_')) delete env[k];
  const child = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'], env });
  const lines = [];
  let port = null;
  const onLine = (buf) => {
    for (const l of buf.toString().split('\n')) {
      if (!l) continue;
      lines.push(l);
      const m = /RPC listening on [^:]+:(\d+)/.exec(l);
      if (m) port = Number(m[1]);
      if (process.env.VERBOSE) console.log(`[${name}] ${l}`);
    }
  };
  child.stdout.on('data', onLine); child.stderr.on('data', onLine);
  const exited = new Promise((r) => child.on('exit', (code, sig) => r({ code, sig })));
  for (let i = 0; i < 600 && !port; i++) {
    await new Promise((r) => setTimeout(r, 50));
    if (child.exitCode !== null) throw new Error(`${name} exited:\n${lines.join('\n')}`);
  }
  if (!port) throw new Error(`${name} did not start:\n${lines.join('\n')}`);
  const cookie = readFileSync(join(datadir, 'regtest', '.cookie'), 'utf8');
  const auth = 'Basic ' + Buffer.from(cookie).toString('base64');
  let seq = 0;
  async function raw(method, params = [], { version = '1.0' } = {}) {
    const res = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: version, id: ++seq, method, params }) });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text, (k, v, ctx) => (typeof v === 'number' && /[.eE]/.test(ctx.source) ? ctx.source : v)) };
  }
  async function rpc(method, ...params) {
    const { body } = await raw(method, params);
    if (body.error) throw Object.assign(new Error(`${method}: ${body.error.message}`), { code: body.error.code });
    return body.result;
  }
  return {
    name, datadir, port, auth, rpc, raw, lines, child,
    async stop() { if (child.exitCode === null) { child.kill('SIGTERM'); await exited; } },
    async kill() { if (child.exitCode === null) { child.kill('SIGKILL'); await exited; } },
    exited,
  };
}

export async function waitFor(fn, { timeout = 60_000, every = 100, what = 'condition' } = {}) {
  const t0 = Date.now();
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what} (last: ${last?.message ?? JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, every));
  }
}

export function check(cond, msg) { if (!cond) throw new Error(`check failed: ${msg}`); }
