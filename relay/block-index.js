// Índice de admissão do relay. O nó continua responsável por validar UTXOs e assinaturas.
import { Chain, memoryChainStore, motivoHorario } from '../src/core/chain.js';
import { NETWORKS, powLimit } from '../src/core/params.js';
import { BLOCK_VERSION, HEADER_BYTES, compactToTarget, decodeBlock, hashMeetsTarget, headerHash, merkleRoot, workOf } from '../src/core/block.js';
import { bytesEqual, fromBase64, toBase64, toHex } from '../src/core/bytes.js';
import { txidOf } from '../src/core/tx.js';

const HISTORY_WINDOW = 288;
const MIGRATION_BATCH = 12;
const ORFAS_POR_PAGINA = 25, MAX_ORFAS = 200_000, UM_DIA = 86_400;
const orderedWork = (work) => work.toString(16).padStart(80, '0');

export class BlockIndex {
  constructor(sql, hash, { networks = Object.values(NETWORKS).map(net => [net.id, net]), clock = () => Math.floor(Date.now() / 1000) } = {}) {
    this.sql = sql;
    this.hash = hash;
    this.clock = clock;
    this.networks = new Map(networks);
    this.genesis = new Map();
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS relay_block_headers (
      t TEXT NOT NULL, x TEXT NOT NULL, parent TEXT NOT NULL, h INTEGER NOT NULL,
      time INTEGER NOT NULL, bits INTEGER NOT NULL, work TEXT NOT NULL, event_id TEXT NOT NULL,
      PRIMARY KEY(t, x))`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS relay_block_work ON relay_block_headers(t, work, x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS relay_block_height ON relay_block_headers(t, h)');
    if ([...this.networks.values()].some((net) => net.raiz)) {
      this.sql.exec('CREATE TABLE IF NOT EXISTS raiz_orfas (n INTEGER PRIMARY KEY, t TEXT NOT NULL, x TEXT NOT NULL, bytes TEXT NOT NULL, UNIQUE(t, x))');
      this.sql.exec('CREATE TABLE IF NOT EXISTS raiz_orfas_chaves (m TEXT NOT NULL, k INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(m, k, n))');
    }
  }

  row(network, hash) {
    const row = this.sql.exec('SELECT * FROM relay_block_headers WHERE t = ? AND x = ?', network, hash).toArray()[0];
    return row && {
      network, x: row.x, parent: row.parent, height: row.h, work: BigInt('0x' + row.work),
      header: { time: row.time, bits: row.bits }, target: compactToTarget(row.bits), eventId: row.event_id,
    };
  }

  has(network, hash, eventId) {
    return this.sql.exec('SELECT 1 FROM relay_block_headers WHERE t = ? AND x = ? AND event_id = ?', network, hash, eventId).toArray().length > 0;
  }

  async root(net) {
    if (!this.genesis.has(net.id)) {
      const chain = await new Chain(memoryChainStore(), { net }).init();
      const root = chain.tip;
      this.genesis.set(net.id, { x: root.hex, parent: null, height: 0, header: root.header, target: root.target, work: root.work });
    }
    return this.genesis.get(net.id);
  }

  history(network, entry, root) {
    const ancestors = [];
    for (let head = entry; head && ancestors.length < this.networks.get(network).lwmaN + 1;) {
      ancestors.push(head);
      head = head.parent === root.x ? root : head.parent ? this.row(network, head.parent) : null;
    }
    return ancestors.reverse();
  }

  async verify(network, x, bytes, announcedHeight) {
    const net = this.networks.get(network);
    if (!net) return { error: 'blocked: rede sem verificação de blocos' };
    if (bytes.length > net.maxBlockBytes) return { error: 'invalid: bloco grande demais' };
    let block;
    try { block = decodeBlock(bytes, { raiz: !!net.raiz }); } catch { return { error: 'invalid: formato do bloco' }; }
    const { header, txs } = block;
    const root = await this.root(net);
    const prev = toHex(header.prev);
    const parent = prev === root.x ? root : this.row(network, prev);
    if (!parent && this.migrating(network)) return this.verifyDuringMigration(network, net, x, bytes, header, prev, announcedHeight);
    if (!parent) return { error: 'rate-limited: bloco anterior ainda não conferido' };
    const height = parent.height + 1;
    if (announcedHeight != null && Number(announcedHeight) !== height) return { error: 'invalid: altura do bloco' };
    if (header.version !== BLOCK_VERSION || motivoHorario(net, height, header.time, parent.header.time, this.clock())) return { error: 'invalid: cabeçalho do bloco' };
    const coinbase = txs[0]?.tx.coinbase;
    if (coinbase?.height !== height || txs.slice(1).some(({ tx }) => !!tx.coinbase)) return { error: 'invalid: coinbase do bloco' };
    const history = this.history(network, parent, root);
    if (history.length < Math.min(net.lwmaN, parent.height) + 1) return { error: 'rate-limited: histórico do bloco anterior incompleto' };
    const view = { net, limit: powLimit(net), ancestors: (_entry, limit) => history.slice(-limit) };
    if (header.bits !== Chain.prototype.nextBits.call(view, parent) || header.time <= Chain.prototype.medianTimePast.call(view, parent)) {
      return { error: 'invalid: dificuldade ou tempo do bloco' };
    }
    const headerBytes = bytes.subarray(0, HEADER_BYTES);
    if (toHex(await headerHash(headerBytes)) !== x) return { error: 'invalid: hash do cabeçalho' };
    const target = compactToTarget(header.bits);
    let hash;
    try { hash = await this.hash(headerBytes, net); } catch { return { error: 'rate-limited: verificador de blocos ocupado' }; }
    if (!hashMeetsTarget(hash, target)) return { error: 'invalid: prova de trabalho do bloco' };
    if (prev !== root.x && !this.row(network, prev)) return { error: 'rate-limited: bloco anterior fora do índice' };
    const ids = await Promise.all(txs.map(({ tx }) => txidOf(tx)));
    if (new Set(ids.map(toHex)).size !== ids.length || !bytesEqual(await merkleRoot(ids), header.merkle)) {
      return { error: 'invalid: transações do bloco' };
    }
    return { header: { network, x, prev, height, time: header.time, bits: header.bits, work: orderedWork(parent.work + workOf(target)) } };
  }

  /** O arquivo antigo desta rede ainda está sendo reconferido? */
  migrating(network) {
    if (!this.networks.has(network)) return false;
    return this.sql.exec('SELECT v FROM meta WHERE k = ?', 'headers-v1:' + network).toArray()[0]?.v !== 'done';
  }

  /**
   * Bloco novo cujo pai já está no arquivo, mas ainda não foi reconferido: a rede não pode parar durante a migração.
   * Exige o pai guardado, a altura seguinte à dele e a prova de trabalho do próprio cabeçalho, com alvo no máximo
   * 4 vezes mais fácil que o do pai. Fica sem registro no índice; a própria migração o reconfere por completo.
   */
  async verifyDuringMigration(network, net, x, bytes, header, prev, announcedHeight) {
    const row = this.sql.exec('SELECT h, json FROM events WHERE kind = 4747 AND t = ? AND x = ? LIMIT 1', network, prev).toArray()[0];
    if (!row || row.h == null) return { error: 'rate-limited: bloco anterior ainda não conferido' };
    const height = row.h + 1;
    if (announcedHeight != null && Number(announcedHeight) !== height) return { error: 'invalid: altura do bloco' };
    let pai;
    try { pai = decodeBlock(fromBase64(JSON.parse(row.json).content), { raiz: !!net.raiz }).header; }
    catch { return { error: 'rate-limited: bloco anterior ainda não conferido' }; }
    const target = compactToTarget(header.bits), limit = powLimit(net);
    if (header.version !== BLOCK_VERSION || motivoHorario(net, height, header.time, pai.time, this.clock()) || target > limit || target > compactToTarget(pai.bits) * 4n) {
      return { error: 'invalid: cabeçalho do bloco' };
    }
    const headerBytes = bytes.subarray(0, HEADER_BYTES);
    if (toHex(await headerHash(headerBytes)) !== x) return { error: 'invalid: hash do cabeçalho' };
    let hash;
    try { hash = await this.hash(headerBytes, net); } catch { return { error: 'rate-limited: verificador de blocos ocupado' }; }
    if (!hashMeetsTarget(hash, target)) return { error: 'invalid: prova de trabalho do bloco' };
    return { header: null, height };
  }

  record(header, eventId) {
    this.sql.exec(`INSERT INTO relay_block_headers (t, x, parent, h, time, bits, work, event_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(t, x) DO UPDATE SET event_id = excluded.event_id`,
    header.network, header.x, header.prev, header.height, header.time, header.bits, header.work, eventId);
    this.acompanhar(header);
  }

  /**
   * Endereço Raiz: desde que altura este relay viu todos os ramos nascerem, e portanto guarda as assinaturas dos que
   * saíram da cadeia. Só conta bloco que chegou perto da hora em que foi minerado: quem copiou os blocos antigos não
   * viu os ramos perdidos daquele tempo, e quem ficou mais de um dia parado recomeça a contagem.
   */
  acompanhar({ network, height, time }) {
    const agora = this.clock();
    if (!this.networks.get(network)?.raiz || Math.abs(agora - time) > UM_DIA) return;
    const visto = Number(this.meta('orfas-visto:' + network) ?? 0);
    if (this.guardaDesde(network) === null || agora - visto > UM_DIA) this.gravarMeta('orfas-desde:' + network, height);
    this.gravarMeta('orfas-visto:' + network, agora);
  }

  meta(k) { return this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v ?? null; }

  gravarMeta(k, v) { this.sql.exec('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)', k, String(v)); }

  /** Altura a partir da qual o arquivo de assinaturas está completo; null = não dá para garantir. */
  guardaDesde(network) {
    const v = this.networks.get(network)?.raiz ? this.meta('orfas-desde:' + network) : null;
    return v === null ? null : Number(v);
  }

  best(network) {
    return this.sql.exec('SELECT h, bits, x FROM relay_block_headers WHERE t = ? ORDER BY work DESC, x LIMIT 1', network).toArray()[0];
  }

  /** Reconfere um lote do banco antigo, em altura crescente. O cursor sobrevive reinícios. */
  async migrate(relay) {
    let pending = false;
    for (const network of this.networks.keys()) {
      const key = 'headers-v1:' + network;
      const value = this.sql.exec('SELECT v FROM meta WHERE k = ?', key).toArray()[0]?.v;
      if (value === 'done') continue;
      let [height, rowid] = value?.split(':').map(Number) ?? [0, 0];
      const rows = this.sql.exec(`SELECT rowid AS cursor, h, json FROM events
        WHERE kind = 4747 AND t = ? AND (h > ? OR (h = ? AND rowid > ?))
        ORDER BY h, rowid LIMIT ?`, network, height, height, rowid, MIGRATION_BATCH).toArray();
      let more = rows.length >= MIGRATION_BATCH;
      for (const row of rows) {
        let event;
        try { event = JSON.parse(row.json); } catch { /* registro antigo ilegível */ }
        if (event) {
          const result = await relay.store(event, null, { replay: true });
          if (result.message === 'rate-limited: verificador de blocos ocupado' || result.message === 'rate-limited: conferência pendente') {
            more = true;
            break;
          }
        }
        height = row.h;
        rowid = row.cursor;
      }
      // Um bloco pode ter chegado enquanto o último lote era conferido: só termina sem nada além do cursor.
      more ||= this.sql.exec(`SELECT 1 FROM events WHERE kind = 4747 AND t = ? AND (h > ? OR (h = ? AND rowid > ?)) LIMIT 1`,
        network, height, height, rowid).toArray().length > 0;
      pending ||= more;
      this.sql.exec('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)', key, more ? height + ':' + rowid : 'done');
      if (!more) await this.prune(network);
    }
    return pending;
  }

  /**
   * Endereço Raiz: guarda uma transação que gastou raízes num ramo apagado. Uma reorganização funda pode dar a uma
   * moeda nova uma chave que já assinou ali; a carteira que ficou dias fora precisa saber antes de assinar. O relay
   * não confere a assinatura (a carteira confere): encher isto de lixo custa a prova de trabalho de um bloco perdido.
   * Marca = último nó do caminho ou, na multiprova, o endereço de cada grupo (raiz.js: marcasDaRaiz).
   */
  guardarOrfas(network, tx, x, bytes) {
    const chaves = [];
    for (const e of tx.inputs) {
      if (e.chave === undefined) continue;
      const nos = e.prova?.nos ?? e.nos;
      for (const m of nos ? [nos.at(-1)] : tx.grupos.map((g) => g.addr)) if (m) chaves.push([toHex(m), e.chave]);
    }
    if (!chaves.length || this.sql.exec('SELECT 1 FROM raiz_orfas WHERE t = ? AND x = ?', network, x).toArray().length) return;
    this.sql.exec('INSERT INTO raiz_orfas (t, x, bytes) VALUES (?, ?, ?)', network, x, toBase64(bytes));
    const { n } = this.sql.exec('SELECT n FROM raiz_orfas WHERE t = ? AND x = ?', network, x).toArray()[0];
    for (const [m, k] of chaves) this.sql.exec('INSERT OR IGNORE INTO raiz_orfas_chaves (m, k, n) VALUES (?, ?, ?)', m, k, n);
    if (n <= MAX_ORFAS) return;
    // Arquivo cheio: sai a mais antiga, e o relay deixa de garantir o que veio antes de agora.
    this.gravarMeta('orfas-desde:' + network, this.best(network)?.h ?? 0);
    this.sql.exec('DELETE FROM raiz_orfas_chaves WHERE n <= ?', n - MAX_ORFAS);
    this.sql.exec('DELETE FROM raiz_orfas WHERE n <= ?', n - MAX_ORFAS);
  }

  /** Antes de apagar os ramos vencidos: os gastos de raiz deles vão para o arquivo. Pode repetir sem duplicar. */
  async arquivarOrfas(network, best, cutoff) {
    const vencidos = this.sql.exec(`SELECT json FROM events WHERE kind = 4747 AND t = ? AND h < ? AND x NOT IN (
        WITH RECURSIVE kept(x, parent) AS (
          SELECT x, parent FROM relay_block_headers WHERE t = ? AND (h >= ? OR x = ?)
          UNION
          SELECT b.x, b.parent FROM relay_block_headers b JOIN kept k ON b.x = k.parent WHERE b.t = ?
        ) SELECT x FROM kept)`, network, cutoff, network, cutoff, best.x, network).toArray();
    for (const { json } of vencidos) {
      let txs;
      try { txs = decodeBlock(fromBase64(JSON.parse(json).content), { raiz: true }).txs; } catch { continue; } // registro antigo ilegível
      for (const { tx, bytes } of txs) if (tx.version > 1) this.guardarOrfas(network, tx, toHex(await txidOf(tx)), bytes);
    }
  }

  /** Página do arquivo acima: exige rede, marcas e números de chave. '#d' = último item da página anterior. */
  orfas(f) {
    const textos = (v, re, max) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && re.test(s)).slice(0, max) : []);
    const [t] = textos(f['#t'], /^blokun-/, 1), m = textos(f['#m'], /^[a-f0-9]{64}$/, 3), k = textos(f['#k'], /^\d{1,5}$/, 100).map(Number);
    if (!this.networks.get(t)?.raiz || !m.length || !k.length) return [];
    const depois = Number(textos(f['#d'], /^\d{1,15}$/, 1)[0] ?? 0), lista = (v) => v.map(() => '?').join(',');
    return this.sql.exec(`SELECT n AS cursor, t, x, bytes FROM raiz_orfas WHERE t = ? AND n IN
      (SELECT n FROM raiz_orfas_chaves WHERE m IN (${lista(m)}) AND k IN (SELECT value FROM json_each(?)) AND n > ?) ORDER BY n LIMIT ${ORFAS_POR_PAGINA}`, t, ...m, JSON.stringify(k), depois).toArray();
  }

  /** Preserva a cadeia de maior trabalho e a ancestralidade de ramos ainda na janela. */
  async prune(network) {
    const best = this.best(network);
    if (!best || best.h < HISTORY_WINDOW) return;
    const key = 'header-prune:' + network;
    const previous = Number(this.sql.exec('SELECT v FROM meta WHERE k = ?', key).toArray()[0]?.v ?? 0);
    const cutoff = best.h - HISTORY_WINDOW;
    if (cutoff < previous + 32) return;
    if (this.sql.exec('SELECT v FROM meta WHERE k = ?', 'headers-v1:' + network).toArray()[0]?.v !== 'done') return;
    if (this.networks.get(network)?.raiz) await this.arquivarOrfas(network, best, cutoff);
    this.sql.exec(`WITH RECURSIVE kept(x, parent) AS (
        SELECT x, parent FROM relay_block_headers WHERE t = ? AND (h >= ? OR x = ?)
        UNION
        SELECT b.x, b.parent FROM relay_block_headers b JOIN kept k ON b.x = k.parent WHERE b.t = ?
      )
      DELETE FROM events WHERE kind = 4747 AND t = ? AND h < ?
      AND NOT EXISTS (SELECT 1 FROM kept WHERE kept.x = events.x)`, network, cutoff, best.x, network, network, cutoff);
    this.sql.exec(`DELETE FROM relay_block_headers WHERE t = ? AND h < ?
      AND NOT EXISTS (SELECT 1 FROM events WHERE events.id = relay_block_headers.event_id)`, network, cutoff);
    this.sql.exec('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)', key, String(cutoff));
  }
}
