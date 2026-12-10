// Blokun — transações da cadeia Blokun (modelo UTXO, com troco).
//
// TX (big-endian):
//   versão u8 (=1) | nEntradas u8 | entradas | nSaídas u8 | saídas
//   entrada  = txid anterior(32) | índice u8 | nAssinaturas u8 (1 ou 2) | assinaturas W-OTS+ (1.120 cada)
//              1 assinatura: o endereço recuperado da assinatura tem de ser o dono da saída gasta.
//              2 assinaturas (2FA, dois aparelhos): H("blokun/addr2fa" ‖ endereço A ‖ endereço B) tem de ser o dono.
//   saída    = valor u64 (kostab) | tipo u8 | endereço(32)
//   tipo 1 = W-OTS+ simples. Tipos novos (2FA multisig, outra assinatura) entram sem quebrar o formato.
//   coinbase = nEntradas 0, seguido de altura u32 | tamanho u8 | texto livre (≤ 64 bytes)
//
// txid = SHA-256 da transação SEM as assinaturas: assinar não muda o id (sem maleabilidade).
// Cada entrada assina H("blokun/sighash/v1" ‖ txid ‖ índice da entrada) (32 bytes).

import { concatBytes, u32be, readU32be, u64be, readU64be, toHex, bytesEqual } from './bytes.js';
import { sha256, taggedHash } from './hash.js';
import { ADDR_BYTES, SIG_BYTES, wotsAddressFromSig } from './wots.js';

export const TX_VERSION = 1;
export const ADDR_TYPE_WOTS = 1;
export const ADDR_TYPE_2FA = 2;
export const KNOWN_ADDR_TYPES = new Set([ADDR_TYPE_WOTS, ADDR_TYPE_2FA]);
export const MAX_SIGS_PER_INPUT = 2;

/** Endereço 2FA: só gasta com a assinatura dos dois aparelhos (cada um com sua chave de uso único). */
export async function twoFactorAddress(addrA, addrB) {
  return (await taggedHash('blokun/addr2fa', addrA, addrB)).slice(0, ADDR_BYTES);
}
const sigsOf = (input) => input.sigs ?? [input.sig];
const OUT_BYTES = 8 + 1 + ADDR_BYTES;

function encodeOutputsV1(outputs) {
  if (!outputs.length || outputs.length > 255) throw new Error('Transação precisa de 1 a 255 saídas');
  return concatBytes(Uint8Array.of(outputs.length), ...outputs.map((o) => concatBytes(u64be(o.value), Uint8Array.of(o.type ?? ADDR_TYPE_WOTS), o.addr)));
}

/** Codifica. withSigs=false gera a forma usada no txid. */
export function encodeTx(tx, withSigs = true) {
  const parts = [Uint8Array.of(TX_VERSION)];
  if (tx.coinbase) {
    const extra = tx.coinbase.extra || new Uint8Array(0);
    if (extra.length > 64) throw new Error('Texto da coinbase longo demais');
    parts.push(Uint8Array.of(0), u32be(tx.coinbase.height), Uint8Array.of(extra.length), extra);
  } else {
    if (!tx.inputs.length || tx.inputs.length > 255) throw new Error('Transação precisa de 1 a 255 entradas');
    parts.push(Uint8Array.of(tx.inputs.length));
    for (const i of tx.inputs) {
      const sigs = sigsOf(i);
      if (sigs.length < 1 || sigs.length > MAX_SIGS_PER_INPUT) throw new Error('Entrada com número de assinaturas inválido');
      parts.push(i.prevTxid, Uint8Array.of(i.prevIndex, sigs.length), ...(withSigs ? sigs : []));
    }
  }
  parts.push(encodeOutputsV1(tx.outputs));
  return concatBytes(...parts);
}

export function decodeTx(u8, off = 0) {
  const start = off;
  const need = (n) => { if (off + n > u8.length) throw new Error('Transação truncada'); };
  need(2);
  const ver = u8[off++];
  if (ver !== TX_VERSION) throw new Error('Versão de transação desconhecida');
  const tx = { coinbase: null, inputs: [], outputs: [] };
  const nIn = u8[off++];
  if (nIn === 0) {
    need(5);
    const height = readU32be(u8, off); off += 4;
    const len = u8[off++];
    if (len > 64) throw new Error('Texto da coinbase longo demais');
    need(len);
    tx.coinbase = { height, extra: u8.slice(off, off + len) }; off += len;
  } else {
    for (let i = 0; i < nIn; i++) {
      need(34);
      const prevTxid = u8.slice(off, off + 32), prevIndex = u8[off + 32], nSigs = u8[off + 33];
      if (nSigs < 1 || nSigs > MAX_SIGS_PER_INPUT) throw new Error('Entrada com número de assinaturas inválido');
      off += 34;
      need(nSigs * SIG_BYTES);
      const sigs = [];
      for (let k = 0; k < nSigs; k++) { sigs.push(u8.slice(off, off + SIG_BYTES)); off += SIG_BYTES; }
      tx.inputs.push({ prevTxid, prevIndex, sigs, sig: sigs[0] });
    }
  }
  need(1);
  const nOut = u8[off++];
  if (!nOut) throw new Error('Transação sem saídas');
  for (let i = 0; i < nOut; i++) {
    need(OUT_BYTES);
    const type = u8[off + 8];
    if (!KNOWN_ADDR_TYPES.has(type)) throw new Error('Tipo de endereço desconhecido');
    tx.outputs.push({ value: readU64be(u8, off), type, addr: u8.slice(off + 9, off + OUT_BYTES) });
    off += OUT_BYTES;
  }
  return { tx, off, bytes: u8.slice(start, off) };
}

export async function txidOf(tx) {
  return sha256(encodeTx(tx, false));
}

export async function sighash(txid, inputIndex) {
  return taggedHash('blokun/sighash/v1', txid, Uint8Array.of(inputIndex));
}

export function outKey(txidHex, index) { return `${txidHex}:${index}`; }

/**
 * Confere as assinaturas de uma transação dado o endereço de cada saída gasta.
 * prevAddrs[i] = endereço (32 bytes) dono da saída que a entrada i gasta.
 */
/** Endereço que as assinaturas de uma entrada provam controlar. */
async function inputOwner(input, digest) {
  const sigs = sigsOf(input);
  if (sigs.length === 1) return wotsAddressFromSig(sigs[0], digest);
  const [a, b] = await Promise.all(sigs.map((sig) => wotsAddressFromSig(sig, digest)));
  return twoFactorAddress(a, b);
}

/**
 * Confere as assinaturas de uma transação dado o endereço de cada saída gasta.
 * prevAddrs[i] = endereço (32 bytes) dono da saída que a entrada i gasta.
 */
export async function verifyTxSigs(tx, txid, prevAddrs) {
  if (globalThis.__blokunVerifyPool && !globalThis.__blokunVerifyPool.broken) {
    // Vários núcleos: todas as entradas ao mesmo tempo.
    const addrs = await Promise.all(tx.inputs.map(async (inp, i) => inputOwner(inp, await sighash(txid, i))));
    const bad = addrs.findIndex((a, i) => !bytesEqual(a, prevAddrs[i]));
    return bad >= 0 ? `assinatura inválida na entrada ${bad + 1}` : null;
  }
  let lastYield = performance.now();
  for (let i = 0; i < tx.inputs.length; i++) {
    const addr = await inputOwner(tx.inputs[i], await sighash(txid, i));
    if (!bytesEqual(addr, prevAddrs[i])) return `assinatura inválida na entrada ${i + 1}`;
    if (i + 1 < tx.inputs.length && performance.now() - lastYield >= 32) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return null;
}

export function txSummary(tx) {
  return {
    coinbase: !!tx.coinbase,
    inputs: tx.inputs.map((i) => ({ prev: toHex(i.prevTxid), index: i.prevIndex })),
    outputs: tx.outputs.map((o) => ({ value: o.value, addr: toHex(o.addr) })),
    total: tx.outputs.reduce((s, o) => s + o.value, 0),
  };
}
