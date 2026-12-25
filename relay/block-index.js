// Índice de admissão do relay. O nó continua responsável por validar UTXOs e assinaturas.
import { Chain, memoryChainStore, motivoHorario } from '../src/core/chain.js';
import { NETWORKS, powLimit } from '../src/core/params.js';
import { BLOCK_VERSION, HEADER_BYTES, compactToTarget, decodeBlock, hashMeetsTarget, headerHash, merkleRoot, workOf } from '../src/core/block.js';
import { bytesEqual, fromBase64, toHex } from '../src/core/bytes.js';
import { txidOf } from '../src/core/tx.js';

const HISTORY_WINDOW = 288;
const MIGRATION_BATCH = 12;
const orderedWork = (work) => work.toString(16).padStart(80, '0');

export class BlockIndex {
  constructor(sql, hash, { networks = Object.values(NETWORKS).map(net => [net.id, net]), clock = () => Math.floor(Date.now() / 1000) } = {}) {
    this.sql = sql;
    this.hash = hash;
    this.clock = clock;
    this.networks = new Map(networks);
    this.genesis = new Map();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS relay_block_headers (
      t TEXT NOT NULL, x TEXT NOT NULL, parent TEXT NOT NULL, h INTEGER NOT NULL,
      time INTEGER NOT NULL, bits INTEGER NOT NULL, work TEXT NOT NULL, event_id TEXT NOT NULL,
      PRIMARY KEY(t, x))`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS relay_block_work ON relay_block_headers(t, work, x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS relay_block_height ON relay_block_headers(t, h)');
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
    try { block = decodeBlock(bytes); } catch { return { error: 'invalid: formato do bloco' }; }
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
    try { pai = decodeBlock(fromBase64(JSON.parse(row.json).content)).header; }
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
      if (!more) this.prune(network);
    }
    return pending;
  }

  /** Preserva a cadeia de maior trabalho e a ancestralidade de ramos ainda na janela. */
  prune(network) {
    const best = this.best(network);
    if (!best || best.h < HISTORY_WINDOW) return;
    const key = 'header-prune:' + network;
    const previous = Number(this.sql.exec('SELECT v FROM meta WHERE k = ?', key).toArray()[0]?.v ?? 0);
    const cutoff = best.h - HISTORY_WINDOW;
    if (cutoff < previous + 32) return;
    if (this.sql.exec('SELECT v FROM meta WHERE k = ?', 'headers-v1:' + network).toArray()[0]?.v !== 'done') return;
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
