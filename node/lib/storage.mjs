// blokund · durable storage primitives.
//
//  BlockFile   append-only block archive (same record format as the PC miner): height u32 | size u32 | bytes.
//              A torn record at the end (power loss) is cut off on open; the node re-fetches it.
//  Journal     append-only log of JSON records, each line "<checksum>\t<json>\n", fsync'ed before an
//              append resolves. Group commit: appends issued together share one fsync. A torn final
//              line is cut off; a corrupted line anywhere else stops the node (never guesses).
//  KV          small JSON settings file written atomically (temp file + fsync + rename).

import {
  closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { readBlockRecords, blockRecord } from '../../miner/chain-bootstrap.mjs';

function fsyncDir(dir) {
  try { const fd = openSync(dir, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } } catch { /* not supported on this platform */ }
}

export function writeFileAtomic(file, data, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w', mode);
  try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  fsyncDir(dirname(file));
}

export class BlockFile {
  constructor(file, maxBlockBytes) {
    this.file = file;
    this.maxBlockBytes = maxBlockBytes;
    mkdirSync(dirname(file), { recursive: true });
  }

  /** Returns valid records sorted by height, truncating a torn tail. */
  load() {
    if (!existsSync(this.file)) return [];
    const buf = readFileSync(this.file);
    const { records, consumed } = readBlockRecords(buf, this.maxBlockBytes);
    if (consumed !== buf.length) {
      const fd = openSync(this.file, 'r+');
      try { ftruncateSync(fd, consumed); fsyncSync(fd); } finally { closeSync(fd); }
    }
    return records.sort((a, b) => a.height - b.height);
  }

  append(height, bytes) {
    this.fd ??= openSync(this.file, 'a', 0o600);
    writeSync(this.fd, blockRecord(height, bytes));
    fsyncSync(this.fd);
  }

  close() { if (this.fd !== undefined) { closeSync(this.fd); this.fd = undefined; } }

  /** Chain store interface expected by src/core/chain.js. */
  chainStore() {
    return {
      persistent: true,
      loadBlocks: async () => this.load().map((r) => r.bytes),
      saveBlock: async (_hex, bytes, height) => this.append(height, bytes),
      loadPayments: async () => [],
      savePayment: async (row) => row,
      deletePayments: async () => {},
      clear: async () => {},
    };
  }
}

const sum = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export class Journal {
  #writer = null;
  #openingWriter = null;
  #closed = false;

  constructor(file) {
    this.file = file;
    this.pending = [];
    this.flushing = null;
    mkdirSync(dirname(file), { recursive: true });
  }

  async acquireWriter() {
    this.#assertOpen();
    if (this.#writer) return;
    this.#openingWriter ??= this.#openWriter();
    try { await this.#openingWriter; }
    finally { this.#openingWriter = null; }
  }

  async #openWriter() {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); }
    catch (cause) { throw new Error('Wallet journals require node:sqlite (Node.js 22.13+ or Node.js 22.5+ with --experimental-sqlite)', { cause }); }
    this.#assertOpen();
    const path = existsSync(this.file) ? realpathSync(this.file) : join(realpathSync(dirname(this.file)), basename(this.file));
    // Only the OS-backed lock is stored here. The wallet data stays in the append-only journal.
    const writer = new DatabaseSync(`${path}.lock.sqlite`);
    try { writer.exec('BEGIN IMMEDIATE'); }
    catch (error) {
      writer.close();
      if ((error.errcode & 0xff) === 5 || (error.errcode & 0xff) === 6) {
        throw new Error(`Wallet journal already in use: ${path}`, { cause: error });
      }
      throw error;
    }
    this.#writer = writer;
  }

  #assertOpen() {
    if (this.#closed) throw new Error('Wallet journal is closed');
  }

  /** Reads every record. Throws on corruption before the final line. */
  read() {
    this.#assertOpen();
    if (!existsSync(this.file)) return [];
    const text = readFileSync(this.file, 'utf8');
    const out = [];
    let offset = 0;
    while (offset < text.length) {
      const nl = text.indexOf('\n', offset);
      if (nl < 0) { this.#truncate(Buffer.byteLength(text.slice(0, offset))); break; } // torn final line
      const line = text.slice(offset, nl);
      const tab = line.indexOf('\t');
      const json = line.slice(tab + 1);
      if (tab !== 16 || sum(json) !== line.slice(0, 16)) {
        if (nl === text.length - 1) { this.#truncate(Buffer.byteLength(text.slice(0, offset))); break; }
        throw new Error(`${this.file}: corrupted record at byte ${Buffer.byteLength(text.slice(0, offset))}. Restore from backup; the node will not guess.`);
      }
      out.push(JSON.parse(json));
      offset = nl + 1;
    }
    return out;
  }

  #truncate(bytes) {
    const fd = openSync(this.file, 'r+');
    try { ftruncateSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  }

  /** Appends and fsyncs synchronously. Use inside critical sections that must not interleave. */
  appendSync(...records) {
    this.#assertOpen();
    if (!records.length) return;
    this.fd ??= openSync(this.file, 'a', 0o600);
    const text = records.map((r) => { const j = JSON.stringify(r); return `${sum(j)}\t${j}\n`; }).join('');
    writeSync(this.fd, text);
    fsyncSync(this.fd);
  }

  /** Appends with group commit; resolves after the data is on disk. */
  append(...records) {
    return new Promise((resolve, reject) => {
      this.pending.push({ records, resolve, reject });
      this.flushing ??= Promise.resolve().then(() => this.#flush());
    });
  }

  #flush() {
    const batch = this.pending;
    this.pending = [];
    this.flushing = null;
    try {
      this.appendSync(...batch.flatMap((b) => b.records));
      for (const b of batch) b.resolve();
    } catch (error) {
      for (const b of batch) b.reject(error);
    }
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    try { if (this.fd !== undefined) closeSync(this.fd); }
    finally { this.#writer?.close(); }
  }
}

export class KV {
  constructor(file) {
    this.file = file;
    this.data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  }
  get(key) { return this.data[key] ?? null; }
  set(key, value) { this.data[key] = value; writeFileAtomic(this.file, JSON.stringify(this.data)); }
}
