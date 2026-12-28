import { SINAL_RAIZ } from '../core/raiz.js';
import { toHex, fromHex, toBase64, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { KIND_BLOCK, SCAN_PUBLICATION_WINDOW } from '../transport/nostr.js';

const HEX_32 = /^[0-9a-f]{64}$/;
const HEX_64 = /^[0-9a-f]{128}$/;
const CLOSE_PUBLICATIONS = 60;

export async function scanPublicationKeys(events, blocks, networkId, signal) {
  const byHash = new Map(blocks.map(block => [block.hex, block]));
  const earliest = new Map();
  const contents = new Map();
  const verified = new Set();
  const schnorr = globalThis.nobleSchnorr?.schnorr;
  if (!schnorr) return new Map();

  for (const event of events) {
    if (signal?.aborted) return new Map();
    if (event?.kind !== KIND_BLOCK || !Array.isArray(event.tags)
      || typeof event.id !== 'string' || !HEX_32.test(event.id) || verified.has(event.id)
      || typeof event.pubkey !== 'string' || !HEX_32.test(event.pubkey)
      || typeof event.sig !== 'string' || !HEX_64.test(event.sig)) continue;
    const tag = name => event.tags.find(t => Array.isArray(t) && t[0] === name)?.[1];
    const block = byHash.get(tag('x'));
    if (!block || tag('t') !== networkId || tag('h') !== String(block.height)
      || !Number.isSafeInteger(event.created_at) || Math.abs(event.created_at - block.header.time) > SCAN_PUBLICATION_WINDOW) continue;
    if (!contents.has(block.hex)) contents.set(block.hex, toBase64(block.bytes));
    if (event.content !== contents.get(block.hex)) continue;

    const serial = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]);
    const hash = await sha256(textEncoder.encode(serial));
    try {
      if (toHex(hash) !== event.id || !await schnorr.verify(fromHex(event.sig), hash, fromHex(event.pubkey))) continue;
    } catch { continue; }
    verified.add(event.id);
    if (!earliest.has(block.hex)) earliest.set(block.hex, new Map());
    const keys = earliest.get(block.hex);
    keys.set(event.pubkey, Math.min(event.created_at, keys.get(event.pubkey) ?? Infinity));
  }

  const result = new Map();
  for (const [hash, keys] of earliest) {
    const [first, second] = [...keys.entries()].sort((a, b) => a[1] - b[1]);
    if (!second || second[1] - first[1] > CLOSE_PUBLICATIONS) result.set(hash, first[0]);
  }
  return result;
}

export function scanReplacedBlocks(chain, previous) {
  if (!previous || chain.best[previous.height] === previous.hex) return 0;
  let ancestor = previous;
  while (ancestor && chain.best[ancestor.height] !== ancestor.hex) ancestor = chain.entries.get(ancestor.prevHex);
  return ancestor ? previous.height - ancestor.height : 0;
}

export function scanDelayedPayments(chain, now = Date.now()) {
  const threshold = chain.net.blockTime * 2 * 1000;
  let count = 0;
  for (const payment of chain.mempool.values()) if (now - payment.t >= threshold) count++;
  return count;
}

/** Assinatura que o minerador escreve na recompensa do bloco (texto livre; "BKP1…" = pool oficial). */
export function scanBlockSignature(block, inteira = false) {
  const x = block?.txs?.[0]?.tx?.coinbase?.extra;
  if (!x || !x.length) return '—';
  if (x[0] === 66 && x[1] === 75 && x[2] === 80 && x[3] === 49) return 'Pool Blokun';
  const t = Array.from(x, (c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : '')).join('').replaceAll(SINAL_RAIZ, '').trim(); // o sinal da ativação não diz quem minerou
  return t ? (t.length > 16 && !inteira ? t.slice(0, 15) + '…' : t) : '—';
}
