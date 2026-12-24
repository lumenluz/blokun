// blokund · JSON-RPC over HTTP, compatible with Bitcoin Core's server behaviour.
//
//  • POST /  with JSON-RPC 1.0 (bitcoind legacy) or 2.0 bodies, single or batch (≤ 1,000 calls).
//  • HTTP Basic auth: rpcuser/rpcpassword, or the cookie file <datadir>/.cookie written at startup (both
//    have the admin role), plus -rpcauth logins (bitcoind format) with a role: read, send or admin.
//    A method outside the credential's role is refused with HTTP 403; unknown methods need admin.
//  • Listens on 127.0.0.1 unless rpcbind/rpcallowip say otherwise; remote peers are checked against
//    rpcallowip before authentication. Failed logins are delayed 250 ms (brute-force friction).
//  • Numbers in requests are read from the original JSON text (no float rounding of amounts).
//  • GET /health answers without authentication with only {"status": "ok" | "syncing"}.

import http from 'node:http';
import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { RawNumber } from './amount.mjs';
import { RpcError, RPC } from './errors.mjs';
import { writeFileAtomic } from './storage.mjs';
import { unlinkSync } from 'node:fs';

const MAX_BATCH = 1000;

// IPv6 text → 128-bit BigInt (null when invalid). Accepts "::" compression and a trailing dotted IPv4.
function v6ToBig(text) {
  let ip = String(text).toLowerCase();
  const zone = ip.indexOf('%'); if (zone >= 0) ip = ip.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(ip) || (ip.match(/::/g) || []).length > 1) return null;
  const lastColon = ip.lastIndexOf(':');
  if (ip.slice(lastColon + 1).includes('.')) {
    const v4 = v4ToInt(ip.slice(lastColon + 1));
    if (v4 === null) return null;
    ip = ip.slice(0, lastColon + 1) + (v4 >>> 16).toString(16) + ':' + (v4 & 0xffff).toString(16);
  }
  const [head, rest] = ip.includes('::') ? ip.split('::') : [ip, null];
  const a = head ? head.split(':') : [];
  const b = rest === null ? [] : (rest ? rest.split(':') : []);
  if (rest !== null && a.length + b.length > 7) return null;
  const groups = rest === null ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
}

function v4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  return parts.reduce((acc, p) => ((acc << 8) | Number(p)) >>> 0, 0);
}

const V6_MASK_ALL = (1n << 128n) - 1n;

export function parseCidr(spec) {
  const [ip, bits, extra] = String(spec).split('/');
  if (extra !== undefined || (bits !== undefined && !/^\d{1,3}$/.test(bits))) throw new Error(`bad rpcallowip ${spec}`);
  if (ip.includes(':')) {
    const n = v6ToBig(ip);
    const b = bits === undefined ? 128 : Number(bits);
    if (n === null || b > 128) throw new Error(`bad rpcallowip ${spec}`);
    const mask = b === 0 ? 0n : (V6_MASK_ALL << BigInt(128 - b)) & V6_MASK_ALL;
    return { v6: true, n: n & mask, mask };
  }
  const n = v4ToInt(ip);
  const b = bits === undefined ? 32 : Number(bits);
  if (n === null || b > 32) throw new Error(`bad rpcallowip ${spec}`);
  const mask = b === 0 ? 0 : (0xffffffff << (32 - b)) >>> 0;
  return { v6: false, n: (n & mask) >>> 0, mask };
}

/** True when `remote` (socket address) falls inside one of the rules. IPv4-mapped IPv6 is matched as IPv4. */
export function allowed(rules, remote) {
  const ip = String(remote || '');
  if (ip.includes(':')) {
    const n = v6ToBig(ip);
    if (n === null) return false;
    if ((n >> 32n) === 0xffffn) return allowed(rules, [24n, 16n, 8n, 0n].map((s) => Number((n >> s) & 0xffn)).join('.'));
    if (n === 1n && rules.some((r) => !r.v6 && r.n === 0x7f000001)) return true; // ::1 with only 127.0.0.1 allowed
    return rules.some((r) => r.v6 && (n & r.mask) === r.n);
  }
  const n = v4ToInt(ip);
  if (n === null) return false;
  return rules.some((r) => !r.v6 && ((n & r.mask) >>> 0) === r.n);
}

const digest = (s) => createHash('sha256').update(s).digest();

// ---------------------------------------------------------------- roles
// read: chain, mempool and wallet queries a deposit service needs, plus fresh deposit addresses.
// send: read + building, signing and broadcasting payments. admin: everything (also every method that is
// not listed here, so a new method is never exposed to a weaker credential by accident).
export const READ_METHODS = new Set([
  'help', 'uptime', 'ping', 'getblockchaininfo', 'getblockcount', 'getbestblockhash', 'getblockhash', 'getblockheader',
  'getblock', 'getchaintips', 'getdifficulty', 'getmempoolinfo', 'getrawmempool', 'getmempoolentry', 'gettxout',
  'getrawtransaction', 'decoderawtransaction', 'testmempoolaccept', 'validateaddress', 'getconnectioncount', 'getpeerinfo',
  'getnetworkinfo', 'blokun_status', 'getwalletinfo', 'getnewaddress', 'blokun_getdepositaddress', 'getaddressinfo', 'getbalance',
  'getunconfirmedbalance', 'getbalances', 'listunspent', 'listtransactions', 'listsinceblock', 'gettransaction',
  'getreceivedbyaddress', 'estimatesmartfee', 'blokun_blockreward', 'blokun_networkhealth', 'blokun_walletrestore', 'blokun_signerreservations',
]);
export const SEND_METHODS = new Set([
  'sendtoaddress', 'sendmany', 'blokun_send', 'blokun_consolidate', 'blokun_recover', 'blokun_createunsigned', 'blokun_getunsigned', 'blokun_submitsigned',
  'sendrawtransaction', 'getrawchangeaddress', 'setlabel',
]);
export function roleAllows(role, method) {
  if (role === 'admin') return true;
  if (READ_METHODS.has(method)) return true;
  return role === 'send' && SEND_METHODS.has(method);
}
const needed = (method) => (READ_METHODS.has(method) ? 'read' : SEND_METHODS.has(method) ? 'send' : 'admin');

/** bitcoind's rpcauth: HMAC-SHA256 keyed by the salt (as text) over the password. */
export function rpcAuthHmac(salt, password) { return createHmac('sha256', salt).update(password).digest('hex'); }
export function makeRpcAuth(user) {
  if (!/^[^:$\s]+$/.test(user)) throw new Error('user must not contain ":", "$" or spaces');
  const salt = randomBytes(16).toString('hex');
  const password = randomBytes(32).toString('base64url');
  return { line: `${user}:${salt}$${rpcAuthHmac(salt, password)}`, password };
}

export class RpcServer {
  /**
   * @param {object} o
   * @param {Record<string, {fn: Function, params: string[]}>} o.methods
   */
  constructor({ methods, bind, port, user, password, cookieFile, allowIps, maxBody, workQueue, batchBudgetMs = 30_000, log, health, auth = [] }) {
    this.batchBudgetMs = batchBudgetMs;
    this.auth = auth;
    this.methods = methods;
    this.bind = bind;
    this.port = port;
    this.log = log;
    this.health = health;
    this.maxBody = maxBody;
    this.workQueue = workQueue;
    this.active = 0;
    // Like bitcoind, localhost is always allowed; rpcallowip adds remote clients.
    this.rules = [...new Set(['127.0.0.1/32', '::1', ...allowIps])].map(parseCidr);
    if (user && password) {
      this.credentials = digest(`${user}:${password}`);
    } else {
      const pass = randomBytes(32).toString('hex');
      writeFileAtomic(cookieFile, `__cookie__:${pass}`, 0o600);
      this.cookieFile = cookieFile;
      this.credentials = digest(`__cookie__:${pass}`);
    }
  }

  /** Returns the role of the request's credential ('read' | 'send' | 'admin') or null. */
  #authorized(req) {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Basic ')) return null;
    let decoded;
    try { decoded = Buffer.from(h.slice(6), 'base64').toString('utf8'); } catch { return null; }
    if (timingSafeEqual(digest(decoded), this.credentials)) return 'admin';
    const i = decoded.indexOf(':');
    if (i < 0) return null;
    const user = decoded.slice(0, i), pass = decoded.slice(i + 1);
    for (const a of this.auth) {
      if (a.user !== user) continue;
      const got = Buffer.from(rpcAuthHmac(a.salt, pass), 'hex'), want = Buffer.from(a.hmac, 'hex');
      if (got.length === want.length && timingSafeEqual(got, want)) return a.role;
    }
    return null;
  }

  listen() {
    this.server = http.createServer((req, res) => this.#handle(req, res));
    this.server.requestTimeout = 120_000;
    this.server.headersTimeout = 30_000;
    this.server.keepAliveTimeout = 30_000;
    this.server.maxHeadersCount = 64;
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.bind, () => { this.port = this.server.address().port; resolve(this.port); });
    });
  }

  async close() {
    if (this.cookieFile) { try { unlinkSync(this.cookieFile); } catch { /* already gone */ } }
    await new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server?.closeAllConnections?.();
  }

  #reply(res, status, body) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }

  async #handle(req, res) {
    if (!allowed(this.rules, req.socket.remoteAddress)) { res.writeHead(403); res.end(); req.socket.destroy(); return; }
    if (req.method === 'GET' && req.url === '/health') return this.#reply(res, 200, { status: this.health() ? 'ok' : 'syncing' });
    const role = this.#authorized(req);
    if (!role) {
      await new Promise((r) => setTimeout(r, 250));
      res.writeHead(401, { 'www-authenticate': 'Basic realm="jsonrpc"' });
      return res.end();
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    if (this.active >= this.workQueue) { res.writeHead(503); return res.end('Work queue depth exceeded'); }
    this.active++;
    try {
      const body = await this.#readBody(req);
      if (body === null) { res.writeHead(413); return res.end(); }
      let parsed;
      try {
        parsed = JSON.parse(body, (k, v, ctx) => (typeof v === 'number' ? new RawNumber(ctx.source) : v));
      } catch {
        return this.#reply(res, 500, { result: null, error: { code: RPC.PARSE_ERROR, message: 'Parse error' }, id: null });
      }
      if (Array.isArray(parsed)) {
        if (!parsed.length || parsed.length > MAX_BATCH) return this.#reply(res, 200, { result: null, error: { code: RPC.INVALID_REQUEST, message: `Batch must have 1 to ${MAX_BATCH} calls` }, id: null });
        // One HTTP request holds one work-queue slot, so a batch gets a time budget: calls that would start after
        // -rpcbatchbudget ms are refused (each with its own error, ids kept) instead of holding the node for minutes.
        const out = [];
        const deadline = Date.now() + this.batchBudgetMs;
        for (const call of parsed) {
          if (Date.now() > deadline) { out.push(this.#budgetError(call)); continue; }
          out.push((await this.#call(call, role)).body);
        }
        return this.#reply(res, 200, out);
      }
      const { status, body: reply } = await this.#call(parsed, role);
      return this.#reply(res, status, reply);
    } catch (e) {
      this.log('error', `RPC internal error: ${e.stack || e.message}`);
      return this.#reply(res, 500, { result: null, error: { code: RPC.INTERNAL_ERROR, message: 'Internal error' }, id: null });
    } finally { this.active--; }
  }

  #budgetError(call) {
    const id = call?.id instanceof RawNumber ? JSON.rawJSON(call.id.source) : (call?.id ?? null);
    const error = { code: RPC.MISC_ERROR ?? -1, message: `Batch time budget exceeded (${this.batchBudgetMs} ms): call not run, send it again` };
    return call?.jsonrpc === '2.0' ? { jsonrpc: '2.0', error, id } : { result: null, error, id };
  }

  #readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > this.maxBody) { resolve(null); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async #call(req, role = 'admin') {
    const v2 = req && req.jsonrpc === '2.0';
    const id = req?.id instanceof RawNumber ? JSON.rawJSON(req.id.source) : (req?.id ?? null);
    const wrap = (status, result, error) => {
      if (v2) return { status: 200, body: error ? { jsonrpc: '2.0', error, id } : { jsonrpc: '2.0', result, id } };
      return { status, body: { result: error ? null : result, error: error ?? null, id } };
    };
    if (!req || typeof req !== 'object' || typeof req.method !== 'string') return wrap(400, null, { code: RPC.INVALID_REQUEST, message: 'Invalid Request object' });
    const m = Object.hasOwn(this.methods, req.method) ? this.methods[req.method] : null;
    if (!m) return wrap(404, null, { code: RPC.METHOD_NOT_FOUND, message: 'Method not found' });
    if (!roleAllows(role, req.method)) {
      this.log('warn', `rpc ${req.method} refused for a ${role} credential`);
      return wrap(403, null, { code: RPC.MISC_ERROR, message: `Forbidden: ${req.method} needs the ${needed(req.method)} role (this credential has ${role})` });
    }
    let args = req.params ?? [];
    if (!Array.isArray(args)) {
      if (typeof args !== 'object') return wrap(500, null, { code: RPC.INVALID_PARAMS, message: 'Params must be an array or object' });
      const named = args;
      const unknown = Object.keys(named).filter((k) => !m.params.includes(k));
      if (unknown.length) return wrap(500, null, { code: RPC.INVALID_PARAMETER, message: `Unknown named parameter ${unknown[0]}` });
      args = m.params.map((p) => named[p]);
    }
    if (args.length > m.params.length) return wrap(500, null, { code: RPC.MISC_ERROR, message: `${req.method} takes at most ${m.params.length} arguments` });
    const t0 = performance.now();
    try {
      const result = await m.fn(...args);
      this.log('debug', `rpc ${req.method} ${(performance.now() - t0).toFixed(1)} ms`);
      return wrap(200, result === undefined ? null : result, null);
    } catch (e) {
      if (e instanceof RpcError || Number.isInteger(e.code)) {
        return wrap(e.code === RPC.METHOD_NOT_FOUND ? 404 : 500, null, { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) });
      }
      this.log('error', `rpc ${req.method}: ${e.stack || e.message}`);
      return wrap(500, null, { code: RPC.MISC_ERROR, message: e.message });
    }
  }
}
