// Blokun · relay — arquivo público 24 h da rede Blokun, em Cloudflare Workers + Durable Objects (SQLite).
// Fala Nostr (NIP-01) só para os eventos da rede: kind 4747 (bloco) e 4748 (pagamento) com tag t=blokun-*.
// Não decide nada: os aparelhos conferem cada bloco e cada assinatura. O relay só guarda e repassa.
// Antispam barato: tamanho máximo, id conferido, assinatura Schnorr (BIP-340) e limite por IP.
// Nos relays publicados, cabeçalhos passam pela admissão antes de entrar no histórico.
// (o arquivo final é gerado por relay/build.mjs: biblioteca noble-schnorr + este código)

const KINDS = new Set([4747, 4748]);
const KIND_POOL = 4749;                // partes da pool: só com POOL=1 (servidor próprio e Cloudflare no plano pago)
const KIND_LISTA = 4750;               // lista de endereços de um minerador da pool (idem)
const KIND_PROVA = 4752;               // prova de quem achou um bloco da pool (src/pool/prova.js): uma por bloco, para sempre
const POOL_KINDS = new Set([KIND_POOL, KIND_LISTA, KIND_PROVA]);
const PROVAS_DESDE = { 'blokun-1': 3200 }; // antes daí não nasce Blokita
// Só consulta: gastos de raiz que saíram da cadeia (block-index.js). Ninguém publica neste tipo, e o relay responde sem
// assinar: a carteira confere a assinatura W-OTS+ de cada um antes de acreditar.
const KIND_ORFAS = 4751;
const MAX_CONTENT = { 4747: 360_000, 4748: 90_000, 4749: 40_000, 4750: 12_000, 4752: 14_000 };
const MAX_POOL_KEEP = 20_000;
const MAX_TX_KEEP = 5000;
const MAX_CONNECTIONS = 4096;
const MAX_CONNECTIONS_PER_IP = 128;
const SIG = 1120, OUT = 8 + 1 + 32;
const RATE = { 4747: 60, 4748: 60, 4749: 40, 4750: 10, 4752: 30 };   // eventos por minuto por IP
const ROTA_POOL = '/pool.json';
const CABECALHOS_POOL = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' };
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const tag = (ev, k) => ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1];

async function sha256(u8) { return new Uint8Array(await crypto.subtle.digest('SHA-256', u8)); }

export class WindowBudget {
  constructor({ limit, capacity = 10_000, duration = 60_000, now = Date.now }) {
    this.limit = limit;
    this.capacity = capacity;
    this.duration = duration;
    this.now = now;
    this.entries = new Map();
  }

  take(key, limit = this.limit) {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry || now >= entry.expires) entry = { count: 0, expires: now + this.duration };
    if (entry.count >= limit) return false;
    entry.count++;
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value);
    return true;
  }
}

/** leitor: Endereço Raiz (relay/raiz.js), só para as redes cujos parâmetros já o trazem. Sem ele, tudo como antes. */
async function check(ev, pool = false, leitor = null) {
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
  const raiz = !!leitor?.redes.has(t);
  let bytes;
  try { bytes = b64(ev.content); } catch { return 'invalid: conteúdo'; }
  if (ev.kind === KIND_PROVA) {
    if (bytes.length < 78) return 'invalid: prova';
  } else if (ev.kind === KIND_LISTA) {
    // lista: versão 1 | n | n × 33 bytes; x = SHA-256 da lista (a "raiz" que as partes citam)
    if (raiz && bytes[0] === 2) { if (!leitor.lista(bytes)) return 'invalid: lista'; }
    else if (bytes.length < 35 || bytes[0] !== 1 || !bytes[1] || bytes.length !== 2 + 33 * bytes[1]) return 'invalid: lista';
    // só os tipos que a rede conhece: com outro tipo, nenhum bloco da pool conseguiria pagar esta lista
    if (bytes[0] === 1) for (let at = 2; at < bytes.length; at += 33) if (bytes[at] !== 1 && bytes[at] !== 2) return 'invalid: tipo de endereço';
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
    // O índice do relay publicado confere encadeamento e prova de trabalho depois desta checagem.
    const h = tag(ev, 'h');
    if (h !== undefined && !/^\d{1,9}$/.test(h)) return 'invalid: altura';
  } else if (raiz && bytes[0] > 1) { // versões novas: o leitor da rede decide quais existem
    const erro = await leitor.pagamento(bytes, x);
    if (erro) return 'invalid: ' + erro;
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
    for (let i = 0; i < nOut; i++) { const type = bytes[at + 1 + i * OUT + 8]; if (type !== 1 && type !== 2 && !(raiz && type >= 3 && type <= 5)) return 'invalid: tipo de endereço'; }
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
    this.blockIndex = null;
    this.leitorRaiz = env?.leitorRaiz ?? null;
    this.provasDesde = env?.provasDesde ?? PROVAS_DESDE;
    this.rate = new WindowBudget({ limit: 30 });
    this.readBudget = new WindowBudget({ limit: env?.queriesPerOrigin ?? 600 });
    this.connectionsPerOrigin = env?.connectionsPerOrigin ?? MAX_CONNECTIONS_PER_IP;
    this.writeBudget = new WindowBudget({ limit: 12_000, capacity: 16 });
    this.inProgress = new Map();
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, kind INTEGER, created_at INTEGER, t TEXT, x TEXT, h INTEGER, json TEXT)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kt ON events(kind, t, created_at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_x ON events(x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_h ON events(h)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kx ON events(kind, x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kth ON events(kind, t, h)');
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
    if (new URL(request.url).pathname === ROTA_POOL) return this.responderPool();
    const ip = request.headers.get('CF-Connecting-IP') || '?';
    if (!this.canConnect(ip)) return new Response('Limite de conexões', { status: 429 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ subs: {}, ip });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Totais da pool (relay/dados-pool.js). Sem a pool ligada não há o que mostrar. */
  responderPool() {
    if (!this.dadosPool) return new Response('Sem pool neste relay\n', { status: 404 });
    try { return new Response(this.dadosPool.texto(), { headers: CABECALHOS_POOL }); }
    catch { return new Response('Tente de novo\n', { status: 503 }); }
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
    const ip = ws.deserializeAttachment()?.ip || '?';
    return !this.rate.take(kind + ':' + ip, RATE[kind]) || !this.writeBudget.take(kind);
  }

  canConnect(ip, sockets = this.ctx.getWebSockets()) {
    if (sockets.length >= MAX_CONNECTIONS) return false;
    return sockets.filter(ws => ws.deserializeAttachment()?.ip === ip).length < this.connectionsPerOrigin;
  }

  async onEvent(ws, ev) {
    if ((KINDS.has(ev?.kind) || POOL_KINDS.has(ev?.kind)) && this.limited(ws, ev.kind)) return this.send(ws, ['OK', ev?.id ?? '', false, 'rate-limited: devagar']);
    const result = await this.store(ev, ws);
    this.send(ws, ['OK', ev?.id ?? '', result.accepted, result.message ?? '']);
  }

  /** O espelho passa pela mesma admissão, com orçamento separado da escrita pública. */
  async ingest(ev) {
    if (!KINDS.has(ev?.kind) && !POOL_KINDS.has(ev?.kind)) return false;
    if (!this.writeBudget.take('mirror:' + ev.kind)) return false;
    return (await this.store(ev, null)).stored === true;
  }

  async store(ev, ws, { replay = false } = {}) {
    const err = await check(ev, this.pool, this.leitorRaiz);
    if (err) return { accepted: false, message: err };
    const x = tag(ev, 'x'), network = tag(ev, 't');
    const key = [ev.kind, network, x].join(':');
    const previous = this.sql.exec('SELECT id FROM events WHERE kind = ? AND t = ? AND x = ? LIMIT 1', ev.kind, network, x).toArray()[0];
    const verified = ev.kind !== 4747 || !this.blockIndex || (previous && this.blockIndex.has(network, x, previous.id));
    // Na migração, republicar um bloco antigo não gasta prova de trabalho: a própria migração o reconfere.
    if (previous && (verified || (!replay && this.blockIndex.migrating(network)))) return { accepted: true, message: 'duplicate: já guardado' };
    if (!this.inProgress.has(ev.kind)) this.inProgress.set(ev.kind, new Set());
    const pending = this.inProgress.get(ev.kind);
    if (pending.has(key)) return { accepted: false, message: 'rate-limited: conferência pendente' };
    if (pending.size >= 64) return { accepted: false, message: 'rate-limited: verificação ocupada' };
    pending.add(key);
    try {
      let height = tag(ev, 'h');
      let header = null;
      if (ev.kind === 4747 && this.blockIndex) {
        const result = await this.blockIndex.verify(network, x, b64(ev.content), height);
        if (result.error) return { accepted: false, message: result.error };
        header = result.header;
        height = header?.height ?? result.height;
      }
      if (ev.kind === KIND_POOL && this.verificarParte) {
        const reason = await this.verificarParte(b64(ev.content), Number(tag(ev, 'r') ?? 0));
        if (reason) return { accepted: false, message: reason.startsWith('rate-limited:') ? reason : 'invalid: ' + reason };
      }
      if (ev.kind === KIND_PROVA) {
        const reason = await this.conferirProva(network, x, b64(ev.content));
        if (reason) return { accepted: false, message: reason };
      }
      // A migração terminou enquanto este bloco era conferido pela regra provisória: o aparelho reenvia e ele passa pela completa.
      if (ev.kind === 4747 && this.blockIndex && !header && !this.blockIndex.migrating(network)) {
        return { accepted: false, message: 'rate-limited: tente de novo' };
      }
      const persist = () => {
        if (previous?.id === ev.id) {
          this.sql.exec('UPDATE events SET h = ? WHERE id = ?', height == null ? null : Number(height), ev.id);
        } else {
          if (previous) this.sql.exec('DELETE FROM events WHERE id = ?', previous.id);
          this.sql.exec('INSERT INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
            ev.id, ev.kind, ev.created_at, network, x, height == null ? null : Number(height), JSON.stringify(ev));
        }
        if (header) this.blockIndex.record(header, ev.id);
      };
      if (this.ctx.storage.transactionSync) this.ctx.storage.transactionSync(persist);
      else persist();
      if (header && !replay) await this.blockIndex.prune(network);
      if (ev.kind === 4748 && Math.random() < 0.02) this.trimKind(4748, MAX_TX_KEEP);
      if (ev.kind === KIND_POOL && Math.random() < 0.01) this.trimKind(KIND_POOL, MAX_POOL_KEEP);
      if (!replay) this.broadcast(ws, ev);
      return { accepted: true, stored: true };
    } finally {
      pending.delete(key);
    }
  }

  /** A meta e a lista têm de ser as que o próprio bloco promete. Motivo da recusa, ou null. */
  async conferirProva(network, x, b) {
    const linha = this.sql.exec('SELECT json FROM events WHERE kind = 4747 AND t = ? AND x = ? LIMIT 1', network, x).toArray()[0];
    if (!linha) return 'rate-limited: o bloco ainda não chegou';
    // bloco: cabeçalho(81) | nº de transações u16 | tamanho u16 | coinbase: versão, 0, altura u32, tamanho do texto, texto
    const cb = b64(JSON.parse(linha.json).content).subarray(85), altura = new DataView(cb.buffer, cb.byteOffset).getUint32(2), extra = cb.subarray(7, 7 + cb[6]);
    if (!(altura >= (this.provasDesde[network] ?? 0))) return 'blocked: bloco anterior às Blokitas';
    if (extra.length < 36 || String.fromCharCode(...extra.subarray(0, 4)) !== 'BKP1') return 'invalid: bloco sem prova da pool';
    const n = b[0] << 8 | b[1], meta = b.subarray(2, 2 + n), lista = b.subarray(2 + n);
    if (n < 74 || meta.length !== n || hex(await sha256(meta)) !== hex(extra.subarray(4, 36))) return 'invalid: prova de outro bloco';
    return hex(await sha256(lista)) === hex(meta.subarray(37, 69)) ? null : 'invalid: lista de outra pessoa';
  }

  trimKind(kind, keep) {
    this.sql.exec('DELETE FROM events WHERE kind = ? AND id NOT IN (SELECT id FROM events WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ?)',
      kind, kind, keep);
  }

  subs(ws) { return (ws.deserializeAttachment() || {}).subs || {}; }
  saveSubs(ws, subs) { const a = ws.deserializeAttachment() || {}; a.subs = subs; ws.serializeAttachment(a); }

  matches(f, ev) {
    if (f.kinds && !f.kinds.includes(ev.kind)) return false;
    if (f.ids && !f.ids.includes(ev.id)) return false;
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
    if (typeof id !== 'string' || id.length > 64 || ['__proto__', 'constructor', 'prototype'].includes(id)) return;
    if (!this.readBudget.take(ws.deserializeAttachment()?.ip || '?')) return this.send(ws, ['CLOSED', id, 'rate-limited: consultas demais']);
    const lists = ['kinds', '#t', '#x', '#h', 'ids'];
    filters = filters.filter(f => f && typeof f === 'object' && !Array.isArray(f)
      && lists.every(k => f[k] === undefined || Array.isArray(f[k]))).slice(0, 4);
    const subs = this.subs(ws);
    if (Object.keys(subs).length >= 20 && !Object.hasOwn(subs, id)) return this.send(ws, ['CLOSED', id, 'error: assinaturas demais']);
    // A Cloudflare guarda até 16 KB por conexão. Pedido que não cabe (centenas de hashes) é respondido uma vez, com o que já
    // está no arquivo, e não vira inscrição ao vivo. Antes, ele ficava sem resposta nenhuma.
    delete subs[id];
    if (JSON.stringify([subs, filters]).length < 12_000) subs[id] = filters;
    this.saveSubs(ws, subs);
    const seen = new Set();
    for (const f of filters) {
      if (f.kinds?.includes(KIND_ORFAS)) {
        for (const o of this.blockIndex?.orfas(f) ?? []) this.send(ws, ['EVENT', id, { kind: KIND_ORFAS, tags: [['t', o.t], ['x', o.x], ['d', String(o.cursor)]], content: o.bytes }]);
        // Declara desde que altura o arquivo está completo. Carteira antiga ignora: o registro não tem número de página.
        const rede = f['#t']?.[0], desde = this.blockIndex?.guardaDesde(rede) ?? null;
        if (desde !== null) this.send(ws, ['EVENT', id, { kind: KIND_ORFAS, tags: [['t', rede], ['desde', String(desde)]], content: '' }]);
        continue;
      }
      const where = [], args = [];
      const list = (col, arr, fn = (v) => v) => {
        if (!Array.isArray(arr)) return;
        const vals = arr.slice(0, 500).map(fn).filter((v) => v !== null);
        // O banco da Cloudflare recusa consulta com mais de 100 valores, e quem pediu ficava sem resposta: lista grande vai
        // inteira num valor só. As pequenas ficam como estão, porque assim a consulta comum aproveita a ordem do índice.
        if (vals.length > 16) { where.push(`${col} IN (SELECT value FROM json_each(?))`); args.push(JSON.stringify(vals)); }
        else { where.push(vals.length ? `${col} IN (${vals.map(() => '?').join(',')})` : '0'); args.push(...vals); }
      };
      list('kind', f.kinds, (k) => (Number.isSafeInteger(k) ? k : null));
      list('t', f['#t'], (v) => (typeof v === 'string' ? v : null));
      list('x', f['#x'], (v) => (typeof v === 'string' ? v : null));
      list('h', f['#h'], (v) => (/^\d{1,9}$/.test(v) ? Number(v) : null));
      list('id', f.ids, (v) => (typeof v === 'string' ? v : null));
      if (Number.isSafeInteger(f.since)) { where.push('created_at >= ?'); args.push(f.since); }
      if (Number.isSafeInteger(f.until)) { where.push('created_at <= ?'); args.push(f.until); }
      // Durante a migração o arquivo antigo continua sendo servido (os aparelhos conferem tudo); depois, só o conferido.
      const networks = Array.isArray(f['#t']) ? f['#t'] : [...(this.blockIndex?.networks.keys() ?? [])];
      if (this.blockIndex && !networks.some((t) => this.blockIndex.migrating(t))) where.push('(kind != 4747 OR EXISTS (SELECT 1 FROM relay_block_headers b WHERE b.t = events.t AND b.x = events.x AND b.event_id = events.id))');
      const limit = Math.max(0, Math.min(Number.isSafeInteger(f.limit) ? f.limit : 500, 1000));
      const rows = this.sql.exec(`SELECT json FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?`, ...args, limit).toArray();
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

/** Uma resposta por minuto em cada ponto da Cloudflare; o texto depois do "?" não cria outra. */
async function dadosPublicosDaPool(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  const pedido = new Request(new URL(ROTA_POOL, request.url)), cache = globalThis.caches?.default;
  let resposta = await cache?.match(pedido);
  if (!resposta) {
    resposta = await env.RELAY.get(env.RELAY.idFromName('blokun')).fetch(pedido);
    if (cache && resposta.ok) await cache.put(pedido, resposta.clone());
  }
  return request.method === 'HEAD' ? new Response(null, resposta) : resposta;
}

export default {
  async fetch(request, env) {
    if (request.headers.get('Upgrade') !== 'websocket' && new URL(request.url).pathname === ROTA_POOL) return dadosPublicosDaPool(request, env);
    if (request.headers.get('Upgrade') === 'websocket') {
      return env.RELAY.get(env.RELAY.idFromName('blokun')).fetch(request);
    }
    if ((request.headers.get('Accept') || '').includes('application/nostr+json')) {
      return new Response(JSON.stringify(INFO), { headers: { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' } });
    }
    return new Response('Blokun relay · wss://relay.blokun.org · arquivo público da rede Blokun\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
