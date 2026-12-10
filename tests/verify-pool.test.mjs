// Blokun — o SHA-256 dos workers (conferência em vários núcleos) dá o mesmo resultado que o caminho normal.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chainWorkerCore } from '../src/core/verify-pool.js';
import { wotsKeygen, wotsSign, wotsAddressFromSig, baseW, addressFromPk, WOTS_N, WOTS_LEN } from '../src/core/wots.js';

const core = chainWorkerCore();
for (let k = 0; k < 50; k++) {
  const m = crypto.getRandomValues(new Uint8Array(67));
  core.block.set(m, 0);
  assert.equal(Buffer.from(core.hash67()).toString('hex'), createHash('sha256').update(m).digest('hex'));
}
const master = crypto.getRandomValues(new Uint8Array(32));
for (let i = 0; i < 4; i++) {
  const key = await wotsKeygen(master, i);
  const digest = crypto.getRandomValues(new Uint8Array(32));
  const sig = await wotsSign(master, i, digest);
  const flat = core.publicKey(sig, Uint8Array.from(baseW(digest)));
  const pk = Array.from({ length: WOTS_LEN }, (_, j) => flat.subarray(j * WOTS_N, (j + 1) * WOTS_N));
  const viaWorker = await addressFromPk(sig.slice(0, WOTS_N), pk);
  assert.deepEqual(viaWorker, key.address);
  assert.deepEqual(await wotsAddressFromSig(sig, digest), key.address);
  const bad = sig.slice(); bad[100] ^= 1;
  const flatBad = core.publicKey(bad, Uint8Array.from(baseW(digest)));
  assert.notDeepEqual(await addressFromPk(bad.slice(0, WOTS_N), Array.from({ length: WOTS_LEN }, (_, j) => flatBad.subarray(j * WOTS_N, (j + 1) * WOTS_N))), key.address);
}
console.log('✓ SHA-256 dos workers bate com o padrão (50 casos) e confere assinaturas W-OTS+ igual ao caminho normal');
