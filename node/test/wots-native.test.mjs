// The native W-OTS+ must be byte-identical to the app's implementation (src/core/wots.js).
import assert from 'node:assert/strict';
import { installRuntime } from '../lib/runtime.mjs';
import { wotsKeygen, wotsLookupAddress, wotsSign, wotsAddressFromSig } from '../../src/core/wots.js';
import { deriveAddress, sign, addressFromSig } from '../lib/wots-native.mjs';
import { installVerifyPool } from '../lib/verify-pool.mjs';

installRuntime();
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const eq = (a, b) => assert.equal(Buffer.from(a).toString('hex'), Buffer.from(b).toString('hex'));

for (let t = 0; t < 12; t++) {
  const master = rnd(32);
  const index = t < 4 ? t : Math.floor(Math.random() * 0xffffffff);
  const digest = t === 0 ? new Uint8Array(32) : t === 1 ? new Uint8Array(32).fill(255) : rnd(32);
  const ref = await wotsKeygen(master, index);
  eq(deriveAddress(master, index), ref.address);
  eq(deriveAddress(master, index), await wotsLookupAddress(master, index));
  const s = sign(master, index, digest);
  eq(s, await wotsSign(master, index, digest));
  eq(addressFromSig(s, digest), ref.address);
  eq(await wotsAddressFromSig(s, digest), ref.address);
  const other = rnd(32);
  assert.notEqual(Buffer.from(addressFromSig(s, other)).toString('hex'), Buffer.from(ref.address).toString('hex'));
}
// Verification through the worker pool gives the same answers as the main thread.
const pool = installVerifyPool(2);
const master = rnd(32), digest = rnd(32);
const s = sign(master, 7, digest);
eq(await wotsAddressFromSig(s, digest), deriveAddress(master, 7));
assert.notEqual(Buffer.from(await wotsAddressFromSig(s, rnd(32))).toString('hex'), Buffer.from(deriveAddress(master, 7)).toString('hex'));
await pool.close();
console.log('wots-native: 12 vectors identical to src/core/wots.js · worker pool agrees');
// The keypool worker derivation matches too.
const { DerivePool } = await import('../lib/derive-pool.mjs');
const dp = new DerivePool(2);
const m2 = rnd(32);
const got = await dp.derive(m2, 100, 9);
for (let i = 0; i < 9; i++) assert.equal(got[i], Buffer.from(deriveAddress(m2, 100 + i)).toString('hex'));
await dp.close();
console.log('derive-pool: worker derivation identical');
