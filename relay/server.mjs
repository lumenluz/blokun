// Blokun · relay em servidor próprio (Node 22+). Mesmo código do relay da Cloudflare (relay.js),
// com SQLite em disco e WebSocket pelo pacote "ws". Também espelha os outros relays da rede, para
// guardar o arquivo completo mesmo que um deles fique fora do ar.
//
// Uso: node server.mjs   (variáveis opcionais: PORT=7777, DB=/var/lib/blokun-relay/relay.db,
//                         UPSTREAM=wss://relay.blokun.org,wss://relay.primal.net, NET_TAG=blokun-blokun-1)
import http from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 7777);
const DB = process.env.DB || '/var/lib/blokun-relay/relay.db';
const NET_TAG = process.env.NET_TAG || 'blokun-1';
const UPSTREAM = (process.env.UPSTREAM || 'wss://relay.blokun.org,wss://relay.primal.net,wss://nos.lol').split(',').filter(Boolean);
const PUBLIC_URL = process.env.PUBLIC_URL || 'wss://relay2.blokun.org';

// biblioteca Schnorr (a mesma que o app usa) como global, como no Worker
const libUrl = [new URL('./noble-schnorr.js', import.meta.url), new URL('../src/vendor/noble-schnorr.js', import.meta.url)].find((u) => existsSync(u));
const lib = readFileSync(libUrl, 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const { Relay, INFO } = await import('./relay.js');

mkdirSync(dirname(DB), { recursive: true });
const db = new DatabaseSync(DB);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
const sql = {
  exec: (q, ...a) => {
    const st = db.prepare(q);
    const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []);
    return { toArray: () => rows };
  },
};
const sockets = new Set();
const relay = new Relay({ storage: { sql }, acceptWebSocket: () => {}, getWebSockets: () => [...sockets] }, { POOL: process.env.POOL ?? '1' }); // relay próprio: aceita as partes da pool

const server = http.createServer((req, res) => {
  if ((req.headers.accept || '').includes('application/nostr+json')) {
    res.writeHead(200, { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({ ...INFO, description: INFO.description + ' (servidor próprio)' }));
  }
  if (req.url === '/saude') {
    const n = sql.exec('SELECT COUNT(*) AS n, MAX(h) AS h FROM events WHERE kind = 4747').toArray()[0];
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, blocos: n.n, altura: n.h, conexoes: sockets.size, espelhos: [...mirrors.values()].map((m) => m.state) }));
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(`Blokun relay · ${PUBLIC_URL} · arquivo público da rede Blokun\n`);
});

const wss = new WebSocketServer({ server, maxPayload: 400_000 });
wss.on('connection', (raw, req) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim();
  let att = { subs: {}, ip };
  const ws = {
    send: (m) => { if (raw.readyState === WebSocket.OPEN) raw.send(m); },
    serializeAttachment: (a) => { att = a; },
    deserializeAttachment: () => att,
  };
  sockets.add(ws);
  raw.on('message', (data, isBinary) => { if (!isBinary) relay.webSocketMessage(ws, data.toString()).catch(() => {}); });
  raw.on('close', () => sockets.delete(ws));
  raw.on('error', () => sockets.delete(ws));
});

// ---------- espelho: puxa o histórico e acompanha ao vivo os outros relays ----------
const mirrors = new Map();
function mirror(url) {
  const m = { state: 'conectando', until: null };
  mirrors.set(url, m);
  const connect = () => {
    let ws;
    try { ws = new WebSocket(url); } catch { return setTimeout(connect, 30_000); }
    const page = () => ws.send(JSON.stringify(['REQ', 'hist', { kinds: [4747, 4748], '#t': [NET_TAG], limit: 500, ...(m.until ? { until: m.until } : {}) }]));
    let got = 0, oldest = Infinity;
    ws.on('open', () => {
      m.state = 'ligado';
      ws.send(JSON.stringify(['REQ', 'live', { kinds: [4747, 4748], '#t': [NET_TAG], since: Math.floor(Date.now() / 1000) - 600 }]));
      page();
    });
    ws.on('message', async (data) => {
      let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg[0] === 'EVENT' && msg[2]) {
        await relay.ingest(msg[2]).catch(() => false);
        if (msg[1] === 'hist') { got++; oldest = Math.min(oldest, msg[2].created_at); }
      }
      if (msg[0] === 'EOSE' && msg[1] === 'hist') {
        // pagina para trás até o começo; depois só o ao vivo
        if (got > 0 && oldest !== Infinity && oldest !== m.until) { m.until = oldest; got = 0; oldest = Infinity; ws.send(JSON.stringify(['CLOSE', 'hist'])); page(); }
        else m.state = 'em dia';
      }
    });
    ws.on('close', () => { m.state = 'reconectando'; m.until = null; setTimeout(connect, 30_000); });
    ws.on('error', () => {});
  };
  connect();
}
for (const u of UPSTREAM) mirror(u.trim());

server.listen(PORT, () => console.log(`Blokun relay em :${PORT} · banco ${DB} · espelhando ${UPSTREAM.join(', ')}`));
