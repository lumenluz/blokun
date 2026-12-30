// Blokun — carteira de chaves da cadeia Blokun.
//
// Guarda a semente e as chaves de uso único (W-OTS+). Cada saída recebida mora num endereço
// novo; cada troco vai para outro endereço novo. Uma chave NUNCA assina duas mensagens
// diferentes: a carteira marca a chave como usada antes de assinar e só reassina a mesma
// transação (reenvio), nunca outra.
// O saldo NÃO fica guardado aqui: ele é lido da cadeia (UTXO) a cada momento.

import { toHex, fromHex, toBase64, fromBase64, concatBytes, u64be } from './bytes.js';
import { sha256, taggedHash } from './hash.js';
import { TIPOS_RAIZ, MATURIDADE_RAIZ, MIN_RAIZ_NOS, inicioFilaCoinbase, NIVEL_GUARDADO, nivelDoTipo, abrirRaiz, folhaRaiz, marcasDaRaiz, mestreDaRaiz, multiprova, sighashRaiz, taxaDestravar } from './raiz.js';
import { montarRaiz, motoresEmWorkers } from './raiz-criar.js';
import { generateSeed, seedToPhrase, phraseToSeed, deriveMaster } from './seed.js';
import { wotsKeygen, wotsAddressFromSig, wotsLookupAddress, wotsSign, SIG_BYTES } from './wots.js';
import { decodeCorpoRaiz, decodeTx, encodeTx, txidOf, sighash, outKey } from './tx.js';
import { NET } from './params.js';
import { addressFromText, addressToText } from './address.js';
import { PROJECT_INDEX_START, projectBatchHeader, siteProjectBatch } from './project-batches.js';

// Distância (chaves seguidas sem uso) coberta pela busca comum e pela recuperação das 17 palavras. A recuperação vai
// mais fundo: o app gera lotes de 2.000 endereços de mineração, e um pagamento comum recebido depois de um lote desses
// fica a mais de 2.000 chaves do anterior.
export const SCAN_GAP = 500;
export const RECOVERY_GAP = 3000;

const EMPTY = () => ({ v: 2, phrase: null, masterHex: null, nextKey: 0, keys: {}, receive: [], sent: [], createdAt: Date.now() });
const PAYMENT_RESERVED = 'Já existe um pagamento guardado para este endereço.';
export const BAIXANDO_CADEIA = 'O aparelho ainda está baixando a cadeia. Tente de novo quando terminar.';
const PAYMENT_MISMATCH = 'Não foi possível conferir o pagamento guardado.';
const PAYMENT_INPUTS_UNAVAILABLE = 'As moedas deste pagamento ainda não estão disponíveis na cadeia deste aparelho.';
const HEX_ADDRESS = /^[a-f0-9]{64}$/;
const OUTPUT_REF = /^([a-f0-9]{64}):(0|[1-9][0-9]{0,2})$/;

function paymentTransaction(payment) {
  const { inputs, to, amount, fee, change, devolucao } = payment;
  if (!HEX_ADDRESS.test(to) || !Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(amount + fee) ||
      (devolucao && !HEX_ADDRESS.test(devolucao)) ||
      (change && (!HEX_ADDRESS.test(change.addr) || !Number.isSafeInteger(change.value) || change.value <= 0)) ||
      !Array.isArray(inputs) || !inputs.length || inputs.length > 40) throw new Error(PAYMENT_MISMATCH);
  const outputs = [{ value: amount, addr: fromHex(to), ...(payment.toType ? { type: payment.toType } : {}) }];
  if (change) outputs.push({ value: change.value, addr: fromHex(change.addr) });
  const v2 = devolucao || inputs.some((e) => e.tipo) ? { version: 2, grupos: [], devolucao: devolucao ? { type: 1, addr: fromHex(devolucao) } : null } : {};
  return { ...v2, coinbase: null, outputs, inputs: inputs.map(({ key, addr, tipo, chave }) => {
    const ref = OUTPUT_REF.exec(key);
    if (!ref || +ref[2] > 255 || !HEX_ADDRESS.test(addr)) throw new Error(PAYMENT_MISMATCH);
    const raiz = tipo ? { chave, nos: null } : {};
    return { prevTxid: fromHex(ref[1]), prevIndex: +ref[2], ...raiz, sig: new Uint8Array(SIG_BYTES) };
  }) };
}

// ---- Endereço Raiz (docs/ENDERECO-RAIZ.md, seção 10). Nada aqui age enquanto a proposta não estiver ativa na rede.
const TIPO_RAIZ_CARTEIRA = 3;          // 1.024 chaves (decisão de 23/12/2026)
const TIPO_RAIZ_POOL = 5;              // 65.536 chaves, para a pool
/** Os endereços fixos da taxa da pool saem das mesmas 17 palavras, em contas longe das da mineração: a pool recusa quem
 *  minera para um endereço da taxa, então os dois grupos nunca se misturam. */
export const CONTA_TAXA = 2 ** 31;
const daMineracao = (r) => r.tipo === TIPO_RAIZ_POOL && r.conta < CONTA_TAXA;
const daTaxa = (r) => r.tipo === TIPO_RAIZ_POOL && r.conta >= CONTA_TAXA;
const porConta = (a, b) => a.conta - b.conta;
const MAX_BYTES_PAGAMENTO = 64_000;    // a transação cabe em 65.535 bytes dentro do bloco
const bytesDaEntrada = (u) => 1_160 + (u.chave === undefined ? 0 : 32 * 16);
const raizAtiva = (chain) => !!chain?.net?.raiz && chain.estadoRaiz().estado === 'ativa';
// Quantos motores criam a raiz. A comum tem pressa: metade dos núcleos. A da pool leva minutos em segundo plano: um
// quarto, para não esquentar o aparelho nem atrapalhar a mineração. Sempre dois ou mais: um confere o outro.
const nucleos = () => globalThis.navigator?.hardwareConcurrency || 2;
const motoresPadrao = (tipo) => motoresEmWorkers(tipo === TIPO_RAIZ_POOL ? Math.max(2, Math.min(4, nucleos() >> 2)) : Math.max(2, Math.min(6, nucleos() >> 1)));
/** Confere que o progresso guardado de uma raiz não foi estragado. Um nó errado nela prenderia moedas. */
const marcaParcial = async (tipo, conta, nos, conferidos) => toHex(await taggedHash('blokun/raiz/parcial', Uint8Array.of(tipo), u64be(conta), u64be(conferidos), nos));
/** Folga para trocas de ramo ao decidir que a próxima raiz da pool ainda não pode existir: um bloco paga cada raiz uma vez só. */
const FOLGA_DE_BLOCOS = 1_008;
const nomeDaRaiz = (tipo, addrHex) => `${tipo}:${addrHex}`;

/**
 * A chave de uso único do troco sai da semente e do próprio pagamento (moedas gastas, destino, valores). O mesmo
 * pedido em dois aparelhos dá o mesmo troco, e a recuperação o acha na cadeia, sem lista de endereços.
 * A carteira grava só este código do pagamento, que é público. A mestra é secreta: nunca vai para o armazenamento.
 */
export function codigoDoTroco(tx, valorDoTroco, uso = 'troco') {
  const [o] = tx.outputs;
  return taggedHash(`blokun/${uso}/v1/pagamento`, Uint8Array.of(tx.inputs.length), ...tx.inputs.map((e) => concatBytes(e.prevTxid, Uint8Array.of(e.prevIndex))),
    u64be(o.value), Uint8Array.of(o.type ?? 1), o.addr, u64be(valorDoTroco));
}
export const mestraDoTroco = (master, codigo, uso = 'troco') => taggedHash(`blokun/${uso}/v1/mestra`, master, codigo);
/** A chave da devolução sai do mesmo jeito, com outro nome: nunca é a do troco. `corpo` = o pagamento original. */
export const codigoDaDevolucao = (corpo) => codigoDoTroco(corpo, corpo.outputs[1]?.value ?? 0, 'devolucao');
const enderecoDaDevolucao = async (master, codigo) => toHex(await wotsLookupAddress(await mestraDoTroco(master, codigo, 'devolucao'), 0));

// ---- senha (PIN): a frase e a chave-mestra ficam CIFRADAS no aparelho (AES-GCM 256, chave
// derivada da senha com PBKDF2-SHA256). Sem a senha, quem pega o aparelho não assina nada.
// Limite honesto: com acesso ao armazenamento do navegador e tempo, uma senha de 6 números
// pode ser testada por força bruta (horas num computador potente); senha longa resiste mais.
const PIN_ITER = 310_000;
const PIN_UNLOCK_TIMEOUT_MS = 12_000;
const te = new TextEncoder();
async function pinKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PIN_ITER }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function localKeyStore(key = 'blokun.keys.' + NET.id) {
  return {
    load() { try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : null; } catch { return null; } },
    save(o) { localStorage.setItem(key, JSON.stringify(o)); },
    clear() { localStorage.removeItem(key); },
  };
}

export function memoryKeyStore() {
  let d = null;
  return { load: () => (d ? JSON.parse(d) : null), save: (o) => { d = JSON.stringify(o); }, clear: () => { d = null; } };
}

export class KeyWallet {
  #paymentInProgress = false;
  #receiveRequest = Promise.resolve();
  #rescanInProgress = null;
  #derivedAddresses = new Map();
  #projectBatches;
  #criandoRaiz = null;
  #criandoRaizPool = null;
  #criandoRaizTaxa = null;
  #taxaPublicada;
  motoresDeRaiz = motoresPadrao; // os testes trocam
  guardarRaizACada = 10_000;      // ms entre gravações do progresso
  #trocosAte = null;
  #orfasVistas = new Map(); // chave de raiz → altura em que um relay que guarda o histórico respondeu
  #orfasTentada = 0; // hora da última consulta sem resposta completa
  /** Há moeda de endereço fixo cujo histórico ainda não foi conferido com quem o guarda. A tela mostra; nada é retido. */
  conferindoHistorico = false;
  /** O app liga na sincronização (NostrSync.buscarOrfas). Usado antes de cada pagamento, dentro de sincronizarRaizes. */
  buscarOrfas = null;
  /** Moedas pequenas que carregam Blokitas: um pagamento comum só usa se as outras não bastarem. Nunca ficam presas. */
  ancoras = new Set();

  /** raizesDaTaxa: as publicadas, [{ tipo, addr, folha }] (src/pool/taxa.js). */
  constructor(store, { projectBatches = [], raizesDaTaxa = [] } = {}) {
    this.store = store;
    this.#taxaPublicada = raizesDaTaxa;
    this.#projectBatches = projectBatches;
    this.state = store.load() || EMPTY();
    this.master = !this.state.lock && this.state.masterHex ? fromHex(this.state.masterHex) : null;
    this.secret = null; // frase decifrada, só na memória e só enquanto destrancada
  }

  get ready() { return !!this.master; }
  /** Existe carteira neste aparelho (trancada ou não). */
  get exists() { return !!(this.state.lock || this.state.masterHex); }
  get protected() { return !!this.state.lock; }
  get locked() { return this.protected && !this.master; }
  get rescanning() { return this.#rescanInProgress !== null; }
  get phrase() { return this.secret?.phrase ?? this.state.phrase; }

  /** Define a senha: cifra frase + chave-mestra e apaga as versões abertas do armazenamento. */
  async setPin(pin) {
    if (!this.master) throw new Error('Carteira trancada');
    if (!/^\d{6,}$/.test(pin)) throw new Error('A senha precisa ter pelo menos 6 números');
    const secret = { phrase: this.phrase, masterHex: toHex(this.master) };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await pinKey(pin, salt), te.encode(JSON.stringify(secret))));
    this.state.lock = { v: 1, iter: PIN_ITER, salt: toBase64(salt), iv: toBase64(iv), ct: toBase64(ct) };
    this.state.phrase = null; this.state.masterHex = null;
    this.secret = secret;
    this.save();
  }

  async _open(pin) {
    const L = this.state.lock;
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(L.iv) }, await pinKey(pin, fromBase64(L.salt)), fromBase64(L.ct));
      return JSON.parse(new TextDecoder().decode(pt));
    } catch { throw new Error('Senha errada'); }
  }

  /** Destranca com a senha (erro 'Senha errada' se não bater). */
  async unlock(pin) {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DOMException('A verificação da senha demorou.', 'TimeoutError')), PIN_UNLOCK_TIMEOUT_MS);
    });
    try {
      // Só instala a chave se a verificação terminar dentro desta tentativa.
      const secret = await Promise.race([this._open(pin), deadline]);
      this.master = fromHex(secret.masterHex);
      this.secret = secret;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Confere a senha sem mudar nada (para assinar e para mostrar a frase). */
  async checkPin(pin) { if (!this.protected) return true; try { await this._open(pin); return true; } catch { return false; } }

  /** Tranca: tira a chave-mestra da memória. Deixa chaves prontas para a mineração continuar. */
  async lock() {
    if (!this.protected || !this.master) return;
    try {
      this.state.minerPool = this.state.minerPool || [];
      while (this.master && this.state.minerPool.length < 16) this.state.minerPool.push(toHex(await this.newAddress('minerar')));
      this.save();
    } finally { this.closeSession(); }
  }
  closeSession() { this.master = null; this.secret = null; }
  save() { this.store.save(this.state); }

  async createNew() {
    const seed = generateSeed();
    const phrase = await seedToPhrase(seed);
    await this._init(seed, phrase);
    return phrase;
  }

  async restore(phrase, chain) {
    const seed = await phraseToSeed(phrase);
    await this._init(seed, await seedToPhrase(seed));
    this.state.needsRescan = true;
    this.state.buscaRaizes = {}; // só recuperarRaizes() encerra; até lá a carteira avisa que ainda procura
    this.save();
    const hasChainData = !!chain && (chain.height === undefined
      ? (chain.utxo?.size > 0 || chain.allOutputs?.size > 0)
      : chain.height > 0 || (chain.mempool?.size || 0) > 0);
    if (hasChainData) await this.rescan(chain);
  }

  async _init(seed, phrase) {
    this.master = await deriveMaster(seed);
    this.#derivedAddresses = new Map();
    this.state = EMPTY();
    this.state.phrase = phrase;
    this.state.masterHex = toHex(this.master);
    this.save();
  }

  /**
   * Reencontra moedas e histórico de uma semente restaurada: para depois de `gap` chaves seguidas sem uso.
   * Varre UTXO, todas as saídas históricas da cadeia (para recuperar histórico já gasto e avançar nextKey
   * sem reutilizar chaves W-OTS+) e a mempool. Suporta busca progressiva (`start` e `minIndex`) para
   * atravessar grandes lacunas deixadas por lotes antigos de mineração/pool sem uso.
   */
  async rescan(chain, limit = 10000, gap = 500, { start = 0, minIndex = 0, onProgress = null, markSynced = false, projectBatches = this.#projectBatches } = {}) {
    const { master, state } = this;
    if (!master) throw new Error('Carteira trancada');
    if (this.#rescanInProgress) return this.#rescanInProgress;
    const derivedAddresses = this.#derivedAddresses;
    const run = (async () => {
      const chainHeight = chain?.height ?? 0;
      const chainTip = chain?.tipHex;
      const owners = new Set();
      for (const u of chain?.utxo?.values?.() || []) if (u?.addrHex) owners.add(u.addrHex);
      for (const outs of chain?.allOutputs?.values?.() || []) {
        for (const o of outs || []) if (o?.addr) owners.add(toHex(o.addr));
      }
      for (const m of chain?.mempool?.values?.() || []) {
        for (const o of m?.tx?.outputs || []) if (o?.addr) owners.add(toHex(o.addr));
      }
      const begin = Math.max(0, Math.trunc(start || 0));
      const targetMin = Math.min(limit, Math.max(begin, Math.trunc(minIndex || 0)));
      let gapBase = begin - 1;
      let lastFound = -1;
      let checkedTo = begin;
      let found = 0;
      const matches = [];
      let lastYield = typeof performance !== 'undefined' ? performance.now() : 0;
      for (let i = begin; i < limit && (i < targetMin || i - gapBase <= gap); i++) {
        let hex = derivedAddresses.get(i);
        if (!hex) {
          hex = toHex(await wotsLookupAddress(master, i));
          this.#checkSession(master, state);
          derivedAddresses.set(i, hex);
        }
        if (owners.has(hex)) {
          if (!state.keys[hex]) found++;
          matches.push([hex, i]);
          gapBase = i;
          lastFound = i;
        }
        checkedTo = i + 1;
        onProgress?.({ index: checkedTo, checked: i - begin + 1, target: Math.min(limit, Math.max(targetMin, gapBase + gap + 1)), lastFound: lastFound + 1, found });
        if (typeof performance !== 'undefined' && typeof setTimeout === 'function' && performance.now() - lastYield >= 32) {
          await new Promise((r) => setTimeout(r, 0));
          this.#checkSession(master, state);
          lastYield = performance.now();
        }
      }
      const projectKeys = await this.#findProjectPayments(master, state, owners, projectBatches);
      this.#checkSession(master, state);
      // Endereço novo aqui, talvez já gasto por outro aparelho em bloco lido: a procura de trocos recomeça do zero.
      if (found || projectKeys.some(([hex]) => !state.keys[hex])) this.#trocosAte = null;
      for (const [hex, index] of matches) state.keys[hex] ??= { index, used: null, label: 'recuperada' };
      for (const [hex, key] of projectKeys) state.keys[hex] ??= key;
      if (lastFound >= 0) state.nextKey = Math.max(state.nextKey, lastFound + 1);
      this._syncUsedFromChain(chain, { persist: false });
      if (Array.isArray(state.receive)) {
        state.receive = state.receive.filter((h) => !owners.has(h) && !state.keys[h]?.used);
      }
      state.rescannedUpTo = (begin === 0 || state.rescannedHeight !== chainHeight || state.rescannedTip !== chainTip)
        ? checkedTo
        : Math.max(state.rescannedUpTo || 0, checkedTo);
      // A busca funda da recuperação é feita uma vez: as próximas aberturas voltam a cobrir só a distância comum.
      if (gap > 1000) state.rescannedUpTo = Math.min(state.rescannedUpTo, Math.max(targetMin, lastFound + 1 + SCAN_GAP));
      state.rescannedHeight = chainHeight;
      state.rescannedTip = chainTip;
      if (chain?.tipHex === chainTip && (typeof markSynced === 'function' ? markSynced() : markSynced)) {
        state.needsRescan = false;
      }
      this.save();
      return lastFound + 1;
    })();
    this.#rescanInProgress = run;
    try { return await run; }
    finally { if (this.#rescanInProgress === run) this.#rescanInProgress = null; }
  }

  async #findProjectPayments(master, state, owners, batches) {
    const matches = [];
    const lookup = async (index) => {
      this.#checkSession(master, state);
      const cached = this.#derivedAddresses.get(index);
      if (cached) return cached;
      const hex = toHex(await wotsLookupAddress(master, index));
      this.#checkSession(master, state);
      this.#derivedAddresses.set(index, hex);
      return hex;
    };
    for (const batch of batches) {
      // Treat the published list as a lookup aid. Prove ownership of every
      // payment address locally before adding its signing index to the wallet.
      if (await lookup(batch.from) !== toHex(await addressFromText(batch.first))) continue;
      const addresses = await batch.addresses();
      for (const [offset, hex] of addresses.entries()) {
        if (!owners.has(hex) || state.keys[hex]) continue;
        const index = batch.from + offset;
        if (await lookup(index) === hex) matches.push([hex, { index, used: null, label: batch.purpose }]);
      }
    }
    return matches;
  }

  wipe() { this.store.clear(); this.state = EMPTY(); this.master = null; this.secret = null; this.#derivedAddresses = new Map(); }

  async newAddress(label = 'receber') {
    const { master, state } = this;
    if (!master) throw new Error('Carteira trancada');
    if (state.nextKey >= PROJECT_INDEX_START) throw new Error('Limite de endereços da carteira atingido');
    const index = state.nextKey++;
    const k = await wotsKeygen(master, index);
    this.#checkSession(master, state);
    const hex = toHex(k.address);
    this.#derivedAddresses.set(index, hex);
    state.keys[hex] ??= { index, used: null, label };
    this.save();
    return k.address;
  }

  /**
   * Vários endereços de uma vez (lotes de mineração). Mesmas chaves de newAddress, com a derivação de busca (muito mais
   * rápida que wotsKeygen) e uma gravação a cada 25. Só devolve depois da última gravação: nenhum endereço sai da
   * carteira sem estar guardado.
   */
  async newAddresses(count, label, { onProgress = null } = {}) {
    const { master, state } = this;
    if (!master) throw new Error('Carteira trancada');
    if (state.nextKey + count > PROJECT_INDEX_START) throw new Error('Limite de endereços da carteira atingido');
    const addresses = [];
    let lastYield = performance.now();
    for (let i = 1; i <= count; i++) {
      const index = state.nextKey++;
      const address = await wotsLookupAddress(master, index);
      this.#checkSession(master, state);
      const hex = toHex(address);
      this.#derivedAddresses.set(index, hex);
      state.keys[hex] ??= { index, used: null, label };
      addresses.push(address);
      if (i % 25 === 0 || i === count) { this.save(); onProgress?.(i, count); }
      if (performance.now() - lastYield >= 32) {
        await new Promise((r) => setTimeout(r, 0));
        this.#checkSession(master, state);
        lastYield = performance.now();
      }
    }
    return addresses;
  }

  /** Re-exports the same project range after a restore, without moving the ordinary address counter. */
  async exportProjectAddresses(purpose, recipient, chain, { onProgress, signal } = {}) {
    const { master, state } = this;
    const batch = siteProjectBatch(NET.id, purpose);
    const check = () => { this.#checkSession(master, state); signal?.throwIfAborted(); };
    check();
    const owner = state.keys[recipient];
    if (!owner || toHex(await wotsLookupAddress(master, owner.index)) !== recipient) {
      throw new Error('Abra a carteira que já recebe para essa finalidade.');
    }
    const entries = [];
    const lines = [projectBatchHeader(batch)];
    let lastYield = performance.now();
    for (let index = batch.from; index < batch.to; index++) {
      check();
      let hex = this.#derivedAddresses.get(index);
      if (!hex) {
        hex = toHex(await wotsLookupAddress(master, index));
        check();
        this.#derivedAddresses.set(index, hex);
      }
      lines.push(await addressToText(fromHex(hex)));
      entries.push([hex, { index, used: null, label: purpose }]);
      if (performance.now() - lastYield >= 60) {
        onProgress?.(entries.length);
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
    check();
    const previousKeys = state.keys;
    try {
      state.keys = { ...previousKeys };
      for (const [hex, key] of entries) state.keys[hex] ??= key;
      this._syncUsedFromChain(chain, { persist: false });
      this.save();
    } catch (error) {
      state.keys = previousKeys;
      throw error;
    }
    return lines.join('\n') + '\n';
  }

  isMine(addrHex) { return !!this.state.keys[addrHex] || !!this.state.raizes?.some((r) => r.addr === addrHex); }

  // ------------------------------------------------------------ Endereço Raiz

  /** Ainda há raízes ou trocos por procurar depois de restaurar as 17 palavras? A tela avisa enquanto for verdade. */
  get procurandoRaizes() { return !!this.state.buscaRaizes; }
  /** Falta procurar os endereços fixos comuns? São segundos; depois disso a carteira já dá o endereço fixo dela. */
  get procurandoComum() { return !!this.state.buscaRaizes && !this.state.buscaRaizes.comum; }

  /** provar(endereço): se a cadeia já prova que a raiz está certa, ela não é calculada de novo. */
  async #novaRaiz(tipo, conta, onProgress, provar = null) {
    const { master, state } = this;
    if (!master) throw new Error('Carteira trancada');
    const guarda = tipo === TIPO_RAIZ_POOL, { prontos, conferidos } = guarda ? await this.#progressoDaRaiz(state, tipo, conta) : { prontos: [], conferidos: 0 };
    this.#checkSession(master, state);
    let gravado = Date.now();
    const r = await montarRaiz({
      semente: master, tipo, conta, prontos: provar ? prontos : prontos.slice(0, conferidos), conferidos, provar, executores: this.motoresDeRaiz(tipo),
      aoAvancar: async (nos, fracao, certos) => {
        this.#checkSession(master, state);
        if (guarda && fracao < 1 && Date.now() - gravado >= this.guardarRaizACada) {
          const bytes = concatBytes(...nos), marca = await marcaParcial(tipo, conta, bytes, certos);
          this.#checkSession(master, state);
          state.raizParcial = { tipo, conta, nos: toBase64(bytes), conferidos: certos, marca };
          this.save();
          gravado = Date.now();
        }
        await onProgress?.(fracao);
      },
    });
    this.#checkSession(master, state);
    return r;
  }

  /** Galhos desta raiz já feitos, se o app fechou no meio, e quantos deles outro motor conferiu. Nada, se não há ou se o guardado não confere. */
  async #progressoDaRaiz(state, tipo, conta) {
    const p = state.raizParcial, nada = { prontos: [], conferidos: 0 };
    if (p?.tipo !== tipo || p.conta !== conta) return nada;
    try {
      const nos = fromBase64(p.nos), n = nos.length / 32;
      if (!Number.isInteger(n) || n > 2 ** (nivelDoTipo(tipo) - NIVEL_GUARDADO[tipo]) || !(p.conferidos >= 0 && p.conferidos <= n) || await marcaParcial(tipo, conta, nos, p.conferidos) !== p.marca) return nada;
      return { prontos: Array.from({ length: n }, (_, i) => nos.slice(32 * i, 32 * i + 32)), conferidos: p.conferidos };
    } catch { return nada; }
  }

  /** Raízes de 65.536 com que esta carteira minera, na ordem de criação: [{ tipo, addr }]. */
  raizesDaPool() {
    return (this.state?.raizes ?? []).filter(daMineracao).sort(porConta).map(({ tipo, addr }) => ({ tipo, addr: fromHex(addr) }));
  }
  /** Linhas para o enderecos.txt. O minerador precisa da principal e da reserva: sem as duas, nenhuma. */
  async linhasDasRaizesDaPool() {
    const minhas = this.raizesDaPool();
    return minhas.length < 2 ? [] : Promise.all(minhas.map(async (r) => `# raiz ${await addressToText(r.addr, r.tipo)}`));
  }

  /**
   * Mantém duas raízes da pool com menos da metade da fila da coinbase usada: a principal e a reserva. Começa quando a
   * proposta trava, uma janela antes de valer. Leva minutos e retoma se o app fechar: chame em segundo plano.
   * onProgress({ numero, fracao }). Devolve raizesDaPool(), ou null antes da trava.
   */
  async garantirRaizesDaPool(chain, { onProgress = null } = {}) {
    if (!chain?.net?.raiz || chain.estadoRaiz().estado === 'esperando') return null;
    while (this.#criandoRaizTaxa) await this.#criandoRaizTaxa.catch(() => {});
    this.#criandoRaizPool ??= this.#completarRaizesDaPool(chain, onProgress).finally(() => { this.#criandoRaizPool = null; });
    return this.#criandoRaizPool;
  }
  async #completarRaizesDaPool(chain, onProgress) {
    const { state } = this, gastas = (r) => chain.raizes.get(nomeDaRaiz(r.tipo, r.addr))?.coinbase ?? 0;
    for (;;) {
      const minhas = (state.raizes ?? []).filter(daMineracao);
      if (minhas.filter((r) => gastas(r) < inicioFilaCoinbase(r.tipo) / 2).length >= 2) return this.raizesDaPool();
      if (this.procurandoRaizes) throw new Error('A carteira ainda procura as raízes das 17 palavras');
      const conta = minhas.reduce((m, r) => Math.max(m, r.conta + 1), 0);
      const r = await this.#novaRaiz(TIPO_RAIZ_POOL, conta, (fracao) => onProgress?.({ numero: minhas.length + 1, fracao }));
      state.raizes = [...(state.raizes ?? []), r];
      delete state.raizParcial;
      this.save();
    }
  }

  /** Raízes da taxa da pool guardadas nesta carteira, em ordem: [{ tipo, addr }]. */
  raizesDaTaxa() {
    return (this.state?.raizes ?? []).filter(daTaxa).sort(porConta).map(({ tipo, addr }) => ({ tipo, addr: fromHex(addr) }));
  }
  /** Folha 0 de uma raiz da taxa: uma conta só, que prova de quem é a raiz sem refazer as 65.536 chaves. Pública. */
  async #folhaDaTaxa(n) {
    const mestra = await mestreDaRaiz(this.master, TIPO_RAIZ_POOL, CONTA_TAXA + n);
    return toHex(await folhaRaiz(0, await wotsLookupAddress(mestra, 0)));
  }
  /** Uma criação de cada vez com as da pool: as duas guardam o progresso no mesmo lugar. */
  async #umaPorVez(fazer) {
    while (this.#criandoRaizPool || this.#criandoRaizTaxa) await (this.#criandoRaizPool ?? this.#criandoRaizTaxa).catch(() => {});
    this.#criandoRaizTaxa = fazer().finally(() => { this.#criandoRaizTaxa = null; });
    return this.#criandoRaizTaxa;
  }
  async #criarDaTaxa(n, esperado, aviso) {
    const { state } = this, conta = CONTA_TAXA + n;
    if ((state.raizes ?? []).some((r) => r.tipo === TIPO_RAIZ_POOL && r.conta === conta)) return false;
    const r = await this.#novaRaiz(TIPO_RAIZ_POOL, conta, aviso);
    delete state.raizParcial;
    if (esperado && r.addr !== esperado) { this.save(); throw new Error('O endereço fixo da taxa não confere com o publicado'); }
    state.raizes = [...(state.raizes ?? []), r];
    this.save();
    return true;
  }
  /**
   * Cria as `total` primeiras raízes da taxa. Leva minutos cada uma e retoma se o app fechar. Não depende da ativação:
   * o endereço precisa estar publicado antes dela. onProgress({ numero, total, fracao }).
   */
  async garantirRaizesDaTaxa(total, { onProgress = null } = {}) {
    if (!this.master) throw new Error('Carteira trancada');
    return this.#umaPorVez(async () => {
      for (let n = 0; n < total; n++) await this.#criarDaTaxa(n, null, (fracao) => onProgress?.({ numero: n + 1, total, fracao }));
      return this.raizesDaTaxa();
    });
  }
  /** O que o Batista publica: um endereço por linha, com a folha 0. Nada aqui é secreto. */
  async textoDasRaizesDaTaxa() {
    const linhas = await Promise.all(this.raizesDaTaxa().map(async (r, n) => `${await addressToText(r.addr, r.tipo)} ${await this.#folhaDaTaxa(n)}`));
    return ['# blokun-raizes-da-taxa-v1 ' + NET.id, ...linhas].join('\n') + '\n';
  }
  /** Raízes publicadas da taxa que são desta semente e ainda não estão neste aparelho (carteira restaurada). */
  async #taxaQueFalta() {
    const falta = [];
    for (const [n, r] of this.#taxaPublicada.entries()) if (!this.isMine(toHex(r.addr)) && await this.#folhaDaTaxa(n) === r.folha) falta.push([n, toHex(r.addr)]);
    return falta;
  }
  async faltamRaizesDaTaxa() { return this.master ? (await this.#taxaQueFalta()).length : 0; }
  /** Depois de restaurar as 17 palavras na carteira do projeto: refaz as raízes publicadas e confere uma a uma. */
  async recuperarRaizesDaTaxa(chain, { onProgress = null } = {}) {
    if (!this.master) throw new Error('Carteira trancada');
    const { master, state } = this, falta = await this.#taxaQueFalta();
    if (!falta.length) return;
    await this.#umaPorVez(async () => { for (const [i, [n, addr]] of falta.entries()) await this.#criarDaTaxa(n, addr, (fracao) => onProgress?.({ numero: i + 1, total: falta.length, fracao })); });
    this.#checkSession(master, state);
    this.#trocosAte = null; await this.#acharTrocos(chain); this.#checkSession(master, state);
    this._syncUsedFromChain(chain);
  }

  /**
   * Raiz para receber: a mais nova, ou outra quando metade da fila comum dela já foi usada (a antiga continua
   * gastável). Devolve null enquanto a proposta não estiver ativa. Demora: chame em segundo plano.
   */
  async garantirRaiz(chain, { onProgress = null } = {}) {
    if (!raizAtiva(chain)) return null;
    const minhas = (this.state.raizes ?? []).filter((r) => r.tipo === TIPO_RAIZ_CARTEIRA).sort((a, b) => a.conta - b.conta), atual = minhas.at(-1);
    if (atual && (chain.raizes.get(nomeDaRaiz(atual.tipo, atual.addr))?.comum ?? 0) < inicioFilaCoinbase(atual.tipo) / 2) return atual;
    if (this.procurandoComum) throw new Error('A carteira ainda procura as raízes das 17 palavras');
    this.#criandoRaiz ??= this.#novaRaiz(TIPO_RAIZ_CARTEIRA, atual ? atual.conta + 1 : 0, onProgress).then((r) => {
      this.state.raizes = [...(this.state.raizes ?? []), r];
      this.save();
      return r;
    }).finally(() => { this.#criandoRaiz = null; });
    return this.#criandoRaiz;
  }

  /**
   * Segunda etapa da recuperação pelas 17 palavras: raízes e trocos. Refaz as raízes 0, 1, 2… de cada tipo até uma
   * que nunca recebeu: a carteira só cria a seguinte depois de usar metade da anterior. Pula um tipo que ninguém na
   * rede usa. Grava a cada raiz achada: se o app fechar, retoma dali.
   */
  async recuperarRaizes(chain, { onProgress = null, etapa = null, aoAchar = null } = {}) {
    if (!this.state.buscaRaizes) return;
    if (!this.master) throw new Error('Carteira trancada');
    const { state, master } = this, tipos = new Set(), recebeu = new Set();
    for (const outs of chain.allOutputs.values()) for (const o of outs) if (TIPOS_RAIZ.has(o.type)) { tipos.add(o.type); recebeu.add(nomeDaRaiz(o.type, toHex(o.addr))); }
    const procurar = async (tipo) => {
      if (!tipos.has(tipo)) return; // só pula agora: não grava como pronto
      while (!state.buscaRaizes[tipo]?.pronto) {
        const conta = state.buscaRaizes[tipo]?.conta ?? 0, usos = (r) => chain.raizes.get(nomeDaRaiz(r.tipo, r.addr))?.coinbase ?? 0;
        // A pool nasce com duas; a seguinte só é criada quando uma chega à metade. Antes disso, não há o que procurar.
        if (tipo === TIPO_RAIZ_POOL && conta >= 2 && !(state.raizes ?? []).some((r) => daMineracao(r) && usos(r) >= inicioFilaCoinbase(tipo) / 2 - FOLGA_DE_BLOCOS)) { state.buscaRaizes[tipo] = { conta, pronto: true }; this.save(); break; }
        const foiPaga = (addr) => recebeu.has(nomeDaRaiz(tipo, addr)), r = await this.#novaRaiz(tipo, conta, (fracao) => onProgress?.({ tipo, conta, fracao }), foiPaga);
        const usada = foiPaga(r.addr);
        // A da pool leva minutos, e a primeira comum é a que a carteira vai dar: mesmo sem uso, ficam.
        if ((usada || tipo === TIPO_RAIZ_POOL || conta === 0) && !state.raizes?.some((x) => x.addr === r.addr)) state.raizes = [...(state.raizes ?? []), r];
        state.buscaRaizes[tipo] = { conta: conta + 1, pronto: !usada };
        if (tipo === TIPO_RAIZ_POOL) delete state.raizParcial;
        this.save();
        if (usada) { this._syncUsedFromChain(chain); aoAchar?.(r); }
      }
    };
    /** As raízes achadas agora podem ter pagado trocos em blocos já vistos. */
    const trocos = async () => { this.#trocosAte = null; await this.#acharTrocos(chain); this.#checkSession(master, state); this._syncUsedFromChain(chain, { persist: false }); };
    await procurar(TIPO_RAIZ_CARTEIRA);
    if (!state.buscaRaizes.comum) { await trocos(); state.buscaRaizes.comum = true; this.save(); }
    if (etapa === 'comum') return;
    await procurar(TIPO_RAIZ_POOL);
    await trocos();
    delete state.buscaRaizes;
    this.save();
  }

  /** Trocos de pagamentos desta semente, feitos neste aparelho ou em outro. Um troco pode ser gasto por outro pagamento: vai em ordem. */
  async #acharTrocos(chain) {
    const { master, state } = this;
    const minhaEntrada = (tx) => tx.inputs.some((e) => { const o = chain.allOutputs.get(toHex(e.prevTxid))?.[e.prevIndex]; return o && this.isMine(toHex(o.addr)); });
    const olhar = async (t) => {
      const { tx } = t, troco = tx.outputs[1];
      if (tx.version >= 4) {
        const addr = toHex(tx.outputs[0].addr);
        if (state.keys[addr] || !minhaEntrada(tx)) return;
        const codigo = await codigoDaDevolucao(tx.corpo);
        if (await enderecoDaDevolucao(master, codigo) !== addr) return;
        this.#checkSession(master, state);
        state.keys[addr] = { index: 0, devolucao: toHex(codigo), used: null, label: 'devolucao' };
        return;
      }
      if (tx.coinbase || tx.outputs.length !== 2 || (troco.type ?? 1) !== 1 || state.keys[toHex(troco.addr)]) return;
      if (!minhaEntrada(tx)) return;
      const codigo = await codigoDoTroco(tx, troco.value);
      if (toHex(await wotsLookupAddress(await mestraDoTroco(master, codigo), 0)) !== toHex(troco.addr)) return;
      this.#checkSession(master, state);
      state.keys[toHex(troco.addr)] = { index: 0, troco: toHex(codigo), used: null, label: 'troco' };
    };
    // Só os blocos novos desde a última vez. A leitura espera entre um bloco e outro, e nesse meio a cadeia pode crescer
    // ou mudar de ramo: anota só o bloco que acabou de ler e continua até alcançar a ponta de verdade.
    let v = this.#trocosAte?.state === state ? this.#trocosAte : null;
    while (true) {
      while (v && chain.best[v.altura] !== v.hex) { // mudou de ramo: volta ao último bloco lido que ainda vale
        const pai = v.altura > 0 ? chain.entries.get(v.hex)?.prevHex : null;
        v = pai ? { state, altura: v.altura - 1, hex: pai } : null;
      }
      const altura = v ? v.altura + 1 : 0, hex = chain.best[altura];
      if (hex === undefined) break;
      for (const t of chain.entries.get(hex)?.txs ?? []) await olhar(t);
      this.#checkSession(master, state);
      v = this.#trocosAte = { state, altura, hex };
    }
    for (const m of chain.mempool.values()) await olhar(m);
  }

  /**
   * Antes de pagar ou destravar: aprende com a cadeia o que outro aparelho desta semente já fez. Trocos novos, e as
   * assinaturas de chaves de raiz, inclusive em blocos que saíram da cadeia, para nunca assinar outra coisa com elas.
   */
  async sincronizarRaizes(chain, { agora = false } = {}) {
    if (!chain.net?.raiz || !this.master) return;
    await this.#acharTrocos(chain);
    this._syncUsedFromChain(chain);
    await this.#conferirOrfas(chain, agora);
  }

  /** Um relay que guarda o histórico respondeu sobre esta chave há menos de um dia? */
  #conferida(id, chain) { const visto = this.#orfasVistas.get(id); return visto !== undefined && chain.height >= visto && chain.height - visto < 144; }

  /**
   * Pergunta ao relay se as chaves das minhas moedas de raiz já assinaram em ramos que ele apagou e que este aparelho
   * não viu. Só acredita em assinatura feita pela chave certa desta carteira. Se o gasto era desta mesma moeda, o
   * pagamento original volta para a fila: a chave não pode assinar outro. A chave só fica conferida quando um relay
   * declara guardar o histórico desde a ativação; vazio de quem não guarda não prova nada. Sem isso, pergunta de
   * novo: a cada meio minuto sozinha, e sempre antes de assinar (agora). Até lá, #signPayment não usa a moeda.
   */
  async #conferirOrfas(chain, agora) {
    const { master, state } = this;
    if (!this.buscarOrfas || !state.raizes?.length) return;
    const naFila = chain._mempoolSpent(), porRaiz = new Map(), moedas = new Map();
    for (const [k, u] of chain.utxo) {
      if (u.chave === undefined || naFila.has(k)) continue;
      const nome = nomeDaRaiz(u.type, u.addrHex), id = `${nome}:${u.chave}`, antes = state.chavesDeRaiz?.[id];
      if ((antes && antes.gasto !== k) || this.#conferida(id, chain)) continue;
      const r = state.raizes.find((x) => x.tipo === u.type && x.addr === u.addrHex);
      if (!r) continue;
      if (!porRaiz.has(nome)) porRaiz.set(nome, { r, chaves: [] });
      porRaiz.get(nome).chaves.push(u.chave); moedas.set(id, k);
    }
    if (!porRaiz.size) { this.conferindoHistorico = false; return; }
    if (!agora && this.conferindoHistorico && Date.now() - this.#orfasTentada < 30_000) return;
    this.conferindoHistorico = true; this.#orfasTentada = Date.now();
    const pedidos = await Promise.all([...porRaiz.values()].map(async ({ r, chaves }) => ({ marcas: await marcasDaRaiz(r), chaves })));
    const resposta = await Promise.resolve().then(() => this.buscarOrfas(pedidos)).catch(() => null);
    this.#checkSession(master, state);
    if (!resposta) return;
    const novas = {}, voltar = [];
    for (const bytes of resposta.transacoes) {
      let tx; try { const l = decodeTx(bytes, 0, { raiz: true }); if (l.off !== bytes.length) continue; tx = l.tx; } catch { continue; }
      const txid = await txidOf(tx);
      for (const [i, e] of tx.inputs.entries()) {
        if (e.chave === undefined) continue;
        const p = e.prova ?? { txid, indice: i, gastoTxid: e.prevTxid, gastoIndice: e.prevIndex, sig: e.sigs[0] }, gasto = outKey(toHex(p.gastoTxid), p.gastoIndice);
        for (const { r } of porRaiz.values()) {
          const id = `${nomeDaRaiz(r.tipo, r.addr)}:${e.chave}`;
          if (!moedas.has(id)) continue;
          const assinou = await wotsAddressFromSig(p.sig, await sighashRaiz(p.txid, p.indice, p.gastoTxid, p.gastoIndice, r.tipo, fromHex(r.addr), e.chave));
          if (toHex(assinou) !== toHex(await wotsLookupAddress(await mestreDaRaiz(master, r.tipo, r.conta), e.chave))) continue;
          // havendo mais de uma, vale a de outra moeda: é ela que permite destravar
          if (!novas[id] || novas[id].gasto === moedas.get(id)) novas[id] = { txid: toHex(p.txid), indice: p.indice, gasto };
          if (!e.prova && gasto === moedas.get(id)) { voltar.push(bytes); this.#guardarGasto(tx, toHex(txid)); }
        }
      }
    }
    this.#checkSession(master, state);
    if (resposta.desde !== null && resposta.desde <= (chain.estadoRaiz().ativaEm ?? 0)) {
      for (const id of moedas.keys()) this.#orfasVistas.set(id, chain.height);
      this.conferindoHistorico = false;
    }
    if (Object.keys(novas).length) { state.chavesDeRaiz = { ...state.chavesDeRaiz, ...novas }; this.save(); }
    for (const bytes of voltar) await chain.addTx(bytes).catch(() => {});
  }

  /** Guarda o corpo (público) de um pagamento de versão 2: se ele nunca mais valer, é a prova que recupera as moedas dele. */
  #guardarGasto(tx, txidHex) { (this.state.gastosDeRaiz ??= {})[txidHex] = toBase64(encodeTx(tx, false)); }
  /** Corpo do pagamento que assinou esta mesma moeda e nunca mais vale; null se ainda pode valer ou não se conhece. */
  #corpoMorto(chain, p, moeda) {
    const guardado = this.state.gastosDeRaiz?.[p.txid];
    if (!guardado || !chain.pagamentoMorreu) return null;
    const bytes = fromBase64(guardado);
    try { return chain.pagamentoMorreu(decodeCorpoRaiz(bytes), moeda) ? bytes : null; } catch { return null; }
  }

  /**
   * Moeda de uso único cuja chave já assinou um pagamento que nunca mais vale: { txid, bytes, corpo } dele. null se
   * ainda pode valer, se não traz devolução ou se este aparelho não o conhece.
   */
  #devolvivel(chain, { key, addrHex }) {
    const txid = this.state.keys[addrHex]?.used, bytes = typeof txid === 'string' ? this.#corpoMorto(chain, { txid }, key) : null;
    if (!bytes) return null;
    const corpo = decodeCorpoRaiz(bytes);
    return corpo.devolucao && corpo.inputs.some((e) => e.nSigs && outKey(toHex(e.prevTxid), e.prevIndex) === key) ? { txid, bytes, corpo } : null;
  }

  /**
   * Corpo do pagamento que esta chave assinou, esteja ele guardado, na cadeia ou na fila. Numa carteira refeita pelas 17
   * palavras, a marca pode ser a de uma devolução: ela leva o corpo do pagamento original, e a cadeia já o conferiu.
   */
  #corpoAssinado(chain, txid) {
    const guardado = this.state.gastosDeRaiz?.[txid];
    if (guardado) return { bytes: fromBase64(guardado), txid };
    const altura = chain.txLoc?.get(txid), tx = (altura === undefined ? chain.mempool.get(txid) : chain.entryAt(altura)?.txs.find((t) => t.txidHex === txid))?.tx;
    if (tx?.morta) return { bytes: tx.morta, txid: null };
    return tx?.version === 2 ? { bytes: encodeTx(tx, false), txid } : null;
  }

  /** Moeda que chegou a um endereço de uso único cuja chave já assinou outro pagamento: a prova que a recupera, ou null. */
  #segundo(chain, { key, addrHex, chave }) {
    const usado = this.state.keys[addrHex]?.used;
    if (chave !== undefined || typeof usado !== 'string' || !raizAtiva(chain)) return null;
    const p = this.#corpoAssinado(chain, usado);
    let corpo;
    try { corpo = p && decodeCorpoRaiz(p.bytes); } catch { return null; }
    if (!corpo?.devolucao || corpo.inputs.some((e) => outKey(toHex(e.prevTxid), e.prevIndex) === key)) return null;
    const posicao = corpo.inputs.findIndex((e) => { const o = e.nSigs && chain.allOutputs.get(toHex(e.prevTxid))?.[e.prevIndex]; return o && toHex(o.addr) === addrHex; });
    return posicao < 0 || toHex(corpo.devolucao.addr) === addrHex ? null : { ...p, corpo, posicao };
  }

  /** Segundos depósitos prontos para recuperar: até 255 moedas do mesmo endereço em cada transação. */
  async #recuperarSegundos(chain, moedas) {
    const { master, state } = this, prontas = [], porEndereco = new Map();
    for (const u of moedas) if (!u.coinbase || chain.height + 1 - u.height >= chain.net.coinbaseMaturity) porEndereco.set(u.addrHex, [...(porEndereco.get(u.addrHex) ?? []), u]);
    for (const [addrHex, us] of porEndereco) {
      const p = this.#segundo(chain, us[0]);
      if (!p) continue;
      const assinado = await sha256(p.bytes);
      if (p.txid && toHex(assinado) !== p.txid) continue; // corpo alterado: assinar seria usar a chave de novo
      const chave = await this.#mestraDaChave(state.keys[addrHex]), digest = await sighash(assinado, p.posicao);
      this.#checkSession(master, state);
      const sigs = [await wotsSign(...chave, digest)];
      const entradas = us.map((u) => { const [txid, i] = u.key.split(':'); return { prevTxid: fromHex(txid), prevIndex: +i, value: u.value, ordem: txid + (+i).toString(16).padStart(2, '0') }; }).sort((a, b) => (a.ordem < b.ordem ? -1 : 1));
      for (let i = 0; i < entradas.length; i += 255) {
        const inputs = entradas.slice(i, i + 255), soma = inputs.reduce((s, e) => s + e.value, 0);
        prontas.push(encodeTx({ version: 5, coinbase: null, inputs, posicao: p.posicao, morta: p.bytes, corpo: p.corpo, sigs, outputs: [{ value: soma - taxaDestravar(soma), ...p.corpo.devolucao }] }));
      }
    }
    return prontas;
  }

  /** Devoluções prontas: uma por pagamento morto, com todas as moedas de uso único que sobraram dele. */
  async #devolverPresas(chain, moedas) {
    const { master, state } = this, prontas = [], porPagamento = new Map();
    for (const u of moedas) { const p = this.#devolvivel(chain, u); if (p) porPagamento.set(p.txid, p); }
    for (const { txid, bytes, corpo } of porPagamento.values()) {
      // A chave só pode repetir a assinatura que já fez: o corpo guardado tem de ser exatamente o daquele pagamento.
      if (toHex(await sha256(bytes)) !== txid) continue;
      const vivas = corpo.inputs.flatMap((e, posicao) => { const u = e.nSigs && chain.utxo.get(outKey(toHex(e.prevTxid), e.prevIndex)); return u && u.chave === undefined ? [{ e, u, posicao }] : []; });
      if (vivas.some(({ u }) => state.keys[u.addrHex]?.used !== txid || (u.coinbase && chain.height + 1 - u.height < chain.net.coinbaseMaturity))) continue;
      const inputs = [];
      for (const { e, u, posicao } of vivas) {
        const digest = await sighash(fromHex(txid), posicao), chave = await this.#mestraDaChave(state.keys[u.addrHex]);
        this.#checkSession(master, state);
        inputs.push({ prevTxid: e.prevTxid, prevIndex: e.prevIndex, posicao, sigs: [await wotsSign(...chave, digest)] });
      }
      const soma = vivas.reduce((s, { u }) => s + u.value, 0);
      prontas.push(encodeTx({ version: 4, coinbase: null, inputs, morta: bytes, corpo, outputs: [{ value: soma - taxaDestravar(soma), ...corpo.devolucao }] }));
    }
    return prontas;
  }

  /** Taxa de recuperar tudo o que está travado, em kostab: 0,01% de cada recuperação. */
  taxaDasTravadas(chain) {
    const grupos = new Map();
    for (const u of this.coins(chain).travadas) { const g = u.segundo ? u.addrHex : u.chave === undefined ? this.state.keys[u.addrHex].used : u.key; grupos.set(g, (grupos.get(g) ?? 0) + u.value); }
    return [...grupos.values()].reduce((s, v) => s + taxaDestravar(v), 0);
  }

  #assinadaPor(u) { return this.state.chavesDeRaiz?.[`${nomeDaRaiz(u.type, u.addrHex)}:${u.chave}`]; }

  /**
   * Moedas presas numa chave que já assinou: devolve prontos para enviar os destravamentos (moedas de raiz) e as
   * devoluções (moedas de uso único). Repete a mesma assinatura antiga, nunca uma nova.
   */
  async destravarPresas(chain) {
    if (chain.trabalhoSuficiente === false) throw new Error(BAIXANDO_CADEIA);
    const { master, state } = this;
    if (!master) throw new Error('Carteira trancada');
    await this.sincronizarRaizes(chain, { agora: true });
    const { travadas } = this.coins(chain), prontas = [...await this.#devolverPresas(chain, travadas.filter((u) => u.chave === undefined && !u.segundo)), ...await this.#recuperarSegundos(chain, travadas.filter((u) => u.segundo))], naFila = chain._mempoolSpent();
    for (const { key, ...u } of travadas.filter((u) => u.chave !== undefined)) {
      if (naFila.has(key) || (u.coinbase && chain.height + 1 - u.height < chain.net.coinbaseMaturity)) continue;
      const p = this.#assinadaPor(u), resumo = state.raizes.find((r) => r.tipo === u.type && r.addr === u.addrHex);
      const raiz = await abrirRaiz(master, resumo, [u.chave]), [txid, idx] = key.split(':'), [gasto, gastoIdx] = p.gasto.split(':');
      const morta = p.gasto === key ? this.#corpoMorto(chain, p, key) : null;
      if (p.gasto === key && !morta) continue;
      const msg = await sighashRaiz(fromHex(p.txid), p.indice, fromHex(gasto), +gastoIdx, u.type, u.addr, u.chave);
      this.#checkSession(master, state);
      prontas.push(encodeTx({
        version: 3, coinbase: null,
        inputs: [{ prevTxid: fromHex(txid), prevIndex: +idx, chave: u.chave, prova: { txid: fromHex(p.txid), indice: p.indice, gastoTxid: fromHex(gasto), gastoIndice: +gastoIdx, sig: await wotsSign(raiz.mestra, u.chave, msg), nos: raiz.caminho(u.chave), morta } }],
        outputs: [{ value: u.value - taxaDestravar(u.value), type: u.type, addr: u.addr }],
      }));
    }
    return prontas;
  }

  /** Endereços para receber. Troca automaticamente os que já receberam algo. */
  receiveAddresses(chain, n = 2, { exclude = null } = {}) {
    const { master, state } = this;
    const request = this.#receiveRequest.then(() => {
      this.#checkSession(master, state);
      return this.#receiveAddresses(chain, n, exclude);
    });
    this.#receiveRequest = request.catch(() => {});
    return request;
  }

  async #receiveAddresses(chain, n, exclude) {
    const seen = new Set([...chain.utxo.values()].map((u) => u.addrHex));
    for (const outs of chain.allOutputs?.values?.() || []) for (const o of outs || []) if (o?.addr) seen.add(toHex(o.addr));
    if (exclude) seen.add(exclude);
    for (const m of chain.mempool.values()) for (const o of m.tx.outputs) seen.add(toHex(o.addr));
    for (const { bytes } of chain.savedPayments.values()) {
      try { for (const o of decodeTx(bytes).tx.outputs) seen.add(toHex(o.addr)); }
      catch { /* registro local ilegível */ }
    }
    const fresh = this.state.receive.filter((h) => !seen.has(h) && !this.state.keys[h]?.used);
    while (fresh.length < n) {
      const hex = toHex(await this.newAddress('receber'));
      if (!seen.has(hex) && !this.state.keys[hex]?.used) fresh.push(hex);
    }
    if (fresh.join() !== this.state.receive.join()) { this.state.receive = fresh; this.save(); }
    return fresh.map(fromHex);
  }

  // ------------------------------------------------------------ saldo (lido da cadeia)

  coins(chain) {
    const spentInMempool = chain._mempoolSpent();
    const out = { spendable: [], immature: [], incoming: [], travadas: [], aguardando: [], outgoing: 0 };
    for (const [k, u] of chain.utxo) {
      if (!this.isMine(u.addrHex)) continue;
      const item = { key: k, ...u, confirmations: chain.height - u.height + 1 };
      if (spentInMempool.has(k)) continue;
      if (this.state.keys[u.addrHex]?.used) { if (this.#devolvivel(chain, item)) out.travadas.push(item); else if (this.#segundo(chain, item)) out.travadas.push({ ...item, segundo: true }); continue; }
      if (chain.trabalhoSuficiente === false) { out.incoming.push({ ...item, confirmations: 0 }); continue; }
      if (u.chave !== undefined) {
        const antes = this.#assinadaPor(u);
        // A chave já assinou. Outra moeda, ou um pagamento que nunca mais vale: destrava. Senão, o pagamento assinado
        // ainda pode entrar: a moeda não pode pagar outra coisa, mas continua à vista.
        if (antes) { (antes.gasto !== k || this.#corpoMorto(chain, antes, k) ? out.travadas : out.aguardando).push(item); continue; }
        if (chain.height + 1 - u.height < MATURIDADE_RAIZ) { out.immature.push(item); continue; }
      }
      if (u.coinbase && chain.height + 1 - u.height < chain.net.coinbaseMaturity) out.immature.push(item);
      else out.spendable.push(item);
    }
    for (const m of chain.mempool.values()) {
      m.tx.outputs.forEach((o, i) => { if (this.isMine(toHex(o.addr))&&!spentInMempool.has(outKey(m.txidHex,i))&&!this.state.keys[toHex(o.addr)]?.used) out.incoming.push({ key: outKey(m.txidHex, i), value: o.value, addrHex: toHex(o.addr), unconfirmed: true, ...(TIPOS_RAIZ.has(o.type) ? { raizNaFila: true } : {}) }); });
    }
    return out;
  }

  balance(chain) {
    const c = this.coins(chain);
    const sum = (a) => a.reduce((s, x) => s + x.value, 0);
    return { spendable: sum(c.spendable), immature: sum(c.immature), travado: sum(c.travadas), aguardando: sum(c.aguardando), bonded: 0, incoming: sum(c.incoming), coins: c };
  }

  // ------------------------------------------------------------ pagar

  /**
   * Monta e assina uma transação: `amount` kostab para `toAddr`, troco para um endereço novo.
   * Usa também saídas recebidas ainda pendentes (mempool), para poder passar adiante offline.
   */
  async pay(chain, toAddr, amount, fee = 0, options = {}) {
    return this.#withPayment(() => this.#signPayment(chain, toAddr, amount, fee, options));
  }

  pendingPayments(channel) {
    return (this.state.paymentIntents ?? []).filter(payment => payment.channel === channel)
      .map(({ txidHex, amount, to, fee, toType }) => ({ txidHex, amount, to, fee, ...(toType ? { toType } : {}) }));
  }

  async resumePayment(chain, txidHex, channel = null) {
    return this.#withPayment(() => this.#resumePayment(chain, txidHex, channel));
  }

  async #withPayment(operation) {
    if (!this.master) throw new Error('Carteira trancada');
    if (this.#paymentInProgress) throw new Error('Já existe um pagamento sendo assinado');
    this.#paymentInProgress = true;
    try { return await operation(); }
    finally { this.#paymentInProgress = false; }
  }

  #checkSession(master, state) {
    if (!master || this.master !== master || this.state !== state) throw new Error('A sessão da carteira mudou');
  }

  _syncUsedFromChain(chain, { persist = true } = {}) {
    if (!this.state?.keys || !chain?.allOutputs) return;
    let changed = false;
    const daCadeia = (txid) => chain.txLoc?.get(txid);
    const markSpentInputs = (tx, txidHex, solta = false) => {
      if (!tx || tx.coinbase) return;
      for (const [indice, inp] of (tx.inputs || []).entries()) {
        const prev = chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex];
        if (!prev?.addr) continue;
        const addrHex = toHex(prev.addr);
        if (inp.chave !== undefined) {
          if (inp.prova || !this.state.raizes?.some((r) => r.tipo === prev.type && r.addr === addrHex)) continue;
          const nome = `${nomeDaRaiz(prev.type, addrHex)}:${inp.chave}`;
          if (solta && !this.state.gastosDeRaiz?.[txidHex]) { this.#guardarGasto(tx, txidHex); changed = true; }
          if (!this.state.chavesDeRaiz?.[nome]) { (this.state.chavesDeRaiz ??= {})[nome] = { txid: txidHex, indice, gasto: outKey(toHex(inp.prevTxid), inp.prevIndex) }; changed = true; }
          continue;
        }
        const k = this.state.keys[addrHex];
        if (!k) continue;
        // guarda qual pagamento a chave assinou: se ele morrer, é por ele que a moeda volta
        if (!k.used || (k.used === true && tx.version === 2)) { k.used = txidHex; changed = true; }
        if (solta && tx.devolucao && !this.state.gastosDeRaiz?.[txidHex]) { this.#guardarGasto(tx, txidHex); changed = true; }
      }
    };
    if (Array.isArray(chain.best)) {
      for (const hex of chain.best) {
        const entry = chain.entries?.get(hex);
        if (!entry?.txs) continue;
        for (const t of entry.txs) markSpentInputs(t.tx, t.txidHex);
      }
    }
    // Blocos que saíram da cadeia: a chave que assinou lá não pode assinar outra coisa aqui. Vale também para quem ainda
    // não tem raiz: a moeda de uso único de um pagamento perdido volta pela devolução.
    if (chain.net?.raiz && chain.entries) {
      const naCadeia = new Set(chain.best);
      for (const [hex, entry] of chain.entries) if (!naCadeia.has(hex)) for (const t of entry.txs) if (t.tx.version === 2 && daCadeia(t.txidHex) === undefined) markSpentInputs(t.tx, t.txidHex, true);
    }
    if (chain.mempool) {
      for (const m of chain.mempool.values()) markSpentInputs(m.tx, m.txidHex);
    }
    // Confirmado há muito tempo: o corpo não faz mais falta.
    for (const id of Object.keys(this.state.gastosDeRaiz ?? {})) if (chain.height - (daCadeia(id) ?? Infinity) > 1_000) { delete this.state.gastosDeRaiz[id]; changed = true; }
    if (changed && persist) this.save();
  }

  async #signPayment(chain, toAddr, amount, fee, { eligibleKeys = null, channel = null, toType = 0, semHistorico = false, propria = false }) {
    const { master, state } = this;
    if(!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(amount+fee))throw new Error('Valor ou taxa inválida');
    if (chain.trabalhoSuficiente === false) throw new Error(BAIXANDO_CADEIA);
    const to = toHex(toAddr);
    // Passar o próprio saldo para o Endereço Raiz é o que permite comprar e duelar: só para ele, e só quando pedido.
    if (this.isMine(to) && !(propria && state.raizes?.some((r) => r.tipo === toType && r.addr === to))) throw new Error('Esse endereço é da sua própria carteira');
    if (state.paymentIntents?.some(payment => payment.to === to)) throw new Error(PAYMENT_RESERVED);
    const comRaiz = raizAtiva(chain), paraRaiz = TIPOS_RAIZ.has(toType);
    if (paraRaiz && !comRaiz) throw new Error('Este tipo de endereço ainda não está ativo na rede');
    if (!paraRaiz && addressAlreadyReceived(chain, to)) throw new Error(ENDERECO_USADO);
    if (paraRaiz) {
      // Os nós recusariam depois de assinado, e a chave já estaria gasta: confere antes.
      if (amount < MIN_RAIZ_NOS) throw new Error(VALOR_MINIMO_RAIZ);
      const naFila = [...chain.mempool.values()].reduce((n, m) => n + m.tx.outputs.filter((o) => o.type === toType && toHex(o.addr) === to).length, 0);
      if ((chain.raizes.get(nomeDaRaiz(toType, to))?.comum ?? 0) + naFila >= inicioFilaCoinbase(toType)) throw new Error(RAIZ_CHEIA);
    }
    if (comRaiz) { await this.sincronizarRaizes(chain, { agora: true }); this.#checkSession(master, state); }
    // Proteção W-OTS+ multi-dispositivo: marca como usadas quaisquer chaves já gastas na cadeia ou mempool.
    this._syncUsedFromChain(chain);
    const c = this.coins(chain);
    const candidates = channel === 'internet' ? c.spendable : [...c.spendable, ...c.incoming.filter(u=>!u.raizNaFila)];
    let pool = candidates.filter(u=>!eligibleKeys||eligibleKeys.has(u.key)).sort((a, b) => b.value - a.value);
    // Moeda de endereço fixo só sai com o histórico conferido, ou se a pessoa mandar assim mesmo. As outras seguem.
    const saldoTodo = pool.reduce((s, u) => s + BigInt(u.value), 0n);
    if (comRaiz && this.buscarOrfas && !semHistorico) pool = pool.filter((u) => u.chave === undefined || this.#conferida(`${nomeDaRaiz(u.type, u.addrHex)}:${u.chave}`, chain));
    const esperando = saldoTodo - pool.reduce((s, u) => s + BigInt(u.value), 0n);
    const neededBig = BigInt(amount) + BigInt(fee);
    const escolher = (ordem) => {
      const picked = [], usados = new Set();
      let soma = 0n, bytes = 200;
      for (const u of ordem) {
        if (soma >= neededBig || picked.length >= 40) break; // 40 × 1.154 B cabe no limite de 64 KB por transação
        const dona = u.chave === undefined ? u.addrHex : `${nomeDaRaiz(u.type, u.addrHex)}:${u.chave}`;
        if (state.keys[u.addrHex]?.used || usados.has(dona) || bytes + bytesDaEntrada(u) > MAX_BYTES_PAGAMENTO) continue;
        usados.add(dona); bytes += bytesDaEntrada(u); // one WOTS signature per key, including within one payment
        picked.push(u); soma += BigInt(u.value);
      }
      return { picked, soma };
    };
    let escolha = null;
    if (comRaiz) {
      // Pagamento determinístico: da menor para a maior, empate pela referência. Junta moedas pequenas, e dois
      // aparelhos escolhem igual. Se 40 pequenas não bastam, começa pelas maiores, como sempre foi.
      pool.sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1));
      // Um tipo só sempre que basta: menos coisa pode matar o pagamento, e recuperar fica mais simples. Primeiro as de uso único, depois as de raiz, e só então misturadas.
      // Num endereço de uso único com várias moedas, a chave só paga com uma: a maior. Sem isso, 1 kostab mandado para
      // lá faria a carteira gastar a chave com ele.
      const maior = new Map();
      for (const u of pool) if (u.chave === undefined && !maior.has(u.addrHex)) maior.set(u.addrHex, u);
      const crescente = pool.filter((u) => u.chave !== undefined || maior.get(u.addrHex) === u).sort((a, b) => a.value - b.value || (a.key < b.key ? -1 : 1));
      const porTipo = (l) => [l.filter((u) => u.chave === undefined), l.filter((u) => u.chave !== undefined), l], livres = crescente.filter((u) => !this.ancoras.has(u.key));
      const grupos = livres.length === crescente.length ? porTipo(crescente) : [...porTipo(livres), ...porTipo(crescente)];
      for (const g of grupos.flatMap((g) => [g, [...g].reverse()])) { escolha = escolher(g); if (escolha.soma >= neededBig) break; escolha = null; }
    }
    const { picked, soma: totalBig } = escolha ?? escolher(pool);
    const total = Number(totalBig);
    if (totalBig < neededBig && esperando > 0n && saldoTodo >= neededBig) throw new Error(HISTORICO_PENDENTE);
    if (totalBig < neededBig) throw new Error(`Saldo disponível insuficiente (${total} < ${amount + fee} kostab)`);
    const change = total - amount - fee;
    const payment = { t: Date.now(), amount, to, fee, channel, inputs: picked.map(({ key, addrHex, chave, type }) => ({ key, addr: addrHex, ...(chave === undefined ? {} : { tipo: type, chave }) })) };
    if (paraRaiz) payment.toType = toType;
    let chaveDoTroco = null;
    if (change > 0 && !comRaiz) payment.change = { value: change, addr: toHex(await this.newAddress('troco')) };
    else if (change > 0) {
      const codigo = await codigoDoTroco(paymentTransaction(payment), change);
      payment.change = { value: change, addr: toHex(await wotsLookupAddress(await mestraDoTroco(master, codigo), 0)) };
      chaveDoTroco = { index: 0, troco: toHex(codigo), used: null, label: 'troco' };
    }
    let chaveDaDevolucao = null;
    if (comRaiz && payment.inputs.some((e) => !e.tipo)) {
      const codigo = await codigoDaDevolucao(paymentTransaction(payment));
      payment.devolucao = await enderecoDaDevolucao(master, codigo);
      chaveDaDevolucao = { index: 0, devolucao: toHex(codigo), used: null, label: 'devolucao' };
    }
    const tx = paymentTransaction(payment);
    const txid = await txidOf(tx);
    payment.txidHex = toHex(txid);
    this.#checkSession(master, state);
    const deRaiz = payment.inputs.flatMap((e, indice) => (e.tipo ? [[`${nomeDaRaiz(e.tipo, e.addr)}:${e.chave}`, { txid: payment.txidHex, indice, gasto: e.key }]] : []));
    if (deRaiz.some(([nome]) => state.chavesDeRaiz?.[nome])) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
    const keys = payment.inputs.filter((e) => !e.tipo).map(({ addr }) => state.keys[addr]);
    if (keys.some(key => !key || key.used)) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
    // A autorização original e as marcas W-OTS+ chegam juntas ao armazenamento.
    const previousIntents = state.paymentIntents;
    const previousMarks = keys.map(key => key.used), previousRoots = state.chavesDeRaiz, previousBodies = state.gastosDeRaiz;
    if (deRaiz.length) state.chavesDeRaiz = { ...previousRoots, ...Object.fromEntries(deRaiz) };
    if (tx.version === 2) { state.gastosDeRaiz = { ...previousBodies }; this.#guardarGasto(tx, payment.txidHex); }
    if (chaveDaDevolucao) state.keys[payment.devolucao] ??= chaveDaDevolucao;
    if (chaveDoTroco) state.keys[payment.change.addr] ??= chaveDoTroco;
    state.paymentIntents = [payment, ...(previousIntents ?? [])];
    for (const key of keys) key.used = payment.txidHex;
    try { this.save(); }
    catch (error) {
      keys.forEach((key, i) => { key.used = previousMarks[i]; });
      state.paymentIntents = previousIntents;
      if (deRaiz.length) state.chavesDeRaiz = previousRoots;
      if (tx.version === 2) state.gastosDeRaiz = previousBodies;
      if (chaveDaDevolucao) delete state.keys[payment.devolucao];
      if (chaveDoTroco) delete state.keys[payment.change.addr];
      throw error;
    }
    this.#checkSession(master, state);
    return this.#finishPayment(payment, tx, txid, master, state);
  }

  /**
   * Pagamento de duas pessoas (venda ou duelo de Blokita): assina só as entradas que são minhas, todas de raiz, e
   * devolve o pagamento com elas no lugar. Não envia. Quem chama confere antes o que sai e o que entra.
   * A marca da chave e o corpo do pagamento são gravados antes de assinar. Repetir o mesmo pagamento repete a mesma
   * assinatura; outro pagamento com a mesma chave é recusado.
   */
  async assinarJunto(chain, corpo) { return this.#withPayment(() => this.#assinarJunto(chain, corpo)); }

  async #assinarJunto(chain, corpo) {
    const { master, state } = this;
    if (chain.trabalhoSuficiente === false) throw new Error(BAIXANDO_CADEIA);
    if (!raizAtiva(chain)) throw new Error('Este tipo de endereço ainda não está ativo na rede');
    if (corpo.version !== 2) throw new Error(PAYMENT_MISMATCH);
    await this.sincronizarRaizes(chain, { agora: true }); this.#checkSession(master, state);
    const txid = await txidOf(corpo), txidHex = toHex(txid), naFila = chain._mempoolSpent(), vistas = new Set(), minhas = [];
    let soma = 0n;
    for (const [i, e] of corpo.inputs.entries()) {
      const key = outKey(toHex(e.prevTxid), e.prevIndex), u = chain.utxo.get(key);
      if (!u || naFila.has(key) || vistas.has(key) || u.chave === undefined || u.chave !== e.chave || chain.height + 1 - u.height < MATURIDADE_RAIZ ||
          (u.coinbase && chain.height + 1 - u.height < chain.net.coinbaseMaturity)) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
      vistas.add(key); soma += BigInt(u.value);
      const resumo = state.raizes?.find((r) => r.tipo === u.type && r.addr === u.addrHex);
      if (!resumo) continue;
      const nome = `${nomeDaRaiz(u.type, u.addrHex)}:${u.chave}`, antes = state.chavesDeRaiz?.[nome];
      if (antes && (antes.txid !== txidHex || antes.indice !== i || antes.gasto !== key)) throw new Error('Esta moeda já assinou outro pagamento');
      if (!antes && this.buscarOrfas && !this.#conferida(nome, chain)) throw new Error(HISTORICO_PENDENTE);
      minhas.push({ i, e, key, u, nome, resumo });
    }
    if (!minhas.length) throw new Error(PAYMENT_MISMATCH);
    const pedidos = new Map();
    for (const o of corpo.outputs) {
      soma -= BigInt(o.value);
      if (!TIPOS_RAIZ.has(o.type)) continue;
      if (o.value < MIN_RAIZ_NOS) throw new Error(VALOR_MINIMO_RAIZ);
      const n = nomeDaRaiz(o.type, toHex(o.addr)); pedidos.set(n, [(pedidos.get(n)?.[0] ?? 0) + 1, o.type]);
    }
    if (soma < 0n) throw new Error(PAYMENT_MISMATCH);
    // Os nós recusariam depois de assinado, e a chave já estaria gasta: confere antes.
    for (const [n, [q, tipo]] of pedidos) {
      const fila = [...chain.mempool.values()].reduce((s, m) => s + m.tx.outputs.filter((o) => o.type === tipo && nomeDaRaiz(o.type, toHex(o.addr)) === n).length, 0);
      if ((chain.raizes.get(n)?.comum ?? 0) + fila + q > inicioFilaCoinbase(tipo)) throw new Error(RAIZ_CHEIA);
    }
    const abertas = new Map();
    for (const { nome, resumo } of minhas) {
      const n = nomeDaRaiz(resumo.tipo, resumo.addr);
      if (nome && !abertas.has(n)) abertas.set(n, await abrirRaiz(master, resumo, minhas.filter((m) => m.resumo === resumo).map((m) => m.u.chave)));
    }
    this.#checkSession(master, state);
    const marcas = state.chavesDeRaiz, corpos = state.gastosDeRaiz;
    state.chavesDeRaiz = { ...marcas, ...Object.fromEntries(minhas.map(({ i, key, nome }) => [nome, { txid: txidHex, indice: i, gasto: key }])) };
    state.gastosDeRaiz = { ...corpos }; this.#guardarGasto(corpo, txidHex);
    try { this.save(); } catch (error) { state.chavesDeRaiz = marcas; state.gastosDeRaiz = corpos; throw error; }
    const tx = { ...corpo, grupos: [], inputs: corpo.inputs.map((e) => ({ ...e })) };
    for (const { i, e, u, resumo } of minhas) {
      const raiz = abertas.get(nomeDaRaiz(resumo.tipo, resumo.addr));
      const sig = await wotsSign(raiz.mestra, u.chave, await sighashRaiz(txid, i, e.prevTxid, e.prevIndex, u.type, u.addr, u.chave));
      this.#checkSession(master, state);
      Object.assign(tx.inputs[i], { sigs: [sig], nos: raiz.caminho(u.chave) });
    }
    return { tx, txidHex, minhas: minhas.map((m) => m.i) };
  }

  /** Guarda os bytes de um pagamento de duas pessoas já completo, para poder enviar de novo. */
  guardarAssinado({ txidHex, bytes, amount, to, fee }) {
    const antes = this.state.sent;
    this.state.sent = [{ t: Date.now(), txidHex, bytes: toBase64(bytes), amount, to, fee }, ...antes.filter((row) => row.txidHex !== txidHex)].slice(0, 100);
    try { this.save(); } catch (error) { this.state.sent = antes; throw error; }
  }

  /** Chave só para anunciar e conversar no mercado de Blokitas. Sai das 17 palavras e não gasta nada. */
  async vozDoMercado() {
    if (!this.master) throw new Error('Carteira trancada');
    const sk = await taggedHash('blokun/mercado/voz/v1', this.master);
    return { sk, pub: toHex(globalThis.nobleSchnorr.schnorr.getPublicKey(sk)) };
  }
  /**
   * Prova de que uma moeda de raiz é minha, sem assinar nada: o endereço da chave dela e o caminho até a raiz. Só quem
   * criou a raiz sabe esses números antes do gasto, e eles são públicos depois dele. Nenhuma chave é usada.
   */
  async provaDaMoeda(chain, key) {
    if (!this.master) throw new Error('Carteira trancada');
    const u = chain.utxo.get(key), resumo = u && this.state.raizes?.find((r) => r.tipo === u.type && r.addr === u.addrHex);
    if (!resumo) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
    const raiz = await abrirRaiz(this.master, resumo, [u.chave]);
    return concatBytes(await wotsLookupAddress(raiz.mestra, u.chave), ...raiz.caminho(u.chave));
  }

  /** Jogada fechada de um duelo, guardada antes de o outro jogador ver o lacre: sem ela não dá para abrir. */
  guardarJogada(lacre, segredo) {
    const antes = this.state.jogadas;
    this.state.jogadas = Object.fromEntries([...Object.entries(antes ?? {}).filter(([k]) => k !== lacre), [lacre, segredo]].slice(-200));
    try { this.save(); } catch (error) { this.state.jogadas = antes; throw error; }
  }
  jogadaDe(lacre) { return this.state.jogadas?.[lacre] ?? null; }

  async #resumePayment(chain, txidHex, channel) {
    const { master, state } = this;
    const payment = state.paymentIntents?.find(row => row.txidHex === txidHex && row.channel === channel);
    if (!payment) throw new Error(PAYMENT_MISMATCH);
    const tx = paymentTransaction(payment);
    const txid = await txidOf(tx);
    if (toHex(txid) !== txidHex) throw new Error(PAYMENT_MISMATCH);
    const durable = this.store.load();
    const keys = payment.inputs.map(({ addr }) => state.keys[addr]);
    const marcada = (s, { addr, tipo, chave, key }) => { const m = s.chavesDeRaiz?.[`${nomeDaRaiz(tipo, addr)}:${chave}`]; return m?.txid === txidHex && m.gasto === key; };
    if (!durable?.paymentIntents?.some(row => row.txidHex === txidHex) ||
        new Set(payment.inputs.map(({ addr, tipo, chave }) => `${tipo ?? 1}:${addr}:${chave ?? ''}`)).size !== payment.inputs.length ||
        payment.inputs.some((e, i) => (e.tipo ? !marcada(state, e) || !marcada(durable, e) : keys[i]?.used !== txidHex || durable.keys?.[e.addr]?.used !== txidHex))) {
      throw new Error(PAYMENT_MISMATCH);
    }
    const height = chain.txLoc.get(txidHex);
    const known = chain.mempool.get(txidHex) ?? (height == null ? null : chain.entryAt(height)?.txs.find(row => row.txidHex === txidHex));
    if (known) return this.#saveSignedPayment(payment, known.bytes, master, state);
    if (!payment.toType && addressAlreadyReceived(chain, payment.to)) throw new Error(ENDERECO_USADO);

    const spent = chain._mempoolSpent();
    let total = 0n;
    for (const [i, { key, addr, tipo, chave }] of payment.inputs.entries()) {
      const output = chain._findOutput(key);
      if (!output || spent.has(key) || (channel === 'internet' && output.unconfirmed) ||
          (output.coinbase && chain.height + 1 - output.height < chain.net.coinbaseMaturity)) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
      if (output.addrHex !== addr) throw new Error(PAYMENT_MISMATCH);
      if (tipo) {
        // Uma reorganização pode ter dado outra chave à moeda: este pagamento não vale mais nesta cadeia.
        if (output.type !== tipo || output.chave !== chave || chain.height + 1 - output.height < MATURIDADE_RAIZ) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
      } else if (!Number.isSafeInteger(keys[i].index) || keys[i].index < 0 ||
          toHex(await wotsLookupAddress(...await this.#mestraDaChave(keys[i]))) !== addr) throw new Error(PAYMENT_MISMATCH);
      total += BigInt(output.value);
    }
    if (total !== BigInt(payment.amount) + BigInt(payment.fee) + BigInt(payment.change?.value ?? 0)) throw new Error(PAYMENT_MISMATCH);
    this.#checkSession(master, state);
    return this.#finishPayment(payment, tx, txid, master, state);
  }

  /** [chave-mestra, índice] de uma chave de uso único: da lista da carteira, ou a do troco de um pagamento. */
  async #mestraDaChave(key) { return [key.troco ? await mestraDoTroco(this.master, fromHex(key.troco)) : key.devolucao ? await mestraDoTroco(this.master, fromHex(key.devolucao), 'devolucao') : this.master, key.index]; }

  async #finishPayment(payment, tx, txid, master, state) {
    const abertas = new Map();
    for (const r of state.raizes ?? []) {
      const chaves = payment.inputs.filter((e) => e.tipo === r.tipo && e.addr === r.addr).map((e) => e.chave);
      if (!chaves.length) continue;
      const raiz = await abrirRaiz(master, r, chaves);
      abertas.set(nomeDaRaiz(r.tipo, r.addr), raiz);
      if (chaves.length > 1) tx.grupos.push({ tipo: r.tipo, addr: fromHex(r.addr), nos: multiprova(raiz, chaves) });
      else tx.inputs[payment.inputs.findIndex((e) => e.tipo === r.tipo && e.addr === r.addr)].nos = raiz.caminho(chaves[0]);
    }
    for (const [i, e] of payment.inputs.entries()) {
      const inp = tx.inputs[i];
      const digest = e.tipo ? await sighashRaiz(txid, i, inp.prevTxid, inp.prevIndex, e.tipo, fromHex(e.addr), e.chave) : await sighash(txid, i);
      this.#checkSession(master, state);
      if (e.tipo) inp.sig = await wotsSign(abertas.get(nomeDaRaiz(e.tipo, e.addr)).mestra, e.chave, digest);
      else inp.sig = await wotsSign(...await this.#mestraDaChave(state.keys[e.addr]), digest);
    }
    return this.#saveSignedPayment(payment, encodeTx(tx), master, state);
  }

  #saveSignedPayment({ t, txidHex, amount, to, fee, channel }, bytes, master, state) {
    this.#checkSession(master, state);
    const previous = state.sent, previousIntents = state.paymentIntents;
    const entry = { t, txidHex, bytes: toBase64(bytes), amount, to, fee };
    if (channel) entry.channel = channel;
    state.sent = [entry, ...previous.filter(row => row.txidHex !== txidHex)].slice(0, 100);
    state.paymentIntents = previousIntents.filter(row => row.txidHex !== txidHex);
    // A gravação troca o pagamento preparado pelos bytes assinados de uma vez.
    try { this.save(); }
    catch (error) { state.sent = previous; state.paymentIntents = previousIntents; throw error; }
    return { bytes, txidHex };
  }

  /**
   * Histórico da carteira, lido da cadeia: minerado, recebido e enviado (mais os pendentes).
   * Cada item: { kind, value, fee?, height|null, time, txid, confirmations }
   */
  history(chain, limit = 60, { includeUnverified = false } = {}) {
    const out = [];
    const onlineSent = new Map((this.state.sent ?? []).filter(row => row.channel === 'internet').map(row => [row.txidHex, row]));
    const classify = (t, height, time) => {
      let inMine = 0, outMine = 0, outOther = 0, inOther = 0;
      if (!t.tx.coinbase) {
        for (const inp of t.tx.inputs) {
          const o = chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex];
          if (o && this.isMine(toHex(o.addr))) inMine += o.value; else if (o) inOther += o.value;
        }
      }
      for (const o of t.tx.outputs) { if (this.isMine(toHex(o.addr))) outMine += o.value; else outOther += o.value; }
      const base = { height, time, txid: t.txidHex, confirmations: height == null || chain.trabalhoSuficiente === false ? 0 : chain.height - height + 1 };
      if (t.tx.coinbase) { if (outMine) out.push({ ...base, kind: 'minerado', value: outMine }); return; }
      if (inMine && t.tx.version >= 3) out.push({ ...base, kind: 'destravado', value: outMine, fee: inMine - outMine });
      // Pagamento de duas pessoas (Blokita): conta o que mudou no meu saldo. A taxa é de quem comprou.
      else if (inMine && inOther) out.push(outMine >= inMine ? { ...base, kind: 'recebido', value: outMine - inMine } : { ...base, kind: 'enviado', value: outOther - inOther, fee: inMine + inOther - outMine - outOther });
      else if (inMine) out.push({ ...base, kind: 'enviado', value: outOther, fee: inMine - outMine - outOther });
      else if (outMine) out.push({ ...base, kind: 'recebido', value: outMine });
    };
    if (includeUnverified) {
      for (const row of [...chain.savedPayments.values()].reverse()) {
        if (chain.txLoc.has(row.hex) || chain.mempool.has(row.hex) || onlineSent.has(row.hex)) continue;
        let tx;
        try { ({ tx } = decodeTx(row.bytes)); } catch { continue; }
        const value = tx.outputs.filter(o => this.isMine(toHex(o.addr))).reduce((sum, o) => sum + o.value, 0);
        if (value > 0) out.push({ txid: row.hex, value, kind: 'recebido', height: null,
          validation: chain.pendingTx.has(row.hex) ? 'waiting' : 'rejected' });
      }
    }
    for (const [txid, row] of onlineSent) {
      if (chain.txLoc.has(txid) || chain.mempool.has(txid)) continue;
      out.push({ txid, value: row.amount, kind: 'enviado', height: null, time: Math.floor(row.t / 1000), confirmations: 0,
        validation: chain.pendingTx.has(txid) ? 'waiting' : 'rejected' });
    }
    for (const m of chain.mempool.values()) classify(m, null, Math.floor(m.t / 1000));
    for (let h = chain.height; h >= 1 && out.length < limit; h--) {
      const e = chain.entryAt(h);
      for (const t of [...e.txs].reverse()) classify(t, h, e.header.time);
    }
    return out.slice(0, limit);
  }

  /** Chave dedicada para receber a recompensa de mineração (reaproveita antes as pré-geradas ao trancar). */
  async minerAddress() {
    while (this.state.minerPool?.length) {
      const hex = this.state.minerPool.shift();
      if (hex && !this.state.keys[hex]?.used) {
        this.save();
        return fromHex(hex);
      }
    }
    if (!this.master) throw new Error('Carteira trancada');
    return this.newAddress('minerar');
  }

  exportBackup() {
    return JSON.stringify({ blokunKeys: 2, network: NET.id, exportedAt: new Date().toISOString(), state: this.state }, null, 2);
  }

  importBackup(json) {
    const o = JSON.parse(json);
    if (o.blokunKeys !== 2 || !o.state) throw new Error('Arquivo não é um backup de chaves Blokun v2');
    this.#derivedAddresses = new Map();
    this.state = o.state;
    this.master = !this.state.lock && this.state.masterHex ? fromHex(this.state.masterHex) : null;
    this.secret = null;
    this.save();
  }

  sentTx(txidHex) { const s = this.state.sent.find((x) => x.txidHex === txidHex); return s ? fromBase64(s.bytes) : null; }
}

/** Mensagem única para endereço já usado (mostrada na carteira e no envio). */
export const VALOR_MINIMO_RAIZ = 'Para este endereço, envie pelo menos 0,01 BLUN.';
/** Falta um relay que guarde o histórico: a tela oferece "Enviar mesmo assim" (pay com semHistorico). */
export const HISTORICO_PENDENTE = 'Ainda não deu para conferir o histórico do seu endereço fixo. O mais seguro é esperar alguns minutos e tentar de novo.';
export const RAIZ_CHEIA = 'Este endereço já recebeu todos os pagamentos que podia. Peça um novo a quem vai receber.';
export const ENDERECO_USADO = 'Esse endereço já recebeu um pagamento. No Blokun cada endereço vale para um recebimento só (segurança pós-quântica): peça um endereço novo a quem vai receber.';

/** O endereço já apareceu como destino em algum bloco válido, na fila ou num pagamento guardado neste aparelho? */
export function addressAlreadyReceived(chain, addrHex) {
  for (const outs of chain.allOutputs?.values?.() || []) for (const o of outs) if (toHex(o.addr) === addrHex) return true;
  for (const m of chain.mempool?.values?.() || []) for (const o of m.tx.outputs) if (toHex(o.addr) === addrHex) return true;
  return false;
}
