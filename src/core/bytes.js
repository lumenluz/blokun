// Blokun — utilitários de bytes (sem dependências).
// Tudo aqui é puro e funciona tanto no navegador quanto no Node 20+.

export const textEncoder = new TextEncoder();
export const textDecoder = new TextDecoder();

/** Concatena vários Uint8Array (ou arrays de números) num único Uint8Array. */
export function concatBytes(...parts) {
  const arrs = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
}

export function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

export function toHex(u8) {
  let s = '';
  for (const b of u8) s += b.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(hex) {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]*$/.test(clean) || clean.length % 2) throw new Error('Hex inválido');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

export function toBase64(u8) {
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(str) {
  const bin = atob(str.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Base32 RFC 4648 em minúsculas, sem padding — fácil de ditar por rádio.
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

export function base32Encode(u8) {
  let bits = 0, value = 0, out = '';
  for (const b of u8) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = str.trim().toLowerCase().replace(/[\s-]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error(`Caractere base32 inválido: "${ch}"`);
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Uint8Array.from(out);
}

// CRC-32 (IEEE 802.3) — detecta ruído no canal acústico/óptico.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(u8) {
  let c = 0xffffffff;
  for (const b of u8) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function u32be(n) {
  return Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

export function readU32be(u8, off = 0) {
  return ((u8[off] << 24) | (u8[off + 1] << 16) | (u8[off + 2] << 8) | u8[off + 3]) >>> 0;
}

export function u16be(n) {
  return Uint8Array.of((n >>> 8) & 255, n & 255);
}

export function readU16be(u8, off = 0) {
  return (u8[off] << 8) | u8[off + 1];
}

/** Conta bits zero à esquerda — usado na prova de trabalho. */
export function leadingZeroBits(u8) {
  let n = 0;
  for (const b of u8) {
    if (b === 0) { n += 8; continue; }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);

/** Inteiro sem sinal de 64 bits em big-endian com aritmética exata em BigInt. */
export function u64be(n) {
  const v = typeof n === 'bigint' ? n : (Number.isSafeInteger(n) ? BigInt(n) : -1n);
  if (v < 0n || v > 0xffffffffffffffffn) throw new Error('Valor u64 inválido');
  const hi = Number((v >> 32n) & 0xffffffffn), lo = Number(v & 0xffffffffn);
  return concatBytes(u32be(hi), u32be(lo));
}

export function readU64be(u8, off = 0) {
  const hi = BigInt(readU32be(u8, off));
  const lo = BigInt(readU32be(u8, off + 4));
  const v = (hi << 32n) | lo;
  if (v > MAX_SAFE_BIG) throw new Error('Valor u64 grande demais');
  return Number(v);
}

/** Bytes big-endian → BigInt. */
export function bytesToBig(u8) {
  let v = 0n;
  for (const b of u8) v = (v << 8n) | BigInt(b);
  return v;
}

export function bigToBytes(v, len) {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}
