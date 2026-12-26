// Blokun — blocos da cadeia Blokun.
//
// CABEÇALHO (81 bytes): versão u8 | anterior(32) | raiz das transações(32) | tempo u32 | alvo compacto u32 | nonce(8)
// hash do bloco = SHA-256(cabeçalho). Válido se, lido como número, for ≤ alvo.
// BLOCO: cabeçalho | nTx u16 | (tamanho u16 | transação) × nTx

import { concatBytes, u32be, readU32be, u16be, readU16be, bytesToBig, bigToBytes, toHex } from './bytes.js';
import { sha256 } from './hash.js';
import { encodeTx, decodeTx } from './tx.js';
import { argon2id } from '../vendor/noble-argon2.js';

export const HEADER_BYTES = 81;
export const BLOCK_VERSION = 1;

export function encodeHeader(h) {
  return concatBytes(Uint8Array.of(h.version ?? BLOCK_VERSION), h.prev, h.merkle, u32be(h.time), u32be(h.bits), h.nonce);
}

export function decodeHeader(u8, off = 0) {
  if (u8.length < off + HEADER_BYTES) throw new Error('Cabeçalho truncado');
  return {
    version: u8[off],
    prev: u8.slice(off + 1, off + 33),
    merkle: u8.slice(off + 33, off + 65),
    time: readU32be(u8, off + 65),
    bits: readU32be(u8, off + 69),
    nonce: u8.slice(off + 73, off + 81),
  };
}


export async function headerHash(headerBytes) {
  return sha256(headerBytes);
}

/** Hash de Prova de Trabalho: SHA-256 (v1) ou Argon2id memory-hard (v2 / Fase 3). */
export function encodeBlock(header, txs) {
  const parts = [encodeHeader(header), u16be(txs.length)];
  for (const t of txs) {
    const b = t instanceof Uint8Array ? t : encodeTx(t);
    parts.push(u16be(b.length), b);
  }
  return concatBytes(...parts);
}

export function decodeBlock(u8, opts) {
  const header = decodeHeader(u8, 0);
  let off = HEADER_BYTES;
  const n = readU16be(u8, off); off += 2;
  const txs = [];
  for (let i = 0; i < n; i++) {
    const len = readU16be(u8, off); off += 2;
    const { tx, off: end } = decodeTx(u8, off, opts);
    if (end - off !== len) throw new Error('Tamanho de transação não confere');
    txs.push({ tx, bytes: u8.slice(off, end) });
    off = end;
  }
  if (off !== u8.length) throw new Error('Bytes sobrando no bloco');
  return { header, txs };
}

/** Raiz de Merkle dos txids (pares com SHA-256; o último se repete quando ímpar). */
export async function merkleRoot(txids) {
  if (!txids.length) return new Uint8Array(32);
  let layer = txids;
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += 2) next.push(await sha256(concatBytes(layer[i], layer[i + 1] || layer[i])));
    layer = next;
  }
  return layer[0];
}

// ---------- alvo compacto (mesmo formato "nBits" do Bitcoin) ----------

export function compactToTarget(bits) {
  const exp = bits >>> 24;
  const mant = BigInt(bits & 0x007fffff);
  return exp <= 3 ? mant >> BigInt(8 * (3 - exp)) : mant << BigInt(8 * (exp - 3));
}

export function targetToCompact(target) {
  if (target <= 0n) return 0;
  let size = Math.ceil(target.toString(16).length / 2);
  let mant = size <= 3 ? Number(target << BigInt(8 * (3 - size))) : Number(target >> BigInt(8 * (size - 3)));
  if (mant & 0x00800000) { mant >>>= 8; size += 1; }
  return ((size << 24) | mant) >>> 0;
}

/** Trabalho esperado para achar um hash ≤ alvo. */
export function workOf(target) {
  return (1n << 256n) / (target + 1n);
}

/**
 * Prova de trabalho do cabeçalho. A identidade do bloco continua sendo SHA-256(cabeçalho);
 * a prova é Argon2id (usa memória: máquinas de minerar Bitcoin não aceleram).
 */
export const POW_SALT = new TextEncoder().encode('blokun/pow/v1');
export async function powHash(headerBytes, net) {
  const pow = net?.pow;
  if (pow?.algo === 'argon2id') {
    return argon2id(headerBytes, POW_SALT, { t: pow.time, m: pow.memoryKiB, p: pow.parallelism, dkLen: 32 });
  }
  return headerHash(headerBytes);
}

export function hashMeetsTarget(hash, target) {
  return bytesToBig(hash) <= target;
}

export function targetBytes(target) { return bigToBytes(target, 32); }

/** Zeros à esquerda equivalentes de um alvo (para mostrar a dificuldade de forma simples). */
export function targetZeroBits(target) {
  return 256 - target.toString(2).length;
}

export { toHex };
