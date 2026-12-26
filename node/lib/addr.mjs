// blokund · address text format, network-aware.
//
// Same encoding as src/core/address.js (the app), but the network is a parameter instead of a
// process-wide global, and the address type is returned (type 2 = two-device 2FA address).
//   <hrp> + base32( type(1) || address(32) || checksum(4) )
//   checksum = SHA-256("blokun/addrcheck/v2" || hrp || type || address)[0..4]

import { createHash } from 'node:crypto';
import { base32Encode, base32Decode, toHex } from '../../src/core/bytes.js';
import { ADDR_TYPE_WOTS, ADDR_TYPE_2FA } from '../../src/core/tx.js';
import { TIPOS_RAIZ } from '../../src/core/raiz.js';

export const ADDRESS_TYPES = { [ADDR_TYPE_WOTS]: 'wots', [ADDR_TYPE_2FA]: 'wots-2of2', 3: 'fixed-1024', 4: 'fixed-4096', 5: 'fixed-65536' };
/** Fixed address (Root Address proposal): one address, many payments. */
export const isFixed = (type) => TIPOS_RAIZ.has(type);
/** Fixed types exist only on a network whose parameters carry the proposal. Today no public network does. */
const known = (net, type) => !!ADDRESS_TYPES[type] && (!isFixed(type) || !!net.raiz);

function checksum(net, type, addr) {
  return createHash('sha256').update('blokun/addrcheck/v2').update(net.hrp).update(Uint8Array.of(type)).update(addr).digest().subarray(0, 4);
}

export function encodeAddress(net, addr, type = ADDR_TYPE_WOTS) {
  if (!(addr instanceof Uint8Array) || addr.length !== 32) throw new Error('address must be 32 bytes');
  if (!known(net, type)) throw new Error('unknown address type');
  const raw = new Uint8Array(37);
  raw[0] = type; raw.set(addr, 1); raw.set(checksum(net, type, addr), 33);
  return net.hrp + base32Encode(raw);
}

/**
 * Parses and validates an address. Returns null (never throws) when invalid, with `error`.
 * Like bech32, all-lowercase or all-uppercase is accepted and mixed case is rejected.
 * `text` in the result is always the canonical lowercase form.
 */
export function decodeAddress(net, input) {
  if (typeof input !== 'string') return { error: 'address must be a string' };
  if (input !== input.trim()) return { error: 'address has surrounding whitespace' };
  const lower = input.toLowerCase();
  if (input !== lower && input !== input.toUpperCase()) return { error: 'mixed-case address' };
  const text = lower;
  if (!text.startsWith(net.hrp)) return { error: `address must start with ${net.hrp} on ${net.name}` };
  const body = text.slice(net.hrp.length);
  if (!/^[a-z2-7]+$/.test(body)) return { error: 'invalid base32 characters' };
  let raw;
  try { raw = base32Decode(body); } catch { return { error: 'invalid base32' }; }
  if (raw.length !== 37) return { error: 'invalid address length' };
  const type = raw[0];
  const addr = raw.slice(1, 33);
  const expect = checksum(net, type, addr);
  for (let i = 0; i < 4; i++) if (expect[i] !== raw[33 + i]) return { error: 'checksum mismatch' };
  if (!known(net, type)) return { error: 'unsupported address type' };
  // Canonical form only: re-encoding must give back exactly the same text.
  if (encodeAddress(net, addr, type) !== text) return { error: 'non-canonical encoding' };
  return { type, addr, hex: toHex(addr), text };
}
