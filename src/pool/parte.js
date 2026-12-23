// Pool Blokun — formato da parte (share) e compromisso "BKP1" (docs/POOL.md, "Estrutura de uma parte").
// Uma parte = cabeçalho do bloco candidato + coinbase completa + ramo de Merkle da coinbase + meta da parte.
// A coinbase traz no campo extra "BKP1" ‖ SHA-256(meta): a prova de trabalho do cabeçalho cobre a meta,
// então ninguém troca o endereço de pagamento (ou qualquer campo da meta) depois de minerar.

import { concatBytes, bytesEqual, u16be, u32be, readU16be, readU32be, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { HEADER_BYTES, decodeHeader } from '../core/block.js';
import { decodeTx, KNOWN_ADDR_TYPES } from '../core/tx.js';
import { SINAL_RAIZ } from '../core/raiz.js';

export const PARTE_VERSAO = 1;
export const META_VERSAO = 2;            // v2: a meta traz a raiz da lista de endereços do minerador
export const LISTA_VERSAO = 1;
export const LISTA_MAX = 255;
export const MAX_TIOS = 3;
export const MAX_RAMO = 16;               // 2^16 transações por bloco: bem acima do possível
export const MARCA = textEncoder.encode('BKP1');
export const EXTRA_BYTES = MARCA.length + 32; // 36 (cabe nos 64 da coinbase)

// ---------- meta ----------

// ---------- lista de endereços do minerador ----------
// Cada endereço do Blokun só gasta uma vez. A janela de 6 h paga as mesmas partes em vários blocos seguidos,
// então a parte não aponta um endereço: aponta a RAIZ (SHA-256) de uma lista de endereços do minerador,
// publicada uma vez. Cada bloco paga no primeiro endereço da lista que ainda não recebeu nada.
// Formato: versão (1) | n (1) | n × (tipo 1 + endereço 32)

export function encodeLista(enderecos) {
  if (!enderecos.length || enderecos.length > LISTA_MAX) throw new Error('Lista precisa ter de 1 a 255 endereços');
  const vistos = new Set();
  for (const e of enderecos) {
    if (!(e.addr instanceof Uint8Array) || e.addr.length !== 32 || !KNOWN_ADDR_TYPES.has(e.tipo)) throw new Error('Lista: endereço inválido');
    const k = e.tipo + ':' + e.addr.join(',');
    if (vistos.has(k)) throw new Error('Lista: endereço repetido');
    vistos.add(k);
  }
  return concatBytes(Uint8Array.of(LISTA_VERSAO, enderecos.length), ...enderecos.map((e) => concatBytes(Uint8Array.of(e.tipo), e.addr)));
}

// Lista de raízes (docs/ENDERECO-RAIZ.md, seção 10): versão (2) | 2 | tipo 5 + principal (32) | tipo 5 + reserva (32).
// A mesma raiz recebe milhares de vezes, então a lista não esgota em poucos blocos.
export const LISTA_RAIZES_VERSAO = 2;
export const TIPO_RAIZ_POOL = 5; // 65.536 chaves

export function encodeListaRaizes(principal, reserva) {
  for (const e of [principal, reserva]) {
    if (e?.tipo !== TIPO_RAIZ_POOL) throw new Error('Lista de raízes: a pool só aceita raiz de 65.536');
    if (!(e.addr instanceof Uint8Array) || e.addr.length !== 32) throw new Error('Lista de raízes: endereço inválido');
  }
  if (bytesEqual(principal.addr, reserva.addr)) throw new Error('Lista de raízes: raiz repetida');
  return concatBytes(Uint8Array.of(LISTA_RAIZES_VERSAO, 2, TIPO_RAIZ_POOL), principal.addr, Uint8Array.of(TIPO_RAIZ_POOL), reserva.addr);
}

/** opts.raiz: a rede conhece o Endereço Raiz (nos parâmetros dela). */
export function decodeLista(u8, { raiz = false } = {}) {
  if (raiz && u8[0] === LISTA_RAIZES_VERSAO) {
    if (u8.length !== 68 || u8[1] !== 2) throw new Error('Lista com tamanho errado');
    const par = [0, 1].map((i) => ({ tipo: u8[2 + 33 * i], addr: u8.slice(3 + 33 * i, 35 + 33 * i), raiz: true }));
    encodeListaRaizes(...par); // mesmas conferências
    return par;
  }
  if (u8.length < 2 || u8[0] !== LISTA_VERSAO) throw new Error('Lista: versão desconhecida');
  const n = u8[1];
  if (!n || u8.length !== 2 + 33 * n) throw new Error('Lista com tamanho errado');
  const out = [];
  for (let i = 0; i < n; i++) out.push({ tipo: u8[2 + 33 * i], addr: u8.slice(3 + 33 * i, 2 + 33 * (i + 1)) });
  encodeLista(out); // mesmas conferências (repetidos, tipos)
  return out;
}

export async function raizDaLista(bytes) { return sha256(bytes); }

// ---------- meta ----------

/** meta: { anterior: Uint8Array(32), altura: number, raiz: Uint8Array(32), bits: number, tios: Uint8Array(32)[] } */
export function encodeMeta(m) {
  if (!(m.anterior instanceof Uint8Array) || m.anterior.length !== 32) throw new Error('Meta: parte anterior precisa ter 32 bytes');
  if (!Number.isInteger(m.altura) || m.altura < 0 || m.altura > 0xffffffff) throw new Error('Meta: altura inválida');
  if (!(m.raiz instanceof Uint8Array) || m.raiz.length !== 32) throw new Error('Meta: raiz da lista precisa ter 32 bytes');
  if (!Number.isInteger(m.bits) || m.bits <= 0 || m.bits > 0xffffffff) throw new Error('Meta: alvo inválido');
  const tios = m.tios || [];
  if (tios.length > MAX_TIOS) throw new Error('Meta: tios demais');
  for (const t of tios) if (!(t instanceof Uint8Array) || t.length !== 32) throw new Error('Meta: tio precisa ter 32 bytes');
  return concatBytes(Uint8Array.of(META_VERSAO), m.anterior, u32be(m.altura), m.raiz, u32be(m.bits), Uint8Array.of(tios.length), ...tios);
}

export function decodeMeta(u8) {
  const fixo = 1 + 32 + 4 + 32 + 4 + 1; // 74
  if (u8.length < fixo) throw new Error('Meta truncada');
  if (u8[0] !== META_VERSAO) throw new Error('Versão de meta desconhecida');
  const n = u8[73];
  if (n > MAX_TIOS) throw new Error('Meta: tios demais');
  if (u8.length !== fixo + 32 * n) throw new Error('Meta com tamanho errado');
  const tios = [];
  for (let i = 0; i < n; i++) tios.push(u8.slice(fixo + 32 * i, fixo + 32 * (i + 1)));
  const m = {
    anterior: u8.slice(1, 33),
    altura: readU32be(u8, 33),
    raiz: u8.slice(37, 69),
    bits: readU32be(u8, 69),
    tios,
  };
  if (m.bits === 0) throw new Error('Meta inválida');
  return m;
}

export async function hashMeta(m) { return sha256(encodeMeta(m)); }

/** Campo extra da coinbase de uma parte: "BKP1" ‖ SHA-256(meta). */
/** sinal: regra 3 (regra.js), o texto do Endereço Raiz vai depois do compromisso. */
export async function extraDaParte(m, sinal = false) { return concatBytes(MARCA, await hashMeta(m), sinal ? textEncoder.encode(SINAL_RAIZ) : new Uint8Array(0)); }

// ---------- ramo de Merkle da coinbase (posição 0) ----------

/** Irmãos da coinbase em cada nível, na mesma regra de merkleRoot (ímpar repete o último). */
export async function ramoDaCoinbase(txids) {
  if (!txids.length) throw new Error('Bloco sem transações');
  const ramo = [];
  let camada = txids;
  while (camada.length > 1) {
    ramo.push(camada[1]);
    const prox = [];
    for (let i = 0; i < camada.length; i += 2) prox.push(await sha256(concatBytes(camada[i], camada[i + 1] || camada[i])));
    camada = prox;
  }
  return ramo;
}

export async function raizPeloRamo(txidCoinbase, ramo) {
  let h = txidCoinbase;
  for (const irmao of ramo) h = await sha256(concatBytes(h, irmao));
  return h;
}

// ---------- pacote da parte ----------
// versão (1) | cabeçalho (81) | tam. coinbase (2) + coinbase | nº do ramo (1) + 32×n | tam. meta (2) + meta

export function encodeParte({ cabecalho, coinbase, ramo, meta }) {
  if (!(cabecalho instanceof Uint8Array) || cabecalho.length !== HEADER_BYTES) throw new Error('Cabeçalho precisa ter 81 bytes');
  if (!(coinbase instanceof Uint8Array) || coinbase.length === 0 || coinbase.length > 0xffff) throw new Error('Coinbase inválida');
  if (ramo.length > MAX_RAMO) throw new Error('Ramo de Merkle longo demais');
  for (const r of ramo) if (!(r instanceof Uint8Array) || r.length !== 32) throw new Error('Ramo de Merkle inválido');
  const mb = encodeMeta(meta);
  return concatBytes(Uint8Array.of(PARTE_VERSAO), cabecalho, u16be(coinbase.length), coinbase, Uint8Array.of(ramo.length), ...ramo, u16be(mb.length), mb);
}

export function decodeParte(u8) {
  let off = 0;
  const need = (n) => { if (off + n > u8.length) throw new Error('Parte truncada'); };
  need(1);
  if (u8[off++] !== PARTE_VERSAO) throw new Error('Versão de parte desconhecida');
  need(HEADER_BYTES);
  const cabecalho = u8.slice(off, off + HEADER_BYTES); off += HEADER_BYTES;
  need(2);
  const lc = readU16be(u8, off); off += 2;
  need(lc);
  const coinbase = u8.slice(off, off + lc); off += lc;
  need(1);
  const nr = u8[off++];
  if (nr > MAX_RAMO) throw new Error('Ramo de Merkle longo demais');
  need(32 * nr);
  const ramo = [];
  for (let i = 0; i < nr; i++) { ramo.push(u8.slice(off, off + 32)); off += 32; }
  need(2);
  const lm = readU16be(u8, off); off += 2;
  need(lm);
  const meta = decodeMeta(u8.slice(off, off + lm)); off += lm;
  if (off !== u8.length) throw new Error('Bytes sobrando na parte');
  return { cabecalho, coinbase, ramo, meta };
}

/**
 * Confere a estrutura de uma parte (regras 3 e 5 do POOL.md):
 *  - a coinbase é uma coinbase válida, sem bytes sobrando;
 *  - o extra da coinbase é exatamente "BKP1" ‖ SHA-256(meta);
 *  - a raiz de Merkle do cabeçalho confere com a coinbase + ramo.
 * Prova de trabalho, alvo e divisão da coinbase são conferidos em outras partes do código.
 * Retorna { header, tx (coinbase decodificada), txid }.
 */
export async function conferirEstrutura(p, { raiz = false, sinaliza = () => false } = {}) {
  const header = decodeHeader(p.cabecalho);
  const { tx, off } = decodeTx(p.coinbase, 0, { raiz });
  if (off !== p.coinbase.length) throw new Error('Bytes sobrando na coinbase');
  if (!tx.coinbase) throw new Error('A primeira transação da parte não é coinbase');
  const esperado = await extraDaParte(p.meta, sinaliza(tx.coinbase.height));
  if (!bytesEqual(tx.coinbase.extra, esperado)) throw new Error('Compromisso BKP1 não confere com a meta');
  const txid = await sha256(p.coinbase); // coinbase não tem assinaturas: txid = SHA-256 dos bytes
  if (!bytesEqual(await raizPeloRamo(txid, p.ramo), header.merkle)) throw new Error('Raiz de Merkle não confere');
  return { header, tx, txid };
}
