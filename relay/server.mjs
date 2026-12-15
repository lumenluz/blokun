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

const HOST = process.env.HOST || undefined;
const PORT = Number(process.env.PORT || 7777);
const DB = process.env.DB || '/var/lib/blokun-relay/relay.db';
const NET_TAG = process.env.NET_TAG || 'blokun-1';
const UPSTREAM = (process.env.UPSTREAM ?? 'wss://relay.blokun.org,wss://relay.primal.net,wss://nos.lol').split(',').filter(Boolean);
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
// ---------- conferência da prova de trabalho das partes da pool (auditoria C3) ----------
// Argon2id nativo (o mesmo do minerador). Sem ele, o relay avisa e guarda sem conferir.
let argon2 = null;
if (process.env.POW_VERIFY !== '0') { try { argon2 = (await import('argon2')).default; } catch { /* sem a biblioteca */ } }
const SALT = Buffer.from('blokun/pow/v1');
const u32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
const alvoDe = (bits) => { const e = bits >>> 24, m = BigInt(bits & 0x7fffff); return e <= 3 ? m >> BigInt(8 * (3 - e)) : m << BigInt(8 * (e - 3)); };
const trabalhoRecente = [];
function extrairMetaParte(b) {
  if (b.length < 90 || b[0] !== 1) return null;
  let o = 82; const lc = (b[o] << 8) | b[o + 1]; o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr;
  if (o + 2 > b.length) return null;
  const lm = (b[o] << 8) | b[o + 1]; o += 2;
  if (lm < 74 || o + lm > b.length) return null;
  const meta = b.subarray(o, o + lm);
  return meta[0] === 2 ? meta : null;
}
function alvoRedeBanco() {
  try {
    const row = sql.exec('SELECT json FROM events WHERE kind = 4747 AND t = ? ORDER BY h DESC, created_at DESC LIMIT 1', NET_TAG).toArray()[0];
    if (!row) return null;
    const ev = JSON.parse(row.json);
    const bytes = Buffer.from(ev.content, 'base64');
    if (bytes.length < 81) return null;
    const alvo = alvoDe(u32(bytes, 69));
    return alvo > 0n ? alvo : null;
  } catch { return null; }
}
const ZERO_HEX = '0'.repeat(64);
async function verificarParte(b) {
  try {
    const meta = extrairMetaParte(b);
    if (!meta) return 'meta da parte';
    const altura = u32(meta, 33);
    const antHex = Buffer.from(meta.subarray(1, 33)).toString('hex');
    if (altura === 0) {
      if (antHex !== ZERO_HEX) return 'parte inicial com anterior preenchido';
    } else if (!sql.exec('SELECT 1 FROM events WHERE kind = 4749 AND x = ? LIMIT 1', antHex).toArray().length) {
      return 'parte anterior desconhecida no relay';
    }
    const cab = b.subarray(1, 82);
    const alvo = alvoDe(u32(meta, 69));
    let alvoRede = alvoDe(u32(cab, 69));
    const alvoReal = alvoRedeBanco();
    if (alvoReal && alvoRede > alvoReal * 4n) alvoRede = alvoReal * 4n;
    if (alvo <= 0n || alvo > alvoRede * 1_000_000n) return 'alvo da parte fácil demais';
    const trabalho = (1n << 256n) / (alvo + 1n);
    // parte muito mais fácil que as recentes: lixo barato para empurrar o histórico (as verdadeiras seguem o ajuste)
    if (trabalhoRecente.length >= 20) {
      const ord = [...trabalhoRecente].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      if (trabalho * 50n < ord[ord.length >> 1]) return 'parte fácil demais para a pool';
    }
    if (argon2) {
      const h = await argon2.hash(Buffer.from(cab), { raw: true, salt: SALT, type: argon2.argon2id, memoryCost: 4096, timeCost: 1, parallelism: 1, hashLength: 32 });
      if (BigInt('0x' + h.toString('hex')) > alvo) return 'prova de trabalho insuficiente';
    }
    trabalhoRecente.push(trabalho); if (trabalhoRecente.length > 200) trabalhoRecente.shift();
    return null;
  } catch { return 'parte'; }
}

const sockets = new Set();
const relay = new Relay({ storage: { sql }, acceptWebSocket: () => {}, getWebSockets: () => [...sockets] }, { POOL: process.env.POOL ?? '1', verificarParte }); // relay próprio: aceita as partes da pool, conferindo a prova de trabalho
// Pré-carrega o trabalho recente do banco ao reiniciar, para o filtro anti-spam já começar ativo.
try {
  const antigas = sql.exec('SELECT json FROM events WHERE kind = 4749 AND t = ? ORDER BY created_at DESC LIMIT 200', NET_TAG).toArray().reverse();
  for (const row of antigas) {
    const ev = JSON.parse(row.json);
    const meta = extrairMetaParte(Buffer.from(ev.content, 'base64'));
    if (!meta) continue;
    const alvo = alvoDe(u32(meta, 69));
    if (alvo > 0n) trabalhoRecente.push((1n << 256n) / (alvo + 1n));
  }
} catch { /* banco vazio na primeira inicialização */ }

const server = http.createServer((req, res) => {
  if ((req.headers.accept || '').includes('application/nostr+json')) {
    res.writeHead(200, { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify({ ...INFO, description: INFO.description + ' (servidor próprio)' }));
  }
  if (req.url?.split('?')[0] === '/saude') {
    const n = sql.exec('SELECT COUNT(*) AS n, MAX(h) AS h FROM events WHERE kind = 4747 AND t = ?', NET_TAG).toArray()[0];
    const partes = sql.exec('SELECT COUNT(*) AS n FROM events WHERE kind = 4749 AND t = ?', NET_TAG).toArray()[0]?.n || 0;
    const listas = sql.exec('SELECT COUNT(*) AS n FROM events WHERE kind = 4750 AND t = ?', NET_TAG).toArray()[0]?.n || 0;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({
      ok: true,
      rede: NET_TAG,
      blocos: n.n,
      altura: n.h,
      conexoes: sockets.size,
      espelhos: [...mirrors.values()].map((m) => m.state),
      pool: { ativa: relay.pool, verificaPoW: !!argon2, partes, listas },
    }));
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

server.listen(PORT, HOST, () => console.log(`Blokun relay em ${HOST || ''}:${server.address().port} · banco ${DB} · espelhando ${UPSTREAM.join(', ')} · partes da pool: ${argon2 ? 'prova de trabalho conferida (Argon2id)' : 'SEM conferir a prova de trabalho (falta a biblioteca argon2)'}`));
