// Blokun — mineração de blocos da cadeia Blokun em Web Workers.
//
// Cada worker testa nonces no cabeçalho (81 bytes; nonce = últimos 8 bytes) até achar
// PoW(cabeçalho) ≤ alvo — SHA-256 (v1) ou Argon2id memory-hard (v2 / Fase 3).
// O código do worker é serializado num Blob: funciona servido por HTTP ou dentro do HTML único offline.

import { encodeBlock, targetBytes, BLOCK_VERSION_ARGON2 } from './block.js';
import { argon2idCore } from './argon2id.js';

function workerMain(argon2idCore) {
  let running = false;
  const le = (a, b) => { for (let i = 0; i < 32; i++) { if (a[i] !== b[i]) return a[i] < b[i]; } return true; };
  self.onmessage = async (e) => {
    const m = e.data;
    if (m.cmd === 'stop') { running = false; return; }
    if (m.cmd !== 'start') return;
    running = true;
    const base = new Uint8Array(m.header);
    const target = new Uint8Array(m.target);
    const useArgon2 = m.argon2 && base[0] === 2;
    const hi = m.hi >>> 0;
    base[73] = hi >>> 24; base[74] = (hi >>> 16) & 255; base[75] = (hi >>> 8) & 255; base[76] = hi & 255;
    let lo = 0, count = 0, last = performance.now();
    const BATCH = useArgon2 ? 4 : 256;
    while (running) {
      const started = performance.now();
      let lastHash = null;
      if (useArgon2) {
        const salt = base.subarray(0, 33);
        const { memoryKiB = 4096, time = 1, parallelism = 1 } = m.argon2;
        for (let i = 0; i < BATCH && running; i++) {
          const b = base.slice();
          const n = (lo + i) >>> 0;
          b[77] = n >>> 24; b[78] = (n >>> 16) & 255; b[79] = (n >>> 8) & 255; b[80] = n & 255;
          const h = argon2idCore(b, salt, memoryKiB, time, parallelism, 32);
          lastHash = h;
          if (le(h, target)) { running = false; self.postMessage({ type: 'found', header: b }); break; }
        }
      } else {
        const bufs = new Array(BATCH), proms = new Array(BATCH);
        for (let i = 0; i < BATCH; i++) {
          const b = base.slice();
          const n = (lo + i) >>> 0;
          b[77] = n >>> 24; b[78] = (n >>> 16) & 255; b[79] = (n >>> 8) & 255; b[80] = n & 255;
          bufs[i] = b; proms[i] = crypto.subtle.digest('SHA-256', b);
        }
        const res = await Promise.all(proms);
        lastHash = new Uint8Array(res[BATCH - 1]);
        for (let i = 0; i < BATCH; i++) {
          if (le(new Uint8Array(res[i]), target)) { running = false; self.postMessage({ type: 'found', header: bufs[i] }); break; }
        }
      }
      lo = (lo + BATCH) >>> 0; count += BATCH;
      const now = performance.now();
      if (now - last > 250 && lastHash) {
        const sample = Array.from(lastHash.slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join('');
        self.postMessage({ type: 'rate', hashes: count, ms: now - last, sample });
        count = 0; last = now;
      }
      if (lo === 0) { running = false; self.postMessage({ type: 'exhausted' }); }
      if (running) await new Promise(resolve => setTimeout(resolve, Math.max(4, now - started)));
    }
  };
}

const WORKER_URL = (() => {
  try {
    const src = `(${workerMain.toString()})(${argon2idCore.toString()})`;
    return URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
  } catch { return null; }
})();

export class Miner {
  constructor(chain, wallet, handlers = {}) {
    this.chain = chain; this.wallet = wallet; this.h = handlers;
    this.workers = []; this.running = false; this.rates = new Map(); this.epoch = 0; this.roundEpoch = 0; this.submitting = false;
    // Recomeça o bloco quando a ponta muda OU quando chega um pagamento novo (entra já neste bloco).
    chain.onChange((ev) => { if (this.running && !this.submitting && this.template && (ev.type === 'tx' ? this.chain.mempool.has(ev.txidHex) : (ev.type === 'block' || ev.type === 'sync') && this.chain.tipHex !== this.templateTip)) this._round(); });
  }

  get hashrate() { let s = 0; for (const v of this.rates.values()) s += v; return s; }

  async start({ threads = 1 } = {}) {
    if (this.running) return;
    this.running = true; this.threads = threads; const generation = ++this.epoch;
    await this._round();
    if (!this.running || generation !== this.epoch) return;
    this.refresh = setInterval(() => { if (this.running) this._round(); }, 30_000);
  }

  async _round() {
    if (!this.running || this.submitting) return;
    this._kill();
    const token = ++this.roundEpoch; const generation = this.epoch;
    const addr = this.addr || await this.wallet.minerAddress();
    if (!this.running || token !== this.roundEpoch || generation !== this.epoch) return;
    this.addr = addr;
    const tpl = await this.chain.template(addr, 'Blokun · minerado na luz');
    if (!this.running || token !== this.roundEpoch || generation !== this.epoch) return;
    this.template = tpl; this.templateTip = this.chain.tipHex;
    this.h.onTemplate?.(tpl);
    const id = Symbol('round');
    this.roundId = id;
    const argon2 = tpl.header.version === BLOCK_VERSION_ARGON2 ? (this.chain.net.argon2 || { memoryKiB: 4096, time: 1, parallelism: 1 }) : null;
    for (let t = 0; t < this.threads; t++) {
      const w = new Worker(WORKER_URL);
      w.onmessage = async (e) => {
        if (this.roundId !== id) return;
        const m = e.data;
        if (m.type === 'rate') { this.rates.set(t, (m.hashes / m.ms) * 1000); this.h.onRate?.(this.hashrate, m.sample); }
        if (m.type === 'found') {
          this.roundId = null; this._kill();
          const header = new Uint8Array(m.header);
          const bytes = encodeBlock(decodeHeaderLite(header, tpl.header), tpl.txs);
          this.addr = null; this.submitting = true;
          let r; try { r = await this.chain.addBlock(bytes); } finally { this.submitting = false; }
          this.h.onFound?.(r, tpl);
          if (this.running) void this._round();
        }
        if (m.type === 'exhausted') this._round();
      };
      const hi = (crypto.getRandomValues(new Uint32Array(1))[0] & 0xffffff00) | t;
      w.postMessage({ cmd: 'start', header: tpl.headerBytes, target: targetBytes(tpl.target), hi, argon2 });
      this.workers.push(w);
    }
  }

  _kill() { for (const w of this.workers) w.terminate(); this.workers = []; this.rates.clear(); }

  stop() {
    this.running = false; this.roundId = null; this.epoch++; this.roundEpoch++;
    clearInterval(this.refresh);
    this._kill();
    this.h.onRate?.(0); this.h.onStop?.();
  }
}

/** Reaproveita o cabeçalho do molde trocando só o nonce achado pelo worker. */
function decodeHeaderLite(headerBytes, tplHeader) {
  return { ...tplHeader, nonce: headerBytes.slice(73, 81) };
}
