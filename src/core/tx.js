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
//
// Versões 2 (gasto de raiz), 3 (destravamento), 4 (devolução) e 5 (segundo depósito) e tipos 3, 4 e 5: proposta Endereço Raiz, docs/ENDERECO-RAIZ.md.
// Só são lidas quando a rede tem `raiz` nos parâmetros; nas outras, são recusadas aqui, na leitura.

import { concatBytes, u16be, readU16be, u32be, readU32be, u64be, readU64be, toHex, bytesEqual } from './bytes.js';
import { sha256, taggedHash } from './hash.js';
import { ADDR_BYTES, SIG_BYTES, wotsAddressFromSig } from './wots.js';
import { NET } from './params.js';
import { TIPOS_RAIZ, nivelDoTipo, folhaRaiz, raizDoCaminho, raizDaMultiprova, sighashRaiz } from './raiz.js';

export const TX_VERSION = 1;
export const ADDR_TYPE_WOTS = 1;
export const ADDR_TYPE_2FA = 2;
export const KNOWN_ADDR_TYPES = new Set([ADDR_TYPE_WOTS, ADDR_TYPE_2FA]);
export const MAX_SIGS_PER_INPUT = 2;
export const TX_VERSION_RAIZ = 2;
export const TX_VERSION_DESTRAVAR = 3;
export const TX_VERSION_DEVOLVER = 4;
export const TX_VERSION_SEGUNDO = 5;
// Tipo de cada entrada na versão 2.
const ENTRADA_SIMPLES = 1, ENTRADA_2FA = 2, ENTRADA_RAIZ = 3, ENTRADA_RAIZ_GRUPO = 4;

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

const no32 = (n) => { if (!(n instanceof Uint8Array) || n.length !== 32) throw new Error('Nó da raiz precisa de 32 bytes'); return n; };

/**
 * Endereço de devolução: para onde voltam as moedas de uso único se o pagamento nunca mais valer. Só tipos 1 e 2, que
 * não têm fila e por isso nunca enchem. Tipo 0 = o pagamento não traz.
 */
const encodeDevolucao = (d) => {
  if (!d) return Uint8Array.of(0);
  if (!KNOWN_ADDR_TYPES.has(d.type) || d.addr?.length !== ADDR_BYTES) throw new Error('Endereço de devolução inválido');
  return concatBytes(Uint8Array.of(d.type), d.addr);
};
function lerDevolucao(tipo, ler) {
  if (!tipo) return null;
  if (!KNOWN_ADDR_TYPES.has(tipo)) throw new Error('Endereço de devolução inválido');
  return { type: tipo, addr: ler(ADDR_BYTES) };
}

/** Versão 2. A forma do txid não leva assinaturas, nós nem grupos, e não distingue caminho de multiprova. */
function encodeTxRaiz(tx, withSigs) {
  if (!tx.inputs.length || tx.inputs.length > 255) throw new Error('Transação precisa de 1 a 255 entradas');
  const parts = [Uint8Array.of(TX_VERSION_RAIZ, tx.inputs.length)];
  for (const i of tx.inputs) {
    const sigs = sigsOf(i);
    if (i.chave === undefined) {
      if (sigs.length < 1 || sigs.length > MAX_SIGS_PER_INPUT) throw new Error('Entrada com número de assinaturas inválido');
      parts.push(Uint8Array.of(sigs.length === 2 ? ENTRADA_2FA : ENTRADA_SIMPLES), i.prevTxid, Uint8Array.of(i.prevIndex));
    } else {
      if (sigs.length !== 1) throw new Error('Entrada com número de assinaturas inválido');
      parts.push(Uint8Array.of(withSigs && !i.nos ? ENTRADA_RAIZ_GRUPO : ENTRADA_RAIZ), i.prevTxid, Uint8Array.of(i.prevIndex), u32be(i.chave));
      if (withSigs && i.nos) parts.push(Uint8Array.of(i.nos.length), ...i.nos.map(no32));
    }
    if (withSigs) parts.push(...sigs);
  }
  parts.push(encodeOutputsV1(tx.outputs), encodeDevolucao(tx.devolucao)); // a devolução entra no txid: todas as assinaturas a cobrem
  if (withSigs) {
    const grupos = tx.grupos ?? [];
    if (grupos.length > 255) throw new Error('Grupos demais');
    parts.push(Uint8Array.of(grupos.length));
    for (const g of grupos) parts.push(Uint8Array.of(g.tipo), g.addr, u16be(g.nos.length), ...g.nos.map(no32));
  }
  return concatBytes(...parts);
}

/**
 * Versão 3: uma moeda de raiz, a prova de que a chave dela já assinou outro gasto, e a moeda nova. Se o gasto antigo era
 * desta mesma moeda, vai junto o corpo dele (`morta`, a forma do txid), para a cadeia conferir que não vale mais.
 */
function encodeTxDestravar(tx, withSigs) {
  if (tx.inputs.length !== 1 || tx.outputs.length !== 1) throw new Error('Destravamento tem uma entrada e uma saída');
  const [i] = tx.inputs, p = i.prova;
  return concatBytes(Uint8Array.of(TX_VERSION_DESTRAVAR), i.prevTxid, Uint8Array.of(i.prevIndex), u32be(i.chave),
    p.txid, Uint8Array.of(p.indice), p.gastoTxid, Uint8Array.of(p.gastoIndice),
    ...(withSigs ? [p.sig, Uint8Array.of(p.nos.length), ...p.nos.map(no32), u16be(p.morta?.length ?? 0), p.morta ?? new Uint8Array(0)] : []),
    encodeOutputsV1(tx.outputs));
}

/**
 * Versão 4: leva ao endereço de devolução todas as moedas de uso único que sobraram de um pagamento morto. As entradas
 * vão como posições no corpo dele, com as assinaturas que ele já tinha: ninguém assina nada de novo.
 */
function encodeTxDevolver(tx, withSigs) {
  if (!tx.inputs.length || tx.inputs.length > 255 || tx.outputs.length !== 1) throw new Error('Devolução tem de 1 a 255 entradas e uma saída');
  return concatBytes(Uint8Array.of(TX_VERSION_DEVOLVER, tx.inputs.length),
    Uint8Array.from(tx.inputs, (e) => e.posicao), u16be(tx.morta.length), tx.morta, ...(withSigs ? tx.inputs.flatMap(sigsOf) : []),
    encodeOutputsV1(tx.outputs));
}

/**
 * Versão 5: outras moedas que chegaram a um endereço de uso único cuja chave já assinou um pagamento. Vão para a
 * devolução daquele pagamento. Uma assinatura, a que já existe, prova o dono de todas.
 */
function encodeTxSegundo(tx, withSigs) {
  if (!tx.inputs.length || tx.inputs.length > 255 || tx.outputs.length !== 1) throw new Error('Segundo depósito tem de 1 a 255 entradas e uma saída');
  return concatBytes(Uint8Array.of(TX_VERSION_SEGUNDO, tx.inputs.length),
    ...tx.inputs.map((e) => concatBytes(e.prevTxid, Uint8Array.of(e.prevIndex))),
    Uint8Array.of(tx.posicao), u16be(tx.morta.length), tx.morta, ...(withSigs ? tx.sigs : []),
    encodeOutputsV1(tx.outputs));
}

/**
 * Codifica. withSigs=false gera a forma usada no txid: tudo, menos assinaturas e nós de raiz.
 * O que a cadeia confere contra o saldo tem de estar no txid. Se ficar de fora, o mesmo bloco pode circular com dois
 * conteúdos, um válido e um inválido, e quem recebe o inválido primeiro recusa o bloco bom (tests/raiz-prova-trocada.test.mjs).
 */
export function encodeTx(tx, withSigs = true) {
  if (tx.version === TX_VERSION_RAIZ) return encodeTxRaiz(tx, withSigs);
  if (tx.version === TX_VERSION_DESTRAVAR) return encodeTxDestravar(tx, withSigs);
  if (tx.version === TX_VERSION_DEVOLVER) return encodeTxDevolver(tx, withSigs);
  if (tx.version === TX_VERSION_SEGUNDO) return encodeTxSegundo(tx, withSigs);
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

/** Usa alguma regra do Endereço Raiz (versão 2 a 5, ou saída para uma raiz)? */
export const usaRaiz = (tx) => (tx.version ?? TX_VERSION) !== TX_VERSION || tx.outputs.some((o) => TIPOS_RAIZ.has(o.type));

/** opts.raiz: lê os formatos do Endereço Raiz. O padrão segue a rede do app (hoje, desligado). */
export function decodeTx(u8, off = 0, { raiz = !!NET.raiz } = {}) {
  const start = off;
  const need = (n) => { if (off + n > u8.length) throw new Error('Transação truncada'); };
  need(2);
  const ver = u8[off++];
  if (raiz && ver >= TX_VERSION_RAIZ && ver <= TX_VERSION_SEGUNDO) return decodeTxNova(u8, start, ver);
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
    if (!KNOWN_ADDR_TYPES.has(type) && !(raiz && TIPOS_RAIZ.has(type))) throw new Error('Tipo de endereço desconhecido');
    tx.outputs.push({ value: readU64be(u8, off), type, addr: u8.slice(off + 9, off + OUT_BYTES) });
    off += OUT_BYTES;
  }
  return { tx, off, bytes: u8.slice(start, off) };
}

/** Lê a forma do txid de uma transação de versão 2: sem assinaturas, nós nem grupos. */
export function decodeCorpoRaiz(u8) {
  let off = 0;
  const ler = (n) => { if (off + n > u8.length) throw new Error('Transação truncada'); const b = u8.slice(off, off + n); off += n; return b; };
  const byte = () => ler(1)[0];
  if (byte() !== TX_VERSION_RAIZ) throw new Error('O pagamento antigo não é de versão 2');
  const inputs = Array.from({ length: byte() }, () => {
    const tipo = byte(), e = { prevTxid: ler(32), prevIndex: byte() };
    if (tipo < ENTRADA_SIMPLES || tipo > ENTRADA_RAIZ) throw new Error('Tipo de entrada desconhecido');
    return tipo === ENTRADA_RAIZ ? { ...e, chave: readU32be(ler(4), 0) } : { ...e, nSigs: tipo };
  });
  const outputs = Array.from({ length: byte() }, () => ({ value: readU64be(ler(8), 0), type: byte(), addr: ler(32) }));
  const devolucao = lerDevolucao(byte(), ler);
  if (!inputs.length || !outputs.length || off !== u8.length) throw new Error('Pagamento antigo malformado');
  return { inputs, outputs, devolucao };
}

function decodeTxNova(u8, start, ver) {
  let off = start + 1;
  const need = (n) => { if (off + n > u8.length) throw new Error('Transação truncada'); };
  const byte = () => { need(1); return u8[off++]; };
  const ler = (n) => { need(n); const b = u8.slice(off, off + n); off += n; return b; };
  const lerU32 = () => { need(4); const n = readU32be(u8, off); off += 4; return n; };
  const lerNos = (n) => { need(n * 32); return Array.from({ length: n }, () => ler(32)); };
  const caminho = () => { const n = byte(); if (n > 16) throw new Error('Caminho da raiz longo demais'); return lerNos(n); };
  const lerCorpo = () => {
    need(2);
    const n = readU16be(u8, off); off += 2;
    tx.morta = ler(n); tx.corpo = decodeCorpoRaiz(tx.morta);
  };
  const tx = { version: ver, coinbase: null, inputs: [], outputs: [] };
  if (ver === TX_VERSION_DESTRAVAR) {
    const e = { prevTxid: ler(32), prevIndex: byte(), chave: lerU32() };
    e.prova = { txid: ler(32), indice: byte(), gastoTxid: ler(32), gastoIndice: byte(), sig: ler(SIG_BYTES), nos: caminho() };
    need(2);
    const n = readU16be(u8, off); off += 2;
    e.prova.morta = n ? ler(n) : null;
    if (n) e.prova.corpo = decodeCorpoRaiz(e.prova.morta);
    e.sigs = []; // a prova não é uma assinatura desta transação
    tx.inputs.push(e);
  } else if (ver === TX_VERSION_DEVOLVER) {
    const n = byte(), posicoes = ler(n);
    if (!n) throw new Error('Transação sem entradas');
    lerCorpo();
    for (const [i, posicao] of posicoes.entries()) {
      const e = tx.corpo.inputs[posicao];
      // em ordem e sem repetir: a mesma devolução só se escreve de um jeito
      if (!e?.nSigs || (i && posicao <= posicoes[i - 1])) throw new Error('Entrada da devolução inválida');
      const sigs = Array.from({ length: e.nSigs }, () => ler(SIG_BYTES));
      tx.inputs.push({ prevTxid: e.prevTxid, prevIndex: e.prevIndex, posicao, sigs, sig: sigs[0] });
    }
  } else if (ver === TX_VERSION_SEGUNDO) {
    const n = byte(), referencia = (e) => toHex(e.prevTxid) + toHex(Uint8Array.of(e.prevIndex));
    if (!n) throw new Error('Transação sem entradas');
    for (let i = 0; i < n; i++) {
      const e = { prevTxid: ler(32), prevIndex: byte(), sigs: [] }; // a prova vale para todas: fica na transação
      // em ordem e sem repetir: o mesmo conjunto de moedas só se escreve de um jeito
      if (i && referencia(e) <= referencia(tx.inputs[i - 1])) throw new Error('Entradas do segundo depósito fora de ordem');
      tx.inputs.push(e);
    }
    tx.posicao = byte(); lerCorpo();
    const antiga = tx.corpo.inputs[tx.posicao], doPagamento = new Set(tx.corpo.inputs.map(referencia));
    if (!antiga?.nSigs) throw new Error('Prova do segundo depósito inválida');
    if (tx.inputs.some((e) => doPagamento.has(referencia(e)))) throw new Error('Moeda do próprio pagamento: só volta se ele nunca mais valer');
    tx.sigs = Array.from({ length: antiga.nSigs }, () => ler(SIG_BYTES));
  } else {
    const n = byte();
    if (!n) throw new Error('Transação sem entradas');
    for (let i = 0; i < n; i++) {
      const tipo = byte();
      if (tipo < ENTRADA_SIMPLES || tipo > ENTRADA_RAIZ_GRUPO) throw new Error('Tipo de entrada desconhecido');
      const e = { prevTxid: ler(32), prevIndex: byte() };
      if (tipo >= ENTRADA_RAIZ) { e.chave = lerU32(); e.nos = tipo === ENTRADA_RAIZ ? caminho() : null; }
      e.sigs = tipo === ENTRADA_2FA ? [ler(SIG_BYTES), ler(SIG_BYTES)] : [ler(SIG_BYTES)];
      e.sig = e.sigs[0];
      tx.inputs.push(e);
    }
  }
  const nOut = byte();
  if (!nOut) throw new Error('Transação sem saídas');
  if (ver !== TX_VERSION_RAIZ && nOut !== 1) throw new Error('Destravamento, devolução e segundo depósito têm uma saída');
  for (let i = 0; i < nOut; i++) {
    need(OUT_BYTES);
    const type = u8[off + 8];
    if (!KNOWN_ADDR_TYPES.has(type) && !TIPOS_RAIZ.has(type)) throw new Error('Tipo de endereço desconhecido');
    tx.outputs.push({ value: readU64be(u8, off), type, addr: u8.slice(off + 9, off + OUT_BYTES) });
    off += OUT_BYTES;
  }
  if (ver === TX_VERSION_RAIZ) {
    tx.devolucao = lerDevolucao(byte(), ler);
    tx.grupos = [];
    for (let n = byte(); n > 0; n--) {
      const tipo = byte();
      if (!TIPOS_RAIZ.has(tipo)) throw new Error('Tipo de raiz desconhecido');
      const addr = ler(32);
      need(2);
      const nNos = readU16be(u8, off); off += 2;
      tx.grupos.push({ tipo, addr, nos: lerNos(nNos) });
    }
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
export async function verifyTxSigs(tx, txid, prevAddrs, prevTypes = null) {
  if ((tx.version ?? TX_VERSION) !== TX_VERSION) return verifyTxRaiz(tx, txid, prevAddrs, prevTypes);
  // Uma moeda de raiz só sai pela versão 2 ou 3.
  if (prevTypes?.some((t) => TIPOS_RAIZ.has(t))) return 'tipo de entrada errado para uma moeda de raiz';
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

/** Confere cada entrada, em vários núcleos quando há. Devolve o motivo da recusa, ou null. */
async function conferirTodas(inputs, conferir) {
  let ok = [];
  if (globalThis.__blokunVerifyPool && !globalThis.__blokunVerifyPool.broken) ok = await Promise.all(inputs.map(conferir));
  else for (const [i, e] of inputs.entries()) {
    ok.push(await conferir(e, i));
    if (!ok[i]) break;
    if (i + 1 < inputs.length) await new Promise((resolve) => setTimeout(resolve, 0)); // não trava a tela
  }
  const ruim = ok.indexOf(false);
  return ruim < 0 ? null : `assinatura inválida na entrada ${ruim + 1}`;
}

/**
 * Assinaturas das versões 2 a 5. Não depende do ramo: prova que a chave informada na entrada pertence à raiz e
 * assinou. Se essa é a chave que a cadeia deu à moeda, quem confere é Chain._apply, na ordem dos blocos.
 */
async function verifyTxRaiz(tx, txid, prevAddrs, prevTypes) {
  if (!prevTypes) return 'faltam os tipos das moedas gastas';
  if (tx.version === TX_VERSION_DESTRAVAR) {
    const [e] = tx.inputs, tipo = prevTypes[0], p = e.prova;
    if (!TIPOS_RAIZ.has(tipo)) return 'tipo de entrada errado: só moeda de raiz pode ser destravada';
    const mesma = bytesEqual(p.gastoTxid, e.prevTxid) && p.gastoIndice === e.prevIndex;
    if (mesma && !p.morta) return 'a prova é um gasto desta mesma moeda, que ainda pode valer';
    if (!mesma && p.morta) return 'o corpo do pagamento antigo só vai quando ele gastava esta moeda';
    if (mesma) {
      const i = p.corpo.inputs[p.indice];
      if (!bytesEqual(await sha256(p.morta), p.txid) || !i || i.chave !== e.chave || i.prevIndex !== e.prevIndex || !bytesEqual(i.prevTxid, e.prevTxid)) return 'o pagamento antigo não é o que a chave assinou';
    }
    const wots = await wotsAddressFromSig(p.sig, await sighashRaiz(p.txid, p.indice, p.gastoTxid, p.gastoIndice, tipo, prevAddrs[0], e.chave));
    const r = await raizDoCaminho(await folhaRaiz(e.chave, wots), e.chave, p.nos, tipo);
    return r && bytesEqual(r, prevAddrs[0]) ? null : 'prova do destravamento inválida';
  }
  if (tx.version === TX_VERSION_DEVOLVER) {
    if (prevTypes.some((t) => TIPOS_RAIZ.has(t))) return 'tipo de entrada errado: só moeda de uso único volta pela devolução';
    // as assinaturas são as do pagamento antigo, na posição que a moeda tinha nele
    const antigo = await sha256(tx.morta);
    const conferir = async (e, i) => bytesEqual(await inputOwner(e, await sighash(antigo, e.posicao)), prevAddrs[i]);
    return conferirTodas(tx.inputs, conferir);
  }
  if (tx.version === TX_VERSION_SEGUNDO) {
    if (prevTypes.some((t) => TIPOS_RAIZ.has(t))) return 'tipo de entrada errado: moeda de raiz usa o destravamento';
    if (prevAddrs.some((a) => !bytesEqual(a, prevAddrs[0]))) return 'as moedas do segundo depósito precisam ser do mesmo endereço';
    const dono = await inputOwner(tx, await sighash(await sha256(tx.morta), tx.posicao));
    return bytesEqual(dono, prevAddrs[0]) ? null : 'prova do segundo depósito inválida';
  }
  const nome = (tipo, addr) => `${tipo}:${toHex(addr)}`;
  const grupos = new Map();
  for (const g of tx.grupos) {
    const k = nome(g.tipo, g.addr);
    if (grupos.has(k)) return 'multiprova repetida para a mesma raiz';
    grupos.set(k, { ...g, pares: [] });
  }
  for (const [i, e] of tx.inputs.entries()) {
    const deRaiz = TIPOS_RAIZ.has(prevTypes[i]);
    if (deRaiz !== (e.chave !== undefined)) return `tipo de entrada errado na entrada ${i + 1}`;
    if (!deRaiz) continue;
    if (e.chave >= 2 ** nivelDoTipo(prevTypes[i])) return `chave fora da raiz na entrada ${i + 1}`;
    if (!!e.nos === grupos.has(nome(prevTypes[i], prevAddrs[i]))) return `caminho e multiprova não combinam na entrada ${i + 1}`;
  }
  const conferir = async (e, i) => {
    if (e.chave === undefined) return bytesEqual(await inputOwner(e, await sighash(txid, i)), prevAddrs[i]);
    const wots = await wotsAddressFromSig(e.sigs[0], await sighashRaiz(txid, i, e.prevTxid, e.prevIndex, prevTypes[i], prevAddrs[i], e.chave));
    const folha = await folhaRaiz(e.chave, wots);
    if (!e.nos) { grupos.get(nome(prevTypes[i], prevAddrs[i])).pares.push({ indice: e.chave, folha }); return true; }
    const r = await raizDoCaminho(folha, e.chave, e.nos, prevTypes[i]);
    return !!r && bytesEqual(r, prevAddrs[i]);
  };
  const ruim = await conferirTodas(tx.inputs, conferir);
  if (ruim) return ruim;
  for (const g of grupos.values()) {
    const r = await raizDaMultiprova(g.pares, g.nos, g.tipo);
    if (!r || !bytesEqual(r, g.addr)) return 'multiprova não confere com a raiz';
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
