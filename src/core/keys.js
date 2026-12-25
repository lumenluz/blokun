// Blokun — carteira de chaves da cadeia Blokun.
//
// Guarda a semente e as chaves de uso único (W-OTS+). Cada saída recebida mora num endereço
// novo; cada troco vai para outro endereço novo. Uma chave NUNCA assina duas mensagens
// diferentes: a carteira marca a chave como usada antes de assinar e só reassina a mesma
// transação (reenvio), nunca outra.
// O saldo NÃO fica guardado aqui: ele é lido da cadeia (UTXO) a cada momento.

import { toHex, fromHex, toBase64, fromBase64 } from './bytes.js';
import { generateSeed, seedToPhrase, phraseToSeed, deriveMaster } from './seed.js';
import { wotsKeygen, wotsLookupAddress, wotsSign, SIG_BYTES } from './wots.js';
import { decodeTx, encodeTx, txidOf, sighash, outKey } from './tx.js';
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
  const { inputs, to, amount, fee, change } = payment;
  if (!HEX_ADDRESS.test(to) || !Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(amount + fee) ||
      (change && (!HEX_ADDRESS.test(change.addr) || !Number.isSafeInteger(change.value) || change.value <= 0)) ||
      !Array.isArray(inputs) || !inputs.length || inputs.length > 40) throw new Error(PAYMENT_MISMATCH);
  const outputs = [{ value: amount, addr: fromHex(to) }];
  if (change) outputs.push({ value: change.value, addr: fromHex(change.addr) });
  return { coinbase: null, outputs, inputs: inputs.map(({ key, addr }) => {
    const ref = OUTPUT_REF.exec(key);
    if (!ref || +ref[2] > 255 || !HEX_ADDRESS.test(addr)) throw new Error(PAYMENT_MISMATCH);
    return { prevTxid: fromHex(ref[1]), prevIndex: +ref[2], sig: new Uint8Array(SIG_BYTES) };
  }) };
}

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

  constructor(store, { projectBatches = [] } = {}) {
    this.store = store;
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

  isMine(addrHex) { return !!this.state.keys[addrHex]; }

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
    const out = { spendable: [], immature: [], incoming: [], outgoing: 0 };
    for (const [k, u] of chain.utxo) {
      if (!this.isMine(u.addrHex)) continue;
      const item = { key: k, ...u, confirmations: chain.height - u.height + 1 };
      if (spentInMempool.has(k)||this.state.keys[u.addrHex]?.used) continue;
      if (chain.trabalhoSuficiente === false) { out.incoming.push({ ...item, confirmations: 0 }); continue; }
      if (u.coinbase && chain.height + 1 - u.height < chain.net.coinbaseMaturity) out.immature.push(item);
      else out.spendable.push(item);
    }
    for (const m of chain.mempool.values()) {
      m.tx.outputs.forEach((o, i) => { if (this.isMine(toHex(o.addr))&&!spentInMempool.has(outKey(m.txidHex,i))&&!this.state.keys[toHex(o.addr)]?.used) out.incoming.push({ key: outKey(m.txidHex, i), value: o.value, addrHex: toHex(o.addr), unconfirmed: true }); });
    }
    return out;
  }

  balance(chain) {
    const c = this.coins(chain);
    const sum = (a) => a.reduce((s, x) => s + x.value, 0);
    return { spendable: sum(c.spendable), immature: sum(c.immature), bonded: 0, incoming: sum(c.incoming), coins: c };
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
      .map(({ txidHex, amount, to, fee }) => ({ txidHex, amount, to, fee }));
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
    const markSpentInputs = (tx) => {
      if (!tx || tx.coinbase) return;
      for (const inp of tx.inputs || []) {
        const prev = chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex];
        if (!prev?.addr) continue;
        const addrHex = toHex(prev.addr);
        const k = this.state.keys[addrHex];
        if (k && !k.used) { k.used = true; changed = true; }
      }
    };
    if (Array.isArray(chain.best)) {
      for (const hex of chain.best) {
        const entry = chain.entries?.get(hex);
        if (!entry?.txs) continue;
        for (const t of entry.txs) markSpentInputs(t.tx);
      }
    }
    if (chain.mempool) {
      for (const m of chain.mempool.values()) markSpentInputs(m.tx);
    }
    if (changed && persist) this.save();
  }

  async #signPayment(chain, toAddr, amount, fee, { eligibleKeys = null, channel = null }) {
    const { master, state } = this;
    if(!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(amount+fee))throw new Error('Valor ou taxa inválida');
    if (chain.trabalhoSuficiente === false) throw new Error(BAIXANDO_CADEIA);
    const to = toHex(toAddr);
    if (this.isMine(to)) throw new Error('Esse endereço é da sua própria carteira');
    if (state.paymentIntents?.some(payment => payment.to === to)) throw new Error(PAYMENT_RESERVED);
    if (addressAlreadyReceived(chain, to)) throw new Error(ENDERECO_USADO);
    // Proteção W-OTS+ multi-dispositivo: marca como usadas quaisquer chaves já gastas na cadeia ou mempool.
    this._syncUsedFromChain(chain);
    const c = this.coins(chain);
    const candidates = channel === 'internet' ? c.spendable : [...c.spendable, ...c.incoming];
    const pool = candidates.filter(u=>!eligibleKeys||eligibleKeys.has(u.key)).sort((a, b) => b.value - a.value);
    const picked = [],pickedAddresses=new Set();
    const neededBig = BigInt(amount) + BigInt(fee);
    let totalBig = 0n;
    for (const u of pool) {
      if (totalBig >= neededBig) break;
      const key = this.state.keys[u.addrHex];
      if(key.used||pickedAddresses.has(u.addrHex))continue;
      pickedAddresses.add(u.addrHex); // one WOTS signature per key, including within one payment
      picked.push(u); totalBig += BigInt(u.value);
      if (picked.length >= 40) break; // 40 × 1.154 B cabe no limite de 64 KB por transação
    }
    const total = Number(totalBig);
    if (totalBig < neededBig) throw new Error(`Saldo disponível insuficiente (${total} < ${amount + fee} kostab)`);
    const change = total - amount - fee;
    const payment = { t: Date.now(), amount, to, fee, channel, inputs: picked.map(({ key, addrHex }) => ({ key, addr: addrHex })) };
    if (change > 0) payment.change = { value: change, addr: toHex(await this.newAddress('troco')) };
    const tx = paymentTransaction(payment);
    const txid = await txidOf(tx);
    payment.txidHex = toHex(txid);
    this.#checkSession(master, state);
    const keys = picked.map(({addrHex}) => state.keys[addrHex]);
    if (keys.some(key => !key || key.used)) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
    // A autorização original e as marcas W-OTS+ chegam juntas ao armazenamento.
    const previousIntents = state.paymentIntents;
    const previousMarks = keys.map(key => key.used);
    state.paymentIntents = [payment, ...(previousIntents ?? [])];
    for (const key of keys) key.used = payment.txidHex;
    try { this.save(); }
    catch (error) {
      keys.forEach((key, i) => { key.used = previousMarks[i]; });
      state.paymentIntents = previousIntents;
      throw error;
    }
    this.#checkSession(master, state);
    return this.#finishPayment(payment, tx, txid, keys, master, state);
  }

  async #resumePayment(chain, txidHex, channel) {
    const { master, state } = this;
    const payment = state.paymentIntents?.find(row => row.txidHex === txidHex && row.channel === channel);
    if (!payment) throw new Error(PAYMENT_MISMATCH);
    const tx = paymentTransaction(payment);
    const txid = await txidOf(tx);
    if (toHex(txid) !== txidHex) throw new Error(PAYMENT_MISMATCH);
    const durable = this.store.load();
    const keys = payment.inputs.map(({ addr }) => state.keys[addr]);
    if (!durable?.paymentIntents?.some(row => row.txidHex === txidHex) ||
        new Set(keys.map(key => key?.index)).size !== keys.length ||
        payment.inputs.some(({ addr }, i) => keys[i]?.used !== txidHex || durable.keys?.[addr]?.used !== txidHex)) {
      throw new Error(PAYMENT_MISMATCH);
    }
    const height = chain.txLoc.get(txidHex);
    const known = chain.mempool.get(txidHex) ?? (height == null ? null : chain.entryAt(height)?.txs.find(row => row.txidHex === txidHex));
    if (known) return this.#saveSignedPayment(payment, known.bytes, master, state);
    if (addressAlreadyReceived(chain, payment.to)) throw new Error(ENDERECO_USADO);

    const spent = chain._mempoolSpent();
    let total = 0n;
    for (const [i, { key, addr }] of payment.inputs.entries()) {
      const output = chain._findOutput(key);
      if (!output || spent.has(key) || (channel === 'internet' && output.unconfirmed) ||
          (output.coinbase && chain.height + 1 - output.height < chain.net.coinbaseMaturity)) throw new Error(PAYMENT_INPUTS_UNAVAILABLE);
      if (output.addrHex !== addr || !Number.isSafeInteger(keys[i].index) || keys[i].index < 0 ||
          toHex(await wotsLookupAddress(master, keys[i].index)) !== addr) throw new Error(PAYMENT_MISMATCH);
      total += BigInt(output.value);
    }
    if (total !== BigInt(payment.amount) + BigInt(payment.fee) + BigInt(payment.change?.value ?? 0)) throw new Error(PAYMENT_MISMATCH);
    this.#checkSession(master, state);
    return this.#finishPayment(payment, tx, txid, keys, master, state);
  }

  async #finishPayment(payment, tx, txid, keys, master, state) {
    for (let i = 0; i < keys.length; i++) {
      const digest = await sighash(txid, i);
      this.#checkSession(master, state);
      tx.inputs[i].sig = await wotsSign(master, keys[i].index, digest);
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
      let inMine = 0, outMine = 0, outOther = 0;
      if (!t.tx.coinbase) {
        for (const inp of t.tx.inputs) {
          const o = chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex];
          if (o && this.isMine(toHex(o.addr))) inMine += o.value;
        }
      }
      for (const o of t.tx.outputs) { if (this.isMine(toHex(o.addr))) outMine += o.value; else outOther += o.value; }
      const base = { height, time, txid: t.txidHex, confirmations: height == null || chain.trabalhoSuficiente === false ? 0 : chain.height - height + 1 };
      if (t.tx.coinbase) { if (outMine) out.push({ ...base, kind: 'minerado', value: outMine }); return; }
      if (inMine) out.push({ ...base, kind: 'enviado', value: outOther, fee: inMine - outMine - outOther });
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
export const ENDERECO_USADO = 'Esse endereço já recebeu um pagamento. No Blokun cada endereço vale para um recebimento só (segurança pós-quântica): peça um endereço novo a quem vai receber.';

/** O endereço já apareceu como destino em algum bloco válido, na fila ou num pagamento guardado neste aparelho? */
export function addressAlreadyReceived(chain, addrHex) {
  for (const outs of chain.allOutputs?.values?.() || []) for (const o of outs) if (toHex(o.addr) === addrHex) return true;
  for (const m of chain.mempool?.values?.() || []) for (const o of m.tx.outputs) if (toHex(o.addr) === addrHex) return true;
  return false;
}
