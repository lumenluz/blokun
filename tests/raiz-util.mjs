// Apoio aos testes do consenso do Endereço Raiz: monta blocos e transações à mão, sobre qualquer pai.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { encodeBlock, encodeHeader, hashMeetsTarget, compactToTarget, merkleRoot } from '../src/core/block.js';
import { encodeTx, txidOf, sighash, decodeTx } from '../src/core/tx.js';
import { wotsKeygen, wotsSign } from '../src/core/wots.js';
import { sighashRaiz, multiprova, SINAL_RAIZ, taxaDestravar } from '../src/core/raiz.js';
import { toHex, fromHex, textEncoder } from '../src/core/bytes.js';

export const COIN = 100_000_000;
export const NET = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 4, genesisTime: 1_700_000_000, coinbaseMaturity: 3, raiz: { inicio: 1, janela: 4, limiar: 4 } };
export const ATIVA_EM = 1 + 2 * 4;
export const nova = async (net = NET) => new Chain(memoryChainStore(), { net, clock: () => 2_100_000_000 }).init();
const mestra = createHash('sha256').update('blokun/testes/raiz').digest();
const chaves = new Map();
/** Chave de uso único i, do tipo 1. */
export async function chave(i) { if (!chaves.has(i)) chaves.set(i, { i, addr: (await wotsKeygen(mestra, i)).address }); return chaves.get(i); }

let serie = 0;
/** Bloco sobre `pai` (entrada da cadeia; padrão: a ponta). txs em bytes. cb = saídas da coinbase. */
export async function bloco(c, { pai = c.tip, txs = [], cb, taxas = 0, texto = SINAL_RAIZ } = {}) {
  const height = pai.height + 1;
  const saidas = cb ?? [{ value: blockReward(height, c.net) + taxas, addr: new Uint8Array(32).fill(1) }];
  const coinbase = { coinbase: { height, extra: textEncoder.encode(`${texto}${serie++}`) }, inputs: [], outputs: saidas };
  const ids = [await txidOf(coinbase)];
  for (const b of txs) ids.push(await txidOf(decodeTx(b, 0, { raiz: true }).tx));
  const header = { prev: pai.hash, merkle: await merkleRoot(ids), time: pai.header.time + c.net.blockTime, bits: c.nextBits(pai), nonce: new Uint8Array(8) };
  const alvo = compactToTarget(header.bits);
  for (let n = 0; ; n++) {
    new DataView(header.nonce.buffer).setUint32(4, n);
    if (hashMeetsTarget(new Uint8Array(createHash('sha256').update(encodeHeader(header)).digest()), alvo)) break;
  }
  return { bytes: encodeBlock(header, [encodeTx(coinbase), ...txs]), cbId: toHex(ids[0]) };
}
export async function minerar(c, op = {}) {
  const b = await bloco(c, op);
  const r = await c.addBlock(b.bytes);
  return { ...r, cbId: b.cbId, bytes: b.bytes, entry: c.entries.get(r.hex) };
}
export async function vazios(c, n) { for (let i = 0; i < n; i++) { const r = await minerar(c); assert.equal(r.status, 'aceito', r.reason); } }

/** Moeda de tipo 1 da chave i, paga pela coinbase e já madura. */
export async function moedaSimples(c, i) {
  const k = await chave(i);
  const r = await minerar(c, { cb: [{ value: 50 * COIN, addr: k.addr }] });
  assert.equal(r.status, 'aceito', r.reason);
  return { txid: r.cbId, idx: 0, value: 50 * COIN, k };
}
const mapaDeEntrada = (g) => ({ prevTxid: fromHex(g.txid), prevIndex: g.idx });

/** Transação v1: gasta moedas de tipo 1. */
export async function pagar(gastos, outputs) {
  const tx = { coinbase: null, inputs: gastos.map((g) => ({ ...mapaDeEntrada(g), sig: new Uint8Array(1120) })), outputs };
  const id = await txidOf(tx);
  for (const [n, g] of gastos.entries()) tx.inputs[n].sig = await wotsSign(mestra, g.k.i, await sighash(id, n));
  return { bytes: encodeTx(tx), tx, id: toHex(id) };
}

/** Transação v2. gastos: moeda simples ({k}) ou de raiz ({raiz, chave}). multi: caminhos num grupo por raiz. */
export async function gastarRaiz(gastos, outputs, { multi = false, devolucao = null, mexer, codificar = true } = {}) {
  const tx = { version: 2, coinbase: null, inputs: [], outputs, devolucao, grupos: [] };
  for (const g of gastos) {
    tx.inputs.push(g.raiz ? { ...mapaDeEntrada(g), chave: g.chave, nos: multi ? null : g.raiz.caminho(g.chave), sigs: [new Uint8Array(1120)] } : { ...mapaDeEntrada(g), sigs: [new Uint8Array(1120)] });
  }
  if (multi) for (const r of new Set(gastos.filter((g) => g.raiz).map((g) => g.raiz))) tx.grupos.push({ tipo: r.tipo, addr: r.endereco, nos: multiprova(r, gastos.filter((g) => g.raiz === r).map((g) => g.chave)) });
  const id = await txidOf(tx);
  for (const [n, g] of gastos.entries()) {
    tx.inputs[n].sigs = [g.raiz ? await wotsSign(g.raiz.mestra, g.chave, await sighashRaiz(id, n, fromHex(g.txid), g.idx, g.raiz.tipo, g.raiz.endereco, g.chave)) : await wotsSign(mestra, g.k.i, await sighash(id, n))];
  }
  mexer?.(tx);
  return { tx, id: toHex(id), bytes: codificar ? encodeTx(tx) : null };
}

/** Transação v3: destrava `moeda` com a assinatura que a chave dela já fez em `orfa` (transação v2 que saiu da cadeia). */
export async function destravar(moeda, orfa, n = 0, mexer) {
  const e = orfa.tx.inputs[n], r = moeda.raiz;
  // o gasto antigo era desta mesma moeda: vai junto o corpo dele, para a cadeia ver que não vale mais
  const morta = toHex(e.prevTxid) === moeda.txid && e.prevIndex === moeda.idx ? encodeTx(orfa.tx, false) : null;
  const tx = {
    version: 3, coinbase: null,
    inputs: [{ ...mapaDeEntrada(moeda), chave: moeda.chave, prova: { txid: fromHex(orfa.id), indice: n, gastoTxid: e.prevTxid, gastoIndice: e.prevIndex, sig: e.sigs[0], nos: r.caminho(moeda.chave), morta } }],
    outputs: [{ value: moeda.value - taxaDestravar(moeda.value), type: r.tipo, addr: r.endereco }],
  };
  mexer?.(tx);
  return { tx, bytes: encodeTx(tx), id: toHex(await txidOf(tx)) };
}

/** Transação v4: devolve as moedas de uso único `moedas` (na ordem do pagamento morto) ao endereço que ele trazia. */
export async function devolver(morto, moedas, mexer) {
  const posicao = (m) => morto.tx.inputs.findIndex((e) => toHex(e.prevTxid) === m.txid && e.prevIndex === m.idx), soma = moedas.reduce((s, m) => s + m.value, 0);
  const tx = { version: 4, coinbase: null, morta: encodeTx(morto.tx, false), inputs: moedas.map((m) => ({ ...mapaDeEntrada(m), posicao: posicao(m), sigs: morto.tx.inputs[posicao(m)].sigs })), outputs: [{ value: soma - taxaDestravar(soma), ...(morto.tx.devolucao ?? { type: 1, addr: new Uint8Array(32) }) }] };
  mexer?.(tx);
  return { tx, bytes: encodeTx(tx), id: toHex(await txidOf(tx)) };
}

/** Transação v5: outras `moedas` do endereço que assinou a entrada `posicao` do pagamento `T` vão para a devolução dele. */
export async function segundoDeposito(T, posicao, moedas, mexer) {
  const soma = moedas.reduce((s, m) => s + m.value, 0), ref = (m) => m.txid + m.idx.toString(16).padStart(2, '0');
  const tx = { version: 5, coinbase: null, morta: encodeTx(T.tx, false), posicao, sigs: T.tx.inputs[posicao].sigs, inputs: [...moedas].sort((a, b) => (ref(a) < ref(b) ? -1 : 1)).map(mapaDeEntrada), outputs: [{ value: soma - taxaDestravar(soma), ...(T.tx.devolucao ?? { type: 1, addr: new Uint8Array(32) }) }] };
  mexer?.(tx);
  return { tx, bytes: encodeTx(tx), id: toHex(await txidOf(tx)) };
}

export const saidaRaiz = (r, value) => ({ value, type: r.tipo, addr: r.endereco });
/** Moedas de uma raiz no saldo da cadeia, por número de chave. */
export const moedasDaRaiz = (c, r) => [...c.utxo].filter(([, u]) => u.type === r.tipo && u.addrHex === toHex(r.endereco))
  .map(([k, u]) => ({ txid: k.split(':')[0], idx: +k.split(':')[1], value: u.value, chave: u.chave, height: u.height, raiz: r })).sort((a, b) => a.chave - b.chave);

export const resumo = (c) => {
  const h = createHash('sha256');
  for (const [k, u] of [...c.utxo].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}|${u.value}|${u.addrHex}|${u.height}|${u.coinbase}|${u.type}|${u.chave}\n`);
  for (const [k, f] of [...c.raizes].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}=${f.comum},${f.coinbase};`);
  h.update(`#${c.mined}#${c.tipHex}#${c.best.join(',')}|${[...c.mempool.keys()].sort()}`);
  for (const [k, e] of [...c.entries].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}:${e.status}:${e.invalidReason ?? ''};`);
  return h.digest('hex');
};
export const soma = (c) => [...c.utxo.values()].reduce((s, u) => s + u.value, 0);
