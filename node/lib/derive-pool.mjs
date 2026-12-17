// blokund · address derivation on worker threads, so filling the keypool never blocks the RPC.
// Each W-OTS+ address costs ~8,700 SHA-256 (≈14 ms); a keypool of thousands is derived here.

import { Worker } from 'node:worker_threads';

const SOURCE = `
const { parentPort } = require('node:worker_threads');
const { hash } = require('node:crypto');
const u32 = (n) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
function derive(master, index) {
  const idx = u32(index);
  const pubSeed = hash('sha256', Buffer.concat([Buffer.from('blokun/pubseed'), master, idx]), 'buffer');
  const buf = Buffer.alloc(67); buf[0] = 1; pubSeed.copy(buf, 1);
  const parts = [Buffer.from('blokun/addr'), pubSeed];
  for (let i = 0; i < 34; i++) {
    let v = hash('sha256', Buffer.concat([Buffer.from('blokun/sk'), master, idx, Buffer.from([i])]), 'buffer');
    buf[33] = i;
    for (let j = 0; j < 255; j++) { buf[34] = j; v.copy(buf, 35); v = hash('sha256', buf, 'buffer'); }
    parts.push(v);
  }
  return hash('sha256', Buffer.concat(parts), 'hex');
}
parentPort.on('message', ({ id, master, indices }) => {
  const m = Buffer.from(master);
  try { parentPort.postMessage({ id, out: indices.map((i) => derive(m, i)) }); }
  catch (e) { parentPort.postMessage({ id, error: String(e && e.message || e) }); }
  finally { m.fill(0); }
});`;

export class DerivePool {
  constructor(size) {
    this.workers = Array.from({ length: Math.max(1, size) }, () => { const w = new Worker(SOURCE, { eval: true }); w.unref(); return w; });
    this.waiting = new Map();
    this.seq = 0;
    for (const w of this.workers) {
      w.on('message', ({ id, out, error }) => { const p = this.waiting.get(id); this.waiting.delete(id); if (error) p?.reject(new Error(error)); else p?.resolve(out); });
      w.on('error', (e) => { for (const p of this.waiting.values()) p.reject(e); this.waiting.clear(); });
    }
  }

  /** Addresses (hex) for consecutive indices, split across the workers. */
  async derive(master, from, count) {
    const chunks = [];
    const per = Math.ceil(count / this.workers.length);
    for (let k = 0; k < this.workers.length && k * per < count; k++) {
      const indices = [];
      for (let i = k * per; i < Math.min(count, (k + 1) * per); i++) indices.push(from + i);
      const id = ++this.seq;
      chunks.push(new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.workers[k].postMessage({ id, master: Uint8Array.from(master), indices }); }));
    }
    return (await Promise.all(chunks)).flat();
  }

  async close() { await Promise.all(this.workers.map((w) => w.terminate())); }
}
