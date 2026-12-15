// Blokun — Assinatura de uso único baseada em hash (W-OTS+, Winternitz w=256).
//
// Por que não Lamport puro? Lamport sobre 256 bits gera assinaturas de ~8 KB, que
// pesariam demais em cada pagamento. Winternitz é a generalização de Lamport:
// troca tamanho por tempo de CPU. Com n=32 bytes e w=256 a assinatura fica em 1.120 bytes.
//
// Segurança: a única suposição é que SHA-256 é uma função de mão única.
// n = 32 bytes é o parâmetro do SLH-DSA/SPHINCS+-256 (nível 5 do NIST pós-quântico,
// ~256 bits clássicos / ~128 bits contra o algoritmo de Grover).
// A função de cadeia é "tweakable" (pubSeed + endereço da cadeia + passo), como no
// WOTS+/SPHINCS+, para evitar ataques multi-alvo.
//
// ATENÇÃO: cada chave assina UMA única vez. Assinar duas mensagens diferentes com a
// mesma chave vaza segredo. A carteira (wallet.js) impõe essa regra.
//
// Layout da assinatura (1.120 bytes): pubSeed(32) || sig_0 .. sig_33 (32 bytes cada)
// Endereço (32 bytes) = SHA-256("blokun/addr" || pubSeed || pk_0..pk_33)

import { chainWorkerCore } from './verify-pool.js';
import { concatBytes, u32be } from './bytes.js';
import { sha256, taggedHash } from './hash.js';

export const WOTS_N = 32;            // bytes por elemento de cadeia (nível 5)
export const WOTS_W = 256;           // base de Winternitz (1 byte por dígito)
export const WOTS_LEN1 = WOTS_N;     // 32 dígitos da mensagem
export const WOTS_LEN2 = 2;          // 2 dígitos de checksum (máx 32*255 = 8160)
export const WOTS_LEN = WOTS_LEN1 + WOTS_LEN2; // 34 cadeias
export const SIG_BYTES = WOTS_N + WOTS_LEN * WOTS_N; // 1.120
export const ADDR_BYTES = 32;

const MAX_STEP = WOTS_W - 1;

/** Entrada de F(pubSeed, cadeia, passo, x) = SHA-256(0x01 || pubSeed || cadeia || passo || x). */
function chainInput(pubSeed, chainIdx) {
  const buf = new Uint8Array(1 + WOTS_N + 2 + WOTS_N);
  buf[0] = 0x01;
  buf.set(pubSeed, 1);
  buf[1 + WOTS_N] = chainIdx;
  return buf;
}

function setStep(buf, step, x) {
  buf[2 + WOTS_N] = step;
  buf.set(x, 3 + WOTS_N);
}

async function runChain(x, start, steps, pubSeed, chainIdx) {
  const buf = chainInput(pubSeed, chainIdx);
  let v = x;
  for (let j = start; j < start + steps; j++) {
    setStep(buf, j, v);
    v = (await sha256(buf)).subarray(0, WOTS_N);
  }
  return v;
}

function verifyPublicChain(hash, x, start, pubSeed, chainIdx) {
  const buf = chainInput(pubSeed, chainIdx);
  let v = x;
  for (let j = start; j < MAX_STEP; j++) {
    setStep(buf, j, v);
    v = hash(buf).subarray(0, WOTS_N);
  }
  return v;
}

/** Converte o digest de 32 bytes em 34 dígitos base-256 (mensagem + checksum). */
export function baseW(digest) {
  if (digest.length !== WOTS_N) throw new Error(`Digest deve ter ${WOTS_N} bytes`);
  const d = Array.from(digest);
  let csum = 0;
  for (const b of d) csum += MAX_STEP - b;
  d.push((csum >> 8) & 255, csum & 255);
  return d;
}

/** Material de chave determinístico a partir da chave-mestra e do índice. */
async function keyMaterial(master, index) {
  const pubSeed = (await taggedHash('blokun/pubseed', master, u32be(index))).slice(0, WOTS_N);
  const sk = [];
  for (let i = 0; i < WOTS_LEN; i++) {
    sk.push((await taggedHash('blokun/sk', master, u32be(index), Uint8Array.of(i))).slice(0, WOTS_N));
  }
  return { pubSeed, sk };
}

export async function addressFromPk(pubSeed, pk) {
  return (await taggedHash('blokun/addr', pubSeed, ...pk)).slice(0, ADDR_BYTES);
}

/** Gera a chave pública (endereço) da chave de índice `index`. ~8.700 hashes. */
export async function wotsKeygen(master, index) {
  const { pubSeed, sk } = await keyMaterial(master, index);
  const pk = await Promise.all(sk.map((s, i) => runChain(s, 0, MAX_STEP, pubSeed, i)));
  const address = await addressFromPk(pubSeed, pk);
  return { index, pubSeed, address };
}

/** Assina um digest de 32 bytes. Retorna Uint8Array(1120). */
export async function wotsSign(master, index, digest) {
  const { pubSeed, sk } = await keyMaterial(master, index);
  const digits = baseW(digest);
  const parts = await Promise.all(sk.map((s, i) => runChain(s, 0, digits[i], pubSeed, i)));
  return concatBytes(pubSeed, ...parts);
}

let fastCore = null;

/** Deriva somente o endereço para buscas na carteira. As sementes ficam neste contexto. */
export async function wotsLookupAddress(master, index) {
  const { pubSeed, sk } = await keyMaterial(master, index);
  const material = concatBytes(pubSeed, ...sk);
  try {
    const flat = (fastCore ||= chainWorkerCore()).publicKey(material, new Uint8Array(WOTS_LEN));
    const pk = Array.from({ length: WOTS_LEN }, (_, i) => flat.subarray(i * WOTS_N, (i + 1) * WOTS_N));
    return addressFromPk(pubSeed, pk);
  } finally { material.fill(0); }
}

/** Recupera o endereço a partir da assinatura — se bater com o dono, a assinatura é válida. */
export async function wotsAddressFromSig(sig, digest) {
  if (sig.length !== SIG_BYTES) throw new Error('Assinatura com tamanho inválido');
  const pubSeed = sig.slice(0, WOTS_N);
  const digits = baseW(digest);
  // Checking public signatures needs thousands of tiny hashes. The browser build can
  // use its bundled SHA-256 here without dispatching each step to Web Crypto.
  const pool = globalThis.__blokunVerifyPool;
  if (pool && !pool.broken) {
    try {
      const flat = await pool.publicKey(sig, Uint8Array.from(digits));
      return addressFromPk(pubSeed, Array.from({ length: WOTS_LEN }, (_, i) => flat.subarray(i * WOTS_N, (i + 1) * WOTS_N)));
    } catch { /* worker caiu: confere aqui mesmo */ }
  }
  // Sem workers: o mesmo SHA-256 especializado, aqui mesmo (síncrono, ~4× mais rápido que o genérico).
  if (typeof globalThis.crypto !== 'undefined') {
    const flat = (fastCore ||= chainWorkerCore()).publicKey(sig, Uint8Array.from(digits));
    return addressFromPk(pubSeed, Array.from({ length: WOTS_LEN }, (_, i) => flat.subarray(i * WOTS_N, (i + 1) * WOTS_N)));
  }
  const bundledHash = globalThis.nobleSchnorr?.sha256;
  const pk = await Promise.all(
    digits.map((dg, i) => {
      const part = sig.slice(WOTS_N + i * WOTS_N, WOTS_N + (i + 1) * WOTS_N);
      return bundledHash ? verifyPublicChain(bundledHash, part, dg, pubSeed, i) : runChain(part, dg, MAX_STEP - dg, pubSeed, i);
    }),
  );
  return addressFromPk(pubSeed, pk);
}
