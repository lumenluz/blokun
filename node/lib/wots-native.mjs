// blokund · W-OTS+ with Node's native SHA-256.
//
// Byte-for-byte the same scheme as src/core/wots.js (the app). The app hashes through Web Crypto,
// which costs one promise per hash; here every hash is a synchronous native call, which makes key
// derivation and signing 20–50× faster. test/wots-native.test.mjs checks both implementations agree.

import { createHash, hash as oneShot } from 'node:crypto';
import { baseW, WOTS_LEN, WOTS_N, SIG_BYTES } from '../../src/core/wots.js';

const MAX_STEP = 255;
const sha = () => createHash('sha256');
const u32be = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

function keyMaterial(master, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index > 0xffffffff) throw new Error('key index out of range');
  const idx = u32be(index);
  const pubSeed = sha().update('blokun/pubseed').update(master).update(idx).digest().subarray(0, WOTS_N);
  const sk = [];
  for (let i = 0; i < WOTS_LEN; i++) sk.push(sha().update('blokun/sk').update(master).update(idx).update(Uint8Array.of(i)).digest().subarray(0, WOTS_N));
  return { pubSeed, sk };
}

/** Advances chain `chainIdx` from step `start` for `steps` steps. */
function chain(pubSeed, chainIdx, x, start, steps) {
  const buf = Buffer.alloc(1 + WOTS_N + 2 + WOTS_N);
  buf[0] = 0x01; buf.set(pubSeed, 1); buf[1 + WOTS_N] = chainIdx;
  let v = x;
  for (let j = start; j < start + steps; j++) {
    buf[2 + WOTS_N] = j;
    buf.set(v, 3 + WOTS_N);
    v = oneShot('sha256', buf, 'buffer');
  }
  return v;
}

function addressFromPk(pubSeed, pk) {
  const h = sha().update('blokun/addr').update(pubSeed);
  for (const p of pk) h.update(p);
  return new Uint8Array(h.digest().subarray(0, 32));
}

/** Address (32 bytes) of key `index` of `master`. */
export function deriveAddress(master, index) {
  const { pubSeed, sk } = keyMaterial(master, index);
  return addressFromPk(pubSeed, sk.map((s, i) => chain(pubSeed, i, s, 0, MAX_STEP)));
}

/** One-time signature of a 32-byte digest. Deterministic: same key + digest → same bytes. */
export function sign(master, index, digest) {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error('digest must be 32 bytes');
  const { pubSeed, sk } = keyMaterial(master, index);
  const digits = baseW(digest);
  const out = new Uint8Array(SIG_BYTES);
  out.set(pubSeed, 0);
  for (let i = 0; i < WOTS_LEN; i++) out.set(chain(pubSeed, i, sk[i], 0, digits[i]), WOTS_N + i * WOTS_N);
  return out;
}

/** Chain ends for a signature (what the verification pool computes): 34 × 32 bytes. */
export function publicKeyFromSig(sig, digits) {
  const pubSeed = sig.subarray(0, WOTS_N);
  const out = new Uint8Array(WOTS_LEN * WOTS_N);
  for (let i = 0; i < WOTS_LEN; i++) {
    const start = digits[i];
    out.set(chain(pubSeed, i, sig.subarray(WOTS_N + i * WOTS_N, WOTS_N * 2 + i * WOTS_N), start, MAX_STEP - start), i * WOTS_N);
  }
  return out;
}

/** Address proven by a signature over `digest` (verification). */
export function addressFromSig(sig, digest) {
  if (sig.length !== SIG_BYTES) throw new Error('bad signature length');
  const flat = publicKeyFromSig(sig, baseW(digest));
  const pk = Array.from({ length: WOTS_LEN }, (_, i) => flat.subarray(i * WOTS_N, (i + 1) * WOTS_N));
  return addressFromPk(sig.subarray(0, WOTS_N), pk);
}
