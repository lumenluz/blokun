// Blokun · relay — arquivo público 24 h da rede Blokun, em Cloudflare Workers + Durable Objects (SQLite).
// Fala Nostr (NIP-01) só para os eventos da rede: kind 4747 (bloco) e 4748 (pagamento) com tag t=blokun-*.
// Não decide nada: os aparelhos conferem cada bloco e cada assinatura. O relay só guarda e repassa.
// Antispam barato: tamanho máximo, id conferido, assinatura Schnorr (BIP-340) e limite por IP.
// A prova de trabalho (Argon2id) quem confere é cada aparelho.
// (o arquivo final é gerado por relay/build.mjs: biblioteca noble-schnorr + este código)

const KINDS = new Set([4747, 4748]);
const KIND_POOL = 4749;                // partes da pool: só com POOL=1 (servidor próprio e Cloudflare no plano pago)
const KIND_LISTA = 4750;               // lista de endereços de um minerador da pool (idem)
const POOL_KINDS = new Set([KIND_POOL, KIND_LISTA]);
const MAX_CONTENT = { 4747: 360_000, 4748: 90_000, 4749: 40_000, 4750: 12_000 };
const MAX_POOL_KEEP = 20_000;
const MAX_TX_KEEP = 5000;
const SIG = 1120, OUT = 8 + 1 + 32;
const RATE = { 4747: 60, 4748: 60, 4749: 40, 4750: 10 };   // eventos por minuto por IP
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const tag = (ev, k) => ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1];

async function sha256(u8) { return new Uint8Array(await crypto.subtle.digest('SHA-256', u8)); }

async function check(ev, pool = false) {
  if (!ev || typeof ev !== 'object') return 'invalid: evento';
  if (!KINDS.has(ev.kind) && !(pool && POOL_KINDS.has(ev.kind))) return 'blocked: só blocos e pagamentos Blokun';
  if (!/^[a-f0-9]{64}$/.test(ev.id) || !/^[a-f0-9]{64}$/.test(ev.pubkey) || !/^[a-f0-9]{128}$/.test(ev.sig)) return 'invalid: campos';
  if (!Number.isSafeInteger(ev.created_at) || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return 'invalid: campos';
  if (ev.created_at > Date.now() / 1000 + 600) return 'invalid: data no futuro';
  const t = tag(ev, 't'), x = tag(ev, 'x');
  if (typeof t !== 'string' || !/^blokun-[a-z0-9-]{1,32}$/.test(t)) return 'blocked: rede desconhecida';
  if (typeof x !== 'string' || !/^[a-f0-9]{64}$/.test(x)) return 'invalid: sem hash';
  if (ev.content.length > MAX_CONTENT[ev.kind]) return 'invalid: grande demais';
  const serial = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
  const id = await sha256(new TextEncoder().encode(serial));
  if (hex(id) !== ev.id) return 'invalid: id não confere';
  try { if (!nobleSchnorr.schnorr.verify(fromHex(ev.sig), id, fromHex(ev.pubkey))) return 'invalid: assinatura'; }
  catch { return 'invalid: assinatura'; }
  let bytes;
  try { bytes = b64(ev.content); } catch { return 'invalid: conteúdo'; }
  if (ev.kind === KIND_LISTA) {
    // lista: versão 1 | n | n × 33 bytes; x = SHA-256 da lista (a "raiz" que as partes citam)
    if (bytes.length < 35 || bytes[0] !== 1 || !bytes[1] || bytes.length !== 2 + 33 * bytes[1]) return 'invalid: lista';
    if (hex(await sha256(bytes)) !== x) return 'invalid: raiz da lista';
  } else if (ev.kind === KIND_POOL) {
    // parte da pool: versão 1 + cabeçalho; x = SHA-256 do cabeçalho. A validade completa quem confere é cada minerador.
    if (bytes.length < 82 || bytes[0] !== 1) return 'invalid: parte';
    if (hex(await sha256(bytes.subarray(1, 82))) !== x) return 'invalid: hash da parte';
    const h = tag(ev, 'h');
    if (h === undefined || !/^\d{1,9}$/.test(h)) return 'invalid: altura';
  } else if (ev.kind === 4747) {
    if (bytes.length < 81) return 'invalid: bloco curto';
    const hh = await sha256(bytes.subarray(0, 81));
    if (hex(hh) !== x) return 'invalid: hash do bloco';
    // A prova de trabalho (Argon2id, 4 MiB) é conferida por cada aparelho; o relay só confere a identidade do bloco.
    const h = tag(ev, 'h');
    if (h !== undefined && !/^\d{1,9}$/.test(h)) return 'invalid: altura';
  } else {
    // pagamento: formato exato e id (txid = SHA-256 da transação sem as assinaturas)
    if (bytes.length < 3 || bytes[0] !== 1 || bytes[1] === 0) return 'invalid: pagamento';
    const nIn = bytes[1], parts = [bytes.subarray(0, 2)];
    let at = 2;
    for (let i = 0; i < nIn; i++) {
      if (at + 34 > bytes.length) return 'invalid: pagamento';
      const nSigs = bytes[at + 33];
      if (nSigs < 1 || nSigs > 2) return 'invalid: assinaturas';
      parts.push(bytes.subarray(at, at + 34));
      at += 34 + nSigs * SIG;
    }
    if (at >= bytes.length) return 'invalid: pagamento';
    const nOut = bytes[at];
    if (!nOut || bytes.length !== at + 1 + nOut * OUT) return 'invalid: tamanho do pagamento';
    for (let i = 0; i < nOut; i++) { const type = bytes[at + 1 + i * OUT + 8]; if (type !== 1 && type !== 2) return 'invalid: tipo de endereço'; }
    parts.push(bytes.subarray(at));
    const unsigned = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of parts) { unsigned.set(p, o); o += p.length; }
    if (hex(await sha256(unsigned)) !== x) return 'invalid: id do pagamento';
  }
  return null;
}

export class Relay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.pool = env?.POOL === '1' || env?.POOL === true;
    // relay próprio: confere a prova de trabalho (Argon2id) das partes antes de guardar (auditoria C3)
    this.verificarParte = typeof env?.verificarParte === 'function' ? env.verificarParte : null;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, kind INTEGER, created_at INTEGER, t TEXT, x TEXT, h INTEGER, json TEXT)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kt ON events(kind, t, created_at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_x ON events(x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_h ON events(h)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kx ON events(kind, x)');
    // Uma cópia por bloco/pagamento: vários aparelhos republicam o mesmo bloco com chaves diferentes.
    // Limpeza única das cópias antigas (fica a primeira recebida de cada x).
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    if (!this.sql.exec("SELECT 1 FROM meta WHERE k = 'dedupe-v1'").toArray().length) {
      this.sql.exec(`DELETE FROM events WHERE x IS NOT NULL AND rowid NOT IN
        (SELECT MIN(rowid) FROM events WHERE x IS NOT NULL GROUP BY kind, x)`);
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('dedupe-v1', '1')");
    }
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ subs: {}, ip: request.headers.get('CF-Connecting-IP') || '?' });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch { /* conexão fechada */ } }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 400_000) return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [type] = msg;
    if (type === 'EVENT') return this.onEvent(ws, msg[1]);
    if (type === 'REQ') return this.onReq(ws, msg[1], msg.slice(2));
    if (type === 'CLOSE') return this.onClose(ws, msg[1]);
  }

  limited(ws, kind) {
    const ip = (ws.deserializeAttachment() || {}).ip || '?';
    this.rate ??= new Map();
    const now = Date.now(), r = this.rate.get(ip) || { t: now, n: {} };
    if (now - r.t > 60_000) { r.t = now; r.n = {}; }
    r.n[kind] = (r.n[kind] || 0) + 1;
    this.rate.set(ip, r);
    if (this.rate.size > 10_000) this.rate.clear();
    return r.n[kind] > (RATE[kind] || 30);
  }

  async onEvent(ws, ev) {
    if ((KINDS.has(ev?.kind) || POOL_KINDS.has(ev?.kind)) && this.limited(ws, ev.kind)) return this.send(ws, ['OK', ev?.id ?? '', false, 'rate-limited: devagar']);
    const err = await check(ev, this.pool);
    if (err) return this.send(ws, ['OK', ev?.id ?? '', false, err]);
    // Já guardado? Pelo id do evento ou, para blocos e pagamentos, pelo hash (x): a mesma coisa
    // republicada por outro aparelho não ocupa outra linha nem é repassada de novo.
    const x = tag(ev, 'x');
    const exists = this.sql.exec('SELECT 1 FROM events WHERE id = ? LIMIT 1', ev.id).toArray().length
      || (x !== undefined && this.sql.exec('SELECT 1 FROM events WHERE kind = ? AND x = ? LIMIT 1', ev.kind, x).toArray().length);
    if (!exists && ev.kind === KIND_POOL && this.verificarParte) {
      const motivo = await this.verificarParte(b64(ev.content));
      if (motivo) return this.send(ws, ['OK', ev.id, false, 'invalid: ' + motivo]);
    }
    if (!exists) {
      const h = tag(ev, 'h');
      this.sql.exec('INSERT OR IGNORE INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ev.id, ev.kind, ev.created_at, tag(ev, 't'), tag(ev, 'x'), h === undefined ? null : Number(h), JSON.stringify(ev));
      // Aparar o histórico de pagamentos lê todos eles: fazer de vez em quando, não a cada pagamento (cota de leitura).
      if (ev.kind === 4748 && Math.random() < 0.02) {
        this.sql.exec(`DELETE FROM events WHERE kind = 4748 AND id NOT IN
          (SELECT id FROM events WHERE kind = 4748 ORDER BY created_at DESC LIMIT ${MAX_TX_KEEP})`);
      }
      if (ev.kind === KIND_POOL && Math.random() < 0.01) {
        this.sql.exec(`DELETE FROM events WHERE kind = ${KIND_POOL} AND id NOT IN
          (SELECT id FROM events WHERE kind = ${KIND_POOL} ORDER BY created_at DESC LIMIT ${MAX_POOL_KEEP})`);
      }
      this.broadcast(ws, ev);
    }
    this.send(ws, ['OK', ev.id, true, exists ? 'duplicate: já guardado' : '']);
  }

  /** Guarda um evento vindo de outro relay (espelho do servidor próprio): mesmas conferências, sem limite por IP. */
  async ingest(ev) {
    if (await check(ev, this.pool)) return false;
    const x = tag(ev, 'x');
    if (this.sql.exec('SELECT 1 FROM events WHERE id = ? LIMIT 1', ev.id).toArray().length) return false;
    if (x !== undefined && this.sql.exec('SELECT 1 FROM events WHERE kind = ? AND x = ? LIMIT 1', ev.kind, x).toArray().length) return false;
    const h = tag(ev, 'h');
    this.sql.exec('INSERT OR IGNORE INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ev.id, ev.kind, ev.created_at, tag(ev, 't'), x, h === undefined ? null : Number(h), JSON.stringify(ev));
    this.broadcast(null, ev);
    return true;
  }

  subs(ws) { return (ws.deserializeAttachment() || {}).subs || {}; }
  saveSubs(ws, subs) { const a = ws.deserializeAttachment() || {}; a.subs = subs; ws.serializeAttachment(a); }

  matches(f, ev) {
    if (f.kinds && !f.kinds.includes(ev.kind)) return false;
    if (f['#t'] && !f['#t'].includes(tag(ev, 't'))) return false;
    if (f['#x'] && !f['#x'].includes(tag(ev, 'x'))) return false;
    if (f['#h'] && !f['#h'].includes(tag(ev, 'h'))) return false;
    if (f.since && ev.created_at < f.since) return false;
    if (f.until && ev.created_at > f.until) return false;
    return true;
  }

  broadcast(from, ev) {
    for (const ws of this.ctx.getWebSockets()) {
      const subs = this.subs(ws);
      for (const [id, filters] of Object.entries(subs)) {
        if (filters.some((f) => this.matches(f, ev))) { this.send(ws, ['EVENT', id, ev]); break; }
      }
    }
  }

  onReq(ws, id, filters) {
    if (typeof id !== 'string' || id.length > 64) return;
    filters = filters.filter((f) => f && typeof f === 'object').slice(0, 4);
    const subs = this.subs(ws);
    if (Object.keys(subs).length >= 20 && !subs[id]) return this.send(ws, ['CLOSED', id, 'error: assinaturas demais']);
    subs[id] = filters;
    this.saveSubs(ws, subs);
    const seen = new Set();
    for (const f of filters) {
      const where = [], args = [];
      const list = (col, arr, fn = (v) => v) => {
        if (!Array.isArray(arr)) return;
        const vals = arr.slice(0, 500).map(fn).filter((v) => v !== null);
        where.push(vals.length ? `${col} IN (${vals.map(() => '?').join(',')})` : '0');
        args.push(...vals);
      };
      list('kind', f.kinds, (k) => (Number.isSafeInteger(k) ? k : null));
      list('t', f['#t'], (v) => (typeof v === 'string' ? v : null));
      list('x', f['#x'], (v) => (typeof v === 'string' ? v : null));
      list('h', f['#h'], (v) => (/^\d{1,9}$/.test(v) ? Number(v) : null));
      list('id', f.ids, (v) => (typeof v === 'string' ? v : null));
      if (Number.isSafeInteger(f.since)) { where.push('created_at >= ?'); args.push(f.since); }
      if (Number.isSafeInteger(f.until)) { where.push('created_at <= ?'); args.push(f.until); }
      const limit = Math.min(Number.isSafeInteger(f.limit) ? f.limit : 500, 1000);
      const rows = this.sql.exec(`SELECT json FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${limit}`, ...args).toArray();
      for (const r of rows) {
        const ev = JSON.parse(r.json);
        if (seen.has(ev.id)) continue;
        seen.add(ev.id);
        this.send(ws, ['EVENT', id, ev]);
      }
    }
    this.send(ws, ['EOSE', id]);
  }

  onClose(ws, id) {
    const subs = this.subs(ws);
    delete subs[id];
    this.saveSubs(ws, subs);
  }

  async webSocketClose(ws, code) { try { ws.close(code, 'tchau'); } catch { /* já fechada */ } }
}

export const INFO = {
  name: 'Blokun relay',
  description: 'Arquivo público da rede Blokun: blocos e pagamentos (kinds 4747/4748). Cada aparelho confere tudo sozinho.',
  supported_nips: [1, 11],
  software: 'https://github.com/lumenluz/blokun',
  version: '1',
  limitation: { max_message_length: 400000, max_subscriptions: 20, max_filters: 4, restricted_writes: true },
};

export default {
  async fetch(request, env) {
    if (request.headers.get('Upgrade') === 'websocket') {
      return env.RELAY.get(env.RELAY.idFromName('blokun')).fetch(request);
    }
    if ((request.headers.get('Accept') || '').includes('application/nostr+json')) {
      return new Response(JSON.stringify(INFO), { headers: { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' } });
    }
    return new Response('Blokun relay · wss://relay.blokun.org · arquivo público da rede Blokun\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
