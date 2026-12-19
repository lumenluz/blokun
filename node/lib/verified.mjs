// Record of the blocks this node has fully validated itself (signatures included), so a restart does not verify
// every signature again (docs/STORAGE-MEASUREMENTS.md: ≈ 6.3 ms per signature, ≈ 20 h for a year of full blocks).
//
// blocks/verified.json lists, for each block of the best chain, its hash and the SHA-256 of its exact bytes. At
// load, a block is trusted only if its hash is listed AND its bytes hash to the recorded value; anything else
// (a block not listed, bit rot, an edited file) is verified in full, exactly as before. Proof of work, merkle root,
// coinbase, amounts and every other rule are still checked at load; only the signature check is skipped.
// The record is written by this node only, after it validated the blocks; -reverify ignores it.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeFileAtomic } from './storage.mjs';

const FORMAT = 'blokun-verified-v1';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);

export class VerifiedBlocks {
  constructor(file, netId, { ignore = false, log = () => {} } = {}) {
    this.file = file;
    this.netId = netId;
    this.log = log;
    this.known = new Map(); // hex → digest of bytes
    this.stats = { trusted: 0, mismatch: 0, unknown: 0 };
    this.savedTip = null;
    if (ignore || !existsSync(file)) return;
    try {
      const r = JSON.parse(readFileSync(file, 'utf8'));
      if (r.format !== FORMAT || r.network !== netId || !r.blocks || typeof r.blocks !== 'object') throw new Error('unknown format');
      for (const [hex, d] of Object.entries(r.blocks)) if (/^[0-9a-f]{64}$/.test(hex) && /^[0-9a-f]{32}$/.test(d)) this.known.set(hex, d);
    } catch (e) { log('warn', `${file}: ${e.message}; every block will be verified`); this.known.clear(); }
  }

  /** Chain.assumeValid: true only for a listed block whose bytes are exactly the ones validated. */
  check(hex, bytes) {
    const d = this.known.get(hex);
    if (!d) { this.stats.unknown++; return false; }
    if (digest(bytes) !== d) { this.stats.mismatch++; return false; }
    this.stats.trusted++;
    return true;
  }

  /** Writes the record for the current best chain (every block in it passed full validation in this process). */
  save(chain) {
    if (this.savedTip === chain.tipHex) return false;
    const blocks = {};
    for (let h = 1; h < chain.best.length; h++) {
      const hex = chain.best[h];
      const e = chain.entries.get(hex);
      if (!e?.bytes || e.status !== 'valid') continue;
      let d = this.known.get(hex);
      if (!d) { d = digest(e.bytes); this.known.set(hex, d); }
      blocks[hex] = d;
    }
    writeFileAtomic(this.file, JSON.stringify({ format: FORMAT, network: this.netId, height: chain.height, tip: chain.tipHex, blocks }), 0o600);
    this.savedTip = chain.tipHex;
    return true;
  }
}
