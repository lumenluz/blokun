// blokund · worker threads for fixed addresses (Root Address proposal): creating one costs 1,024 one-time keys, computed
// twice, and signing from it recomputes 32. Both run here, so the RPC never waits for them.

import { Worker } from 'node:worker_threads';
import { nucleoRaiz } from '../../src/core/raiz-nucleo.js';

const SOURCE = `
const { parentPort } = require('node:worker_threads');
const core = (${nucleoRaiz.toString()})();
parentPort.on('message', ({ id, op, mestra, args }) => {
  try {
    const out = op === 'galho' ? core.galho(mestra, ...args) : Array.from({ length: args[1] }, (_, k) => core.folha(mestra, args[0] + k));
    parentPort.postMessage({ id, out });
  } catch (e) { parentPort.postMessage({ id, error: String(e && e.message || e) }); }
  finally { mestra.fill(0); }
});`;

export class RootWorkers {
  /** At least two: one checks the other while creating an address. */
  constructor(size) { this.slots = Array.from({ length: Math.max(2, size) }, () => null); this.seq = 0; this.turn = 0; this.closed = false; }

  #slot(k) {
    if (this.closed) throw new Error('worker');
    if (this.slots[k]) return this.slots[k];
    const worker = new Worker(SOURCE, { eval: true }), s = this.slots[k] = { worker, waiting: new Map() };
    worker.unref();
    worker.on('message', ({ id, out, error }) => { const p = s.waiting.get(id); s.waiting.delete(id); if (error) p?.reject(new Error(error)); else p?.resolve(out); });
    const broken = () => { if (this.slots[k] === s) this.slots[k] = null; for (const p of s.waiting.values()) p.reject(new Error('worker')); s.waiting.clear(); };
    worker.on('error', broken); worker.on('exit', broken);
    return s;
  }
  #call(k, op, mestra, ...args) {
    return new Promise((resolve, reject) => {
      const s = this.#slot(k), id = ++this.seq;
      s.waiting.set(id, { resolve, reject });
      s.worker.postMessage({ id, op, mestra: Uint8Array.from(mestra), args });
    });
  }

  /** Engines for montarRaiz(). */
  executores() { return this.slots.map((_, k) => ({ galho: (mestra, corte, parte) => this.#call(k, 'galho', mestra, corte, parte), fechar() {} })); }

  /** Leaves base … base+n-1, split across the workers. */
  async folhas(mestra, base, n) {
    const each = Math.ceil(n / this.slots.length), jobs = [];
    for (let i = 0; i < n; i += each) jobs.push(this.#call(this.turn++ % this.slots.length, 'folhas', mestra, base + i, Math.min(each, n - i)));
    return (await Promise.all(jobs)).flat();
  }

  async close() { this.closed = true; await Promise.all(this.slots.map((s) => s?.worker.terminate())); }
}
