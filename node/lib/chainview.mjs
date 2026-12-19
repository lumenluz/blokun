// blokund · read-only helpers over the consensus Chain (src/core/chain.js).
//
// The Chain object keeps every valid block (including blocks of stale branches), the UTXO set of
// the best chain, the mempool and an index txid → height of the best chain. These helpers derive
// RPC-friendly views from that state without changing it.

import { toHex } from '../../src/core/bytes.js';
import { outKey } from '../../src/core/tx.js';
import { compactToTarget, workOf } from '../../src/core/block.js';

/** Map that records every output address ever added (blocks and mempool), in O(1) per insert. */
export class OutputAddressMap extends Map {
  constructor(entries) {
    super();
    this.addresses = new Set();
    if (entries) for (const [k, v] of entries) this.set(k, v);
  }
  set(txidHex, outputs) {
    if (Array.isArray(outputs)) for (const o of outputs) if (o?.addr) this.addresses.add(toHex(o.addr));
    return super.set(txidHex, outputs);
  }
}

/** Installs the address tracking map on a Chain instance (call before chain.init()). */
export function trackOutputAddresses(chain) {
  chain.allOutputs = new OutputAddressMap(chain.allOutputs);
  return chain.allOutputs.addresses;
}

export function confirmations(chain, height) {
  return height == null ? 0 : chain.height - height + 1;
}

/** Location of a transaction: best chain, mempool, or null. */
export function locateTx(chain, txidHex) {
  const height = chain.txLoc?.get(txidHex);
  if (height !== undefined) {
    const entry = chain.entryAt(height);
    const index = entry.txs.findIndex((t) => t.txidHex === txidHex);
    if (index >= 0) return { where: 'block', height, entry, index, t: entry.txs[index] };
  }
  const m = chain.mempool?.get(txidHex);
  if (m) return { where: 'mempool', t: m, time: Math.floor(m.t / 1000) };
  return null;
}

/** Previous output spent by an input, from any block or mempool transaction the node has seen. */
export function prevOutput(chain, input) {
  return chain.allOutputs.get(toHex(input.prevTxid))?.[input.prevIndex] ?? null;
}

export function difficulty(net, target) {
  // Expected Argon2id (or SHA-256 on regtest) attempts per block, as a plain number.
  return Number(workOf(target));
}

export function chainWork(entry) {
  return entry.work.toString(16).padStart(64, '0');
}

/** Height of the last common block between an arbitrary block entry and the best chain. */
export function forkPoint(chain, entry) {
  let e = entry;
  while (e && chain.best[e.height] !== e.hex) e = e.prevHex ? chain.entries.get(e.prevHex) : null;
  return e;
}

export function isOnBestChain(chain, entry) {
  return !!entry && chain.best[entry.height] === entry.hex;
}

export function spentInMempool(chain) {
  return chain._mempoolSpent();
}

export { outKey, compactToTarget };
