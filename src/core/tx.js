// Blokun — transações da cadeia Blokun (modelo UTXO, com troco, caução offline e prova de fraude SLASH).
//
// TX v1 (big-endian, compatível com Fase 1):
//   versão u8 (=1) | nEntradas u8 | entradas | nSaídas u8 | saídas
//   entrada  = txid anterior(32) | índice u8 | assinatura W-OTS+(304)
//   saída    = valor u64 (kostab) | endereço(20)
//   coinbase = nEntradas 0, seguido de altura u32 | tamanho u8 | texto livre (≤ 64 bytes)
//
// TX v2 (Fase 2 — Caução Offline 1x + Confisco Automático SLASH):
//   versão u8 (=2) | tipo u8 (1 = normal/caução, 2 = SLASH)
//   tipo 1: nEntradas u8 | entradas | nSaídas u8 | saídas tipadas (outType 0 = normal, 1 = caução [unlockHeight u32 | guardAddr 20])
//   tipo 2 (SLASH): bondTxid(32) | bondIndex u8 | txidA(32) | idxA u8 | sigA(304) | txidB(32) | idxB u8 | sigB(304) | nSaídas u8 | saídas normais
//
// txid = SHA-256 da transação SEM as assinaturas: assinar não muda o id (sem maleabilidade).
// Cada entrada assina H("blokun/sighash/v1" ‖ txid ‖ índice da entrada), truncado em 16 bytes.

import { concatBytes, u32be, readU32be, u64be, readU64be, toHex, fromHex, bytesEqual } from './bytes.js';
import { sha256, taggedHash } from './hash.js';
import { ADDR_BYTES, SIG_BYTES, wotsAddressFromSig } from './wots.js';

export const TX_VERSION = 1;
export const TX_VERSION_V2 = 2;
const IN_BYTES = 32 + 1 + SIG_BYTES;
const OUT_BYTES = 8 + ADDR_BYTES;
const BOND_EXTRA_BYTES = 4 + ADDR_BYTES;

function encodeOutputsV1(outputs) {
  if (!outputs.length || outputs.length > 255) throw new Error('Transação precisa de 1 a 255 saídas');
  return concatBytes(Uint8Array.of(outputs.length), ...outputs.map((o) => concatBytes(u64be(o.value), o.addr)));
}

function encodeOutputsV2(outputs) {
  if (!outputs.length || outputs.length > 255) throw new Error('Transação precisa de 1 a 255 saídas');
  return concatBytes(Uint8Array.of(outputs.length), ...outputs.map((o) => {
    if (o.bond) {
      return concatBytes(Uint8Array.of(1), u64be(o.value), o.addr, u32be(o.bond.unlockHeight), o.bond.guardAddr);
    }
    return concatBytes(Uint8Array.of(0), u64be(o.value), o.addr);
  }));
}

/** Codifica. withSigs=false gera a forma usada no txid. */
export function encodeTx(tx, withSigs = true) {
  const isV2 = !!tx.slash || tx.outputs?.some((o) => !!o.bond);
  if (!isV2) {
    const parts = [Uint8Array.of(TX_VERSION)];
    if (tx.coinbase) {
      const extra = tx.coinbase.extra || new Uint8Array(0);
      if (extra.length > 64) throw new Error('Texto da coinbase longo demais');
      parts.push(Uint8Array.of(0), u32be(tx.coinbase.height), Uint8Array.of(extra.length), extra);
    } else {
      if (!tx.inputs.length || tx.inputs.length > 255) throw new Error('Transação precisa de 1 a 255 entradas');
      parts.push(Uint8Array.of(tx.inputs.length));
      for (const i of tx.inputs) parts.push(i.prevTxid, Uint8Array.of(i.prevIndex), withSigs ? i.sig : new Uint8Array(0));
    }
    parts.push(encodeOutputsV1(tx.outputs));
    return concatBytes(...parts);
  }
  if (tx.slash) {
    const s = tx.slash;
    const parts = [
      Uint8Array.of(TX_VERSION_V2, 2),
      s.bondTxid, Uint8Array.of(s.bondIndex),
      s.txidA, Uint8Array.of(s.inputIndexA), withSigs ? s.sigA : new Uint8Array(0),
      s.txidB, Uint8Array.of(s.inputIndexB), withSigs ? s.sigB : new Uint8Array(0),
      encodeOutputsV1(tx.outputs),
    ];
    return concatBytes(...parts);
  }
  if (!tx.inputs.length || tx.inputs.length > 255) throw new Error('Transação precisa de 1 a 255 entradas');
  const parts = [Uint8Array.of(TX_VERSION_V2, 1), Uint8Array.of(tx.inputs.length)];
  for (const i of tx.inputs) parts.push(i.prevTxid, Uint8Array.of(i.prevIndex), withSigs ? i.sig : new Uint8Array(0));
  parts.push(encodeOutputsV2(tx.outputs));
  return concatBytes(...parts);
}

export function decodeTx(u8, off = 0) {
  const start = off;
  const need = (n) => { if (off + n > u8.length) throw new Error('Transação truncada'); };
  need(2);
  const ver = u8[off++];
  if (ver !== TX_VERSION && ver !== TX_VERSION_V2) throw new Error('Versão de transação desconhecida');
  const tx = { coinbase: null, slash: null, inputs: [], outputs: [] };
  if (ver === TX_VERSION) {
    const nIn = u8[off++];
    if (nIn === 0) {
      need(5);
      const height = readU32be(u8, off); off += 4;
      const len = u8[off++];
      need(len);
      tx.coinbase = { height, extra: u8.slice(off, off + len) }; off += len;
    } else {
      for (let i = 0; i < nIn; i++) {
        need(IN_BYTES);
        tx.inputs.push({ prevTxid: u8.slice(off, off + 32), prevIndex: u8[off + 32], sig: u8.slice(off + 33, off + IN_BYTES) });
        off += IN_BYTES;
      }
    }
    need(1);
    const nOut = u8[off++];
    if (!nOut) throw new Error('Transação sem saídas');
    for (let i = 0; i < nOut; i++) {
      need(OUT_BYTES);
      tx.outputs.push({ value: readU64be(u8, off), addr: u8.slice(off + 8, off + OUT_BYTES) });
      off += OUT_BYTES;
    }
    return { tx, off, bytes: u8.slice(start, off) };
  }
  const txType = u8[off++];
  if (txType === 1) {
    need(1);
    const nIn = u8[off++];
    if (!nIn) throw new Error('Transação v2 sem entradas');
    for (let i = 0; i < nIn; i++) {
      need(IN_BYTES);
      tx.inputs.push({ prevTxid: u8.slice(off, off + 32), prevIndex: u8[off + 32], sig: u8.slice(off + 33, off + IN_BYTES) });
      off += IN_BYTES;
    }
    need(1);
    const nOut = u8[off++];
    if (!nOut) throw new Error('Transação sem saídas');
    for (let i = 0; i < nOut; i++) {
      need(1 + OUT_BYTES);
      const outType = u8[off++];
      const value = readU64be(u8, off);
      const addr = u8.slice(off + 8, off + OUT_BYTES);
      off += OUT_BYTES;
      if (outType === 0) {
        tx.outputs.push({ value, addr });
      } else if (outType === 1) {
        need(BOND_EXTRA_BYTES);
        const unlockHeight = readU32be(u8, off);
        const guardAddr = u8.slice(off + 4, off + BOND_EXTRA_BYTES);
        off += BOND_EXTRA_BYTES;
        tx.outputs.push({ value, addr, bond: { unlockHeight, guardAddr } });
      } else {
        throw new Error('Tipo de saída desconhecido');
      }
    }
    return { tx, off, bytes: u8.slice(start, off) };
  }
  if (txType === 2) {
    need(32 + 1 + (32 + 1 + SIG_BYTES) * 2);
    const bondTxid = u8.slice(off, off + 32); off += 32;
    const bondIndex = u8[off++];
    const txidA = u8.slice(off, off + 32); off += 32;
    const inputIndexA = u8[off++];
    const sigA = u8.slice(off, off + SIG_BYTES); off += SIG_BYTES;
    const txidB = u8.slice(off, off + 32); off += 32;
    const inputIndexB = u8[off++];
    const sigB = u8.slice(off, off + SIG_BYTES); off += SIG_BYTES;
    tx.slash = { bondTxid, bondIndex, txidA, inputIndexA, sigA, txidB, inputIndexB, sigB };
    need(1);
    const nOut = u8[off++];
    if (!nOut) throw new Error('Transação SLASH sem saídas');
    for (let i = 0; i < nOut; i++) {
      need(OUT_BYTES);
      tx.outputs.push({ value: readU64be(u8, off), addr: u8.slice(off + 8, off + OUT_BYTES) });
      off += OUT_BYTES;
    }
    return { tx, off, bytes: u8.slice(start, off) };
  }
  throw new Error('Tipo de transação v2 desconhecido');
}

export async function txidOf(tx) {
  return sha256(encodeTx(tx, false));
}

export async function sighash(txid, inputIndex) {
  return (await taggedHash('blokun/sighash/v1', txid, Uint8Array.of(inputIndex))).slice(0, 16);
}

export function outKey(txidHex, index) { return `${txidHex}:${index}`; }

/**
 * Confere as assinaturas de uma transação dado o endereço de cada saída gasta.
 * prevAddrs[i] = endereço (20 bytes) dono da saída que a entrada i gasta.
 */
export async function verifyTxSigs(tx, txid, prevAddrs) {
  let lastYield = performance.now();
  for (let i = 0; i < tx.inputs.length; i++) {
    const addr = await wotsAddressFromSig(tx.inputs[i].sig, await sighash(txid, i));
    if (!bytesEqual(addr, prevAddrs[i])) return `assinatura inválida na entrada ${i + 1}`;
    if (i + 1 < tx.inputs.length && performance.now() - lastYield >= 32) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return null;
}

/**
 * Confere uma prova de fraude SLASH: duas assinaturas W-OTS+ distintas e válidas
 * para o mesmo endereço protegido pela caução (`guardAddr`).
 */
export async function verifySlash(tx, guardAddr) {
  const s = tx.slash;
  if (!s) return 'transação não é uma prova de fraude';
  if (bytesEqual(s.txidA, s.txidB) && s.inputIndexA === s.inputIndexB) {
    return 'prova de fraude precisa de duas assinaturas distintas';
  }
  const addrA = await wotsAddressFromSig(s.sigA, await sighash(s.txidA, s.inputIndexA));
  if (!bytesEqual(addrA, guardAddr)) return 'primeira assinatura da prova de fraude não pertence à caução';
  const addrB = await wotsAddressFromSig(s.sigB, await sighash(s.txidB, s.inputIndexB));
  if (!bytesEqual(addrB, guardAddr)) return 'segunda assinatura da prova de fraude não pertence à caução';
  return null;
}

/**
 * Monta uma transação SLASH pronta para transmissão a partir de duas transações
 * assinadas conflitantes que gastam a mesma chave W-OTS+ coberta por uma caução.
 */
export async function buildSlashTx({ bondTxidHex, bondIndex, bondValue, txBytesA, inputIndexA = 0, txBytesB, inputIndexB = 0, victimAddr, fee = 0 }) {
  if (!Number.isSafeInteger(bondValue) || bondValue <= 0 || !Number.isSafeInteger(fee) || fee < 0 || fee >= bondValue) {
    throw new Error('Valor ou taxa inválida para SLASH');
  }
  const decA = decodeTx(txBytesA);
  const decB = decodeTx(txBytesB);
  const inpA = decA.tx.inputs[inputIndexA];
  const inpB = decB.tx.inputs[inputIndexB];
  if (!inpA || !inpB) throw new Error('Índice de entrada inexistente na prova de fraude');
  const txidA = await txidOf(decA.tx);
  const txidB = await txidOf(decB.tx);
  const tx = {
    coinbase: null,
    slash: {
      bondTxid: fromHex(bondTxidHex),
      bondIndex,
      txidA,
      inputIndexA,
      sigA: inpA.sig,
      txidB,
      inputIndexB,
      sigB: inpB.sig,
    },
    inputs: [],
    outputs: [{ value: bondValue - fee, addr: victimAddr }],
  };
  const bytes = encodeTx(tx);
  const txidHex = toHex(await txidOf(tx));
  return { tx, bytes, txidHex };
}

export function txSummary(tx) {
  return {
    coinbase: !!tx.coinbase,
    slash: !!tx.slash,
    inputs: tx.inputs.map((i) => ({ prev: toHex(i.prevTxid), index: i.prevIndex })),
    outputs: tx.outputs.map((o) => ({ value: o.value, addr: toHex(o.addr), bond: o.bond ? { unlockHeight: o.bond.unlockHeight, guardAddr: toHex(o.bond.guardAddr) } : null })),
    total: tx.outputs.reduce((s, o) => s + o.value, 0),
  };
}
