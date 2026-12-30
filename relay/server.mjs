// Relay próprio. Usa a mesma admissão do Worker; a prova de trabalho usa Argon2id nativo.
import http from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer, WebSocket } from 'ws';
import { NETWORKS } from '../src/core/params.js';
import { BlockIndex } from './block-index.js';
import { limitHash } from './pow-budget.js';
import { leitorRaiz } from './raiz.js';
import { criarVerificadorDeParte, limparRegraAntiga } from './pool-verify.js';
import { defaultUpstreams, isPoolUpstream, peerIp, trustedProxyIps } from './server-policy.mjs';

const PORT = Number(process.env.PORT || 7777);
const DB = process.env.DB || '/var/lib/blokun-relay/relay.db';
const NET_TAG = process.env.NET_TAG || 'blokun-1';
const testOnly = NET_TAG !== 'blokun-1' && process.env.POW_VERIFY === '0';
const HOST = process.env.HOST || (testOnly ? '127.0.0.1' : undefined);
const PUBLIC_URL = process.env.PUBLIC_URL || 'wss://relay2.blokun.org';
const upstreams = (process.env.UPSTREAM ?? defaultUpstreams.join(',')).split(',').map(url => url.trim()).filter(Boolean);
const proxies = trustedProxyIps(process.env.TRUSTED_PROXY_IPS);
const poolEnabled = process.env.POOL ?? '1';
// O ensaio de CI usa um único IP para mil clientes e reproduz blocos públicos.
const loadTest = NET_TAG === 'blokun-sim-carga' && HOST === '127.0.0.1' && upstreams.length === 0 && poolEnabled === '0';

if (testOnly && !['127.0.0.1', '::1'].includes(HOST)) throw new Error('Modo de teste permitido somente em loopback');
if (!testOnly && process.env.POW_VERIFY === '0') throw new Error('A rede oficial exige verificação Argon2id');
let argon2;
if (!testOnly) {
  try { argon2 = (await import('argon2')).default; }
  catch (error) { throw new Error('Argon2id indisponível; o relay exige a biblioteca nativa', { cause: error }); }
}

const libUrl = [new URL('./noble-schnorr.js', import.meta.url), new URL('../src/vendor/noble-schnorr.js', import.meta.url)].find((url) => existsSync(url));
globalThis.nobleSchnorr = new Function(readFileSync(libUrl, 'utf8') + '; return nobleSchnorr;')();
const { Relay, INFO, WindowBudget } = await import('./relay.js');

mkdirSync(dirname(DB), { recursive: true });
const db = new DatabaseSync(DB);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
const sql = {
  exec: (query, ...parameters) => {
    const statement = db.prepare(query);
    const rows = /^\s*SELECT/i.test(query) ? statement.all(...parameters) : (statement.run(...parameters), []);
    return { toArray: () => rows };
  },
};
const storage = {
  sql,
  transactionSync(fn) {
    db.exec('BEGIN');
    try { fn(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
};
const salt = Buffer.from('blokun/pow/v1');
const argonHash = (header) => argon2.hash(Buffer.from(header), { raw: true, salt, type: argon2.argon2id, memoryCost: 4096, timeCost: 1, parallelism: 1, hashLength: 32 });
const blockIndex = argon2 && new BlockIndex(sql, limitHash(argonHash, 2), {
  networks: loadTest ? [[NET_TAG, NETWORKS.principal]] : undefined,
});
const alturaRegra2 = testOnly && process.env.ALTURA_REGRA_2 ? Number(process.env.ALTURA_REGRA_2) : undefined;
const sockets = new Set();
const relay = new Relay({ storage, getWebSockets: () => [...sockets] }, {
  POOL: poolEnabled,
  leitorRaiz: leitorRaiz(),
  queriesPerOrigin: loadTest ? 6000 : undefined,
  connectionsPerOrigin: loadTest ? 4096 : undefined,
  verificarParte: criarVerificadorDeParte({
    sql, netTag: NET_TAG,
    hash: argon2 ? limitHash(argonHash, 2) : null, alturaRegra2,
    targetFromIndex: blockIndex && (() => blockIndex.best(NET_TAG)?.bits),
  }),
});
relay.blockIndex = blockIndex;
if (relay.pool) storage.transactionSync(() => { const n = limparRegraAntiga(sql, NET_TAG, alturaRegra2); if (n) console.log(`pool: ${n} partes da regra antiga fora do histórico`); });

const healthBudget = new WindowBudget({ limit: 60 });
const mirrors = new Map();
const getIp = req => peerIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], proxies);
const server = http.createServer((req, res) => {
  if (req.url?.split('?')[0] === '/saude') {
    if (!healthBudget.take(getIp(req))) { res.writeHead(429); return res.end(); }
    const n = blockIndex
      ? sql.exec('SELECT COUNT(*) AS n, MAX(h) AS h FROM relay_block_headers WHERE t = ?', NET_TAG).toArray()[0]
      : sql.exec('SELECT COUNT(*) AS n, MAX(h) AS h FROM events WHERE kind = 4747 AND t = ?', NET_TAG).toArray()[0];
    const count = kind => sql.exec('SELECT COUNT(*) AS n FROM events WHERE kind = ? AND t = ?', kind, NET_TAG).toArray()[0]?.n || 0;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({
      ok: true, rede: NET_TAG, blocos: n.n, altura: n.h, conexoes: sockets.size,
      espelhos: [...mirrors.values()].map((mirror) => mirror.state),
      pool: { ativa: relay.pool, verificaPoW: !!argon2, partes: count(4749), listas: count(4750) },
    }));
  }
  if ((req.headers.accept || '').includes('application/nostr+json')) {
    res.writeHead(200, { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({ ...INFO, description: INFO.description + ' (servidor próprio)' }));
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Blokun relay · ' + PUBLIC_URL + ' · arquivo público da rede Blokun\n');
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 400_000 });
server.on('upgrade', (req, socket, head) => {
  const ip = getIp(req);
  if (!relay.canConnect(ip)) {
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, raw => {
    let attachment = { subs: {}, ip };
    const ws = {
      send: (message) => {
        if (raw.readyState !== WebSocket.OPEN) return;
        if (raw.bufferedAmount > 8 * 1024 * 1024) raw.close(1013, 'cliente atrasado');
        else raw.send(message);
      },
      serializeAttachment: value => { attachment = value; },
      deserializeAttachment: () => attachment,
    };
    sockets.add(ws);
    raw.on('message', (data, isBinary) => { if (!isBinary) relay.webSocketMessage(ws, data.toString()).catch(() => {}); });
    raw.on('close', () => sockets.delete(ws));
    raw.on('error', () => sockets.delete(ws));
  });
});

const historyHeight = kind => {
  if (kind === 4747 && blockIndex) return blockIndex.best(NET_TAG)?.h ?? 0;
  return sql.exec('SELECT MAX(h) AS height FROM events WHERE kind = ? AND t = ?', kind, NET_TAG).toArray()[0].height ?? 0;
};
const eventHeight = event => Number(event.tags?.find(tag => tag?.[0] === 'h')?.[1]) || 0;
const compareEvents = (a, b) => eventHeight(a) - eventHeight(b) || a.created_at - b.created_at || a.id.localeCompare(b.id);
const HISTORY_PAGE = 16;

function mirror(url) {
  const peer = { state: 'conectando', ws: null };
  mirrors.set(url, peer);
  const poolPeer = relay.pool && isPoolUpstream(url);
  const connect = () => {
    const ws = new WebSocket(url, { maxPayload: 400_000 });
    peer.ws = ws;
    const requests = new Map();
    const timers = new Set();
    const later = (fn, delay) => {
      const timer = setTimeout(() => { timers.delete(timer); if (ws.readyState === WebSocket.OPEN) fn(); }, delay);
      timers.add(timer);
    };
    const send = frame => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame)); };
    const history = (kind, start) => {
      const id = 'history:' + kind;
      requests.set(id, { kind, start, bytes: 0, events: new Map() });
      const heights = Array.from({ length: HISTORY_PAGE }, (_, index) => String(start + index));
      send(['REQ', id, { kinds: [kind], '#t': [NET_TAG], '#h': heights, limit: 256 }]);
    };
    const firstHeight = kind => Math.max(kind === 4747 ? 1 : 0, historyHeight(kind) - 32);
    ws.on('open', () => {
      peer.state = 'ligado';
      const live = poolPeer ? [4747, 4748, 4749, 4750, 4752] : [4747, 4748];
      send(['REQ', 'live', { kinds: live, '#t': [NET_TAG], since: Math.floor(Date.now() / 1000) - 600, limit: 500 }]);
      history(4747, firstHeight(4747));
      if (poolPeer) {
        send(['REQ', 'lists', { kinds: [4750], '#t': [NET_TAG], limit: 500 }]);
        history(4749, firstHeight(4749));
      }
    });
    ws.on('message', async (bytes) => {
      let frame;
      try { frame = JSON.parse(bytes.toString()); } catch { return; }
      const [type, id, event] = Array.isArray(frame) ? frame : [];
      const request = requests.get(id);
      if (type === 'EVENT' && event?.id) {
        if (!poolPeer && (event.kind === 4749 || event.kind === 4750 || event.kind === 4752)) return;
        if (!request) {
          if (id === 'live' || (poolPeer && id === 'lists')) await relay.ingest(event).catch(() => false);
          return;
        }
        if (request.kind !== event.kind || request.events.size >= 256 || request.bytes + bytes.length > 8 * 1024 * 1024) return;
        if (!request.events.has(event.id)) {
          request.bytes += bytes.length;
          request.events.set(event.id, event);
        }
        return;
      }
      if ((type !== 'EOSE' && type !== 'CLOSED') || !request) return;
      requests.delete(id);
      send(['CLOSE', id]);
      for (const item of [...request.events.values()].sort(compareEvents)) await relay.ingest(item).catch(() => false);
      const checked = historyHeight(request.kind);
      const end = request.start + HISTORY_PAGE;
      const next = Math.max(request.start, Math.min(end, checked + 1));
      if (next === request.start || !request.events.size || type === 'CLOSED') {
        peer.state = 'ao vivo · histórico em verificação';
        later(() => history(request.kind, firstHeight(request.kind)), 60_000);
      } else {
        later(() => history(request.kind, next), 250);
      }
    });
    ws.on('close', () => {
      peer.state = 'reconectando';
      for (const timer of timers) clearTimeout(timer);
      setTimeout(connect, 30_000);
    });
    ws.on('error', () => {});
  };
  connect();
}

const broadcast = relay.broadcast.bind(relay);
relay.broadcast = (from, event) => {
  broadcast(from, event);
  if (!from || !relay.pool || (event.kind !== 4749 && event.kind !== 4750)) return;
  for (const [url, peer] of mirrors) {
    if (isPoolUpstream(url) && peer.ws?.readyState === WebSocket.OPEN) peer.ws.send(JSON.stringify(['EVENT', event]));
  }
};

async function start() {
  if (blockIndex) {
    // O banco antigo é conferido em lotes. O servidor só anuncia a altura já conferida.
    const backfill = async () => {
      if (await blockIndex.migrate(relay)) setTimeout(() => backfill().catch(console.error), 20).unref();
    };
    await backfill();
  }
  for (const url of upstreams) mirror(url);
  server.listen(PORT, HOST, () => console.log('Blokun relay em ' + (HOST || '') + ':' + server.address().port
    + ' · banco ' + DB + ' · partes da pool: ' + (argon2 ? 'prova de trabalho conferida (Argon2id)' : 'regtest local')));
}
await start();
