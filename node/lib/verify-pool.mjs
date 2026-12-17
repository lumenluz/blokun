// blokund · parallel W-OTS+ signature verification on worker threads.
//
// The consensus code (src/core/wots.js) delegates the expensive part of verification — walking 34
// hash chains — to `globalThis.__blokunVerifyPool.publicKey(sig, digits)` when that object exists.
// The browser installs Web Workers there; blokund installs worker threads with native SHA-256.
// The final address hash and the comparison stay in the consensus code.

import { Worker } from 'node:worker_threads';

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const { hash } = require('node:crypto');
parentPort.on('message', ({ id, sig, digits }) => {
  try {
    const out = new Uint8Array(34 * 32);
    const buf = Buffer.alloc(67);
    buf[0] = 1; buf.set(sig.subarray(0, 32), 1);
    for (let i = 0; i < 34; i++) {
      buf[33] = i;
      let v = sig.subarray(32 + i * 32, 64 + i * 32);
      for (let j = digits[i]; j < 255; j++) { buf[34] = j; buf.set(v, 35); v = hash('sha256', buf, 'buffer'); }
      out.set(v, i * 32);
    }
    parentPort.postMessage({ id, pk: out }, [out.buffer]);
  } catch (e) { parentPort.postMessage({ id, error: String(e && e.message || e) }); }
});`;

export class NodeVerifyPool {
  constructor(size) {
    this.size = size;
    this.workers = [];
    this.waiting = new Map();
    this.seq = 0;
    this.next = 0;
    this.broken = false;
    for (let i = 0; i < size; i++) {
      const w = new Worker(WORKER_SOURCE, { eval: true });
      w.unref();
      w.on('message', ({ id, pk, error }) => {
        const p = this.waiting.get(id);
        this.waiting.delete(id);
        if (!p) return;
        if (error) p.reject(new Error(error)); else p.resolve(pk);
      });
      w.on('error', () => this.#breakDown());
      w.on('exit', (code) => { if (code !== 0) this.#breakDown(); });
      this.workers.push(w);
    }
  }

  #breakDown() {
    // The consensus code falls back to verifying on the main thread when `broken` is set.
    this.broken = true;
    for (const p of this.waiting.values()) p.reject(new Error('verification worker stopped'));
    this.waiting.clear();
  }

  publicKey(sig, digits) {
    if (this.broken) return Promise.reject(new Error('verification pool unavailable'));
    const id = ++this.seq;
    const w = this.workers[this.next++ % this.workers.length];
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      w.postMessage({ id, sig: Uint8Array.from(sig), digits: Uint8Array.from(digits) });
    });
  }

  async close() { this.broken = true; await Promise.all(this.workers.map((w) => w.terminate())); }
}

/** Installs the pool for the consensus code. `threads` 0 keeps verification on the main thread. */
export function installVerifyPool(threads) {
  if (!threads || globalThis.__blokunVerifyPool) return null;
  const pool = new NodeVerifyPool(threads);
  globalThis.__blokunVerifyPool = pool;
  return pool;
}
