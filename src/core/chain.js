// Blokun — cadeia Blokun: validação, escolha da cadeia mais pesada, UTXO e mempool.
//
// Regras de consenso (todas conferidas por cada aparelho, sozinho):
//  1. Cabeçalho aponta para um bloco conhecido; tempo > mediana dos últimos 11 e ≤ agora + 2 h.
//  2. Alvo = exatamente o que o ajuste LWMA (últimos 60 blocos) manda; hash ≤ alvo.
//  3. Primeira transação = coinbase com a altura certa; valor ≤ recompensa + taxas.
//  4. Toda entrada gasta uma saída existente e ainda não gasta, com assinatura W-OTS+ válida.
//     Recompensas só podem ser gastas após `coinbaseMaturity` blocos.
//  5. Vale a cadeia válida com MAIS TRABALHO acumulado. Empate: a que chegou primeiro.

import { FilasDeRaiz } from './filas-raiz.js';
import { toHex, fromHex, textEncoder, bytesEqual } from './bytes.js';
import { NET, blockReward, powLimit } from './params.js';
import { decodeTx, encodeTx, txidOf, verifyTxSigs, outKey, usaRaiz, TX_VERSION_DESTRAVAR, TX_VERSION_DEVOLVER, TX_VERSION_SEGUNDO } from './tx.js';
import { TIPOS_RAIZ, MATURIDADE_RAIZ, MIN_RAIZ_NOS, SINAL_RAIZ, inicioFilaCoinbase, taxaDestravar } from './raiz.js';
import { abrirEspaco, escolherPagamentos } from './fila.js';
import { MAX_STORED_PAYMENTS, MAX_STORED_PAYMENT_BYTES } from './store.js';

// Tetos de memória contra inundação: fila de pagamentos e blocos sem pai conhecido.
export const MAX_MEMPOOL_TXS = 2000;
export const MAX_MEMPOOL_BYTES = 8 * 1024 * 1024;
export const MAX_ORPHANS = 256;
export const MAX_ORPHAN_BYTES = 16 * 1024 * 1024;
import {
  HEADER_BYTES, BLOCK_VERSION, encodeHeader, decodeBlock, headerHash, merkleRoot, compactToTarget, targetToCompact,
  workOf, hashMeetsTarget, powHash, encodeBlock,
} from './block.js';

const SEM_FILAS = Object.freeze({ comum: 0, coinbase: 0 });
const SINAL = textEncoder.encode(SINAL_RAIZ);
/** O texto da coinbase leva o sinal do Endereço Raiz? Compara os bytes, sem depender da codificação do texto. */
const sinaliza = (extra) => { for (let i = 0; i + SINAL.length <= extra.length; i++) if (SINAL.every((b, k) => extra[i + k] === b)) return true; return false; };

export function memoryChainStore() {
  const m = new Map();
  const payments = new Map();
  return {
    async loadBlocks() { return [...m.values()].sort((a, b) => a.height - b.height).map((x) => x.bytes); },
    async saveBlock(hex, bytes, height) { m.set(hex, { bytes, height }); },
    async loadPayments() { return [...payments.values()]; },
    async savePayment(row) { payments.set(row.hex, { ...row, bytes: row.bytes.slice() }); return row; },
    async deletePayments(ids) { for (const id of ids) payments.delete(id); },
    async clear() { m.clear(); payments.clear(); },
  };
}

/**
 * Motivo da recusa pelo horário, ou null. Além da mediana dos últimos 11 (medianTimePast), a partir da altura
 * `horarioDoPai.inicio` o horário nunca é menor que o do bloco anterior (igual pode) e há menos folga no futuro. Só aperta a
 * regra: quem não atualizou aceita os mesmos blocos. `agora` null: não confere o futuro, que depende do relógio.
 */
export function motivoHorario(net, altura, time, timePai, agora = null) {
  const R = net.horarioDoPai && altura >= net.horarioDoPai.inicio ? net.horarioDoPai : null;
  if (R && time < timePai) return 'horário menor que o do bloco anterior';
  if (agora !== null && time > agora + (R?.futuro ?? net.maxFutureSeconds)) return 'horário no futuro (relógio adiantado?)';
  return null;
}

/** Map que conta as mudanças, para o índice das moedas gastas na fila só ser refeito quando algo mudou. */
class MapaContado extends Map {
  mudancas = 0;
  set(k, v) { this.mudancas++; return super.set(k, v); }
  delete(k) { this.mudancas++; return super.delete(k); }
  clear() { this.mudancas++; super.clear(); }
}

export class Chain {
  #paymentSignatures = new WeakMap();

  constructor(store = memoryChainStore(), { net = NET, clock = () => Math.floor(Date.now() / 1000) } = {}) {
    this.store = store;
    this.net = net;
    this.clock = clock;
    this.limit = powLimit(net);
    this.entries = new Map();   // hex → entrada
    this.orphans = new Map();   // hex do pai → [bytes]
    this.orphanHashes = new Set(); // hex dos blocos atualmente guardados em this.orphans
    this._orphanHex = new WeakMap();
    this.allOutputs = new Map(); // txid hex → saídas (de qualquer bloco válido ou da mempool)
    this.mempool = new MapaContado(); // txid hex → { tx, bytes, txid, fee, t }
    this.pendingTx = new Map(); // txid hex → bytes (esperando a cadeia chegar)
    this.savedPayments = new Map(); // txid hex → pagamento fora de bloco, preservado no armazenamento
    this.raizes = new FilasDeRaiz(); // 'tipo:endereço' → { comum, coinbase }: chaves já usadas em cada fila da raiz
    this.listeners = new Set();
    this.seq = 0;
    this._lock = Promise.resolve();
    this.assumeValid = null; // (hex, bytes) → bool: blokund only, see _addBlock
    this.incrementalReorg = false; // blokund: reorganiza desfazendo/aplicando só os blocos do desvio (_rebuild)
    this.undoDepth = 1000;         // blocos do topo que guardam dados de desfazer; desvio mais fundo → reconstrução completa
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(ev) { for (const fn of this.listeners) { try { fn(ev); } catch (e) { console.error(e); } } }

  // ------------------------------------------------------------ gênese e carga

  async genesisBlock() {
    const cb = { coinbase: { height: 0, extra: textEncoder.encode(this.net.genesisText).slice(0, 64) }, inputs: [], outputs: [{ value: 0, addr: new Uint8Array(32) }] };
    const cbBytes = encodeTx(cb);
    const header = { prev: new Uint8Array(32), merkle: await merkleRoot([await txidOf(cb)]), time: this.net.genesisTime, bits: targetToCompact(this.limit), nonce: new Uint8Array(8) };
    return encodeBlock(header, [cbBytes]);
  }

  async init({ onProgress } = {}) {
    const [gBytes, stored] = await Promise.all([this.genesisBlock(), this.store.loadBlocks((checked, total) => onProgress?.(checked, total, 'storage'))]);
    const g = decodeBlock(gBytes);
    const hash = await headerHash(gBytes.subarray(0, HEADER_BYTES));
    const txs = await this._decorate(g.txs);
    const target = compactToTarget(g.header.bits);
    const e = { hash, hex: toHex(hash), header: g.header, bytes: gBytes, height: 0, target, work: workOf(target), prevHex: null, status: 'valid', txs, seq: this.seq++ };
    this.entries.set(e.hex, e);
    this.genesisHex = e.hex;
    for (const t of txs) this.allOutputs.set(t.txidHex, t.tx.outputs);
    this._rebuild();
    if (stored.length) await onProgress?.(0, stored.length, 'blocks');
    for (const [index, bytes] of stored.entries()) {
      await this.addBlock(bytes, { trusted: true, save: false, quiet: true });
      await onProgress?.(index + 1, stored.length, 'blocks');
    }
    await onProgress?.(0, 0, 'payments');
    const confirmed = [];
    for (const row of await (this.store.loadPayments?.() ?? [])) {
      if (this.txLoc.has(row.hex)) confirmed.push(row.hex);
      else this.savedPayments.set(row.hex, row);
    }
    if (confirmed.length) {
      // A previous session may have closed after saving a block but before pruning its payments.
      // The verified block already supersedes these rows; disk cleanup can finish later.
      void Promise.resolve().then(() => this.store.deletePayments?.(confirmed)).catch(error => console.error(error));
    }
    const total = this.savedPayments.size;
    let checked = 0;
    for (const { bytes } of this.savedPayments.values()) {
      await this._addTx(bytes, { quiet: true, noRetry: true });
      await onProgress?.(++checked, total, 'payments');
    }
    await this._retryPending();
    this._emit({ type: 'init' });
    return this;
  }

  async _decorate(txs) {
    const out = [];
    for (const t of txs) {
      const txid = await txidOf(t.tx);
      out.push({ ...t, txid, txidHex: toHex(txid) });
    }
    return out;
  }

  // ------------------------------------------------------------ Endereço Raiz: ativação (docs/ENDERECO-RAIZ.md, seção 9)

  /**
   * Altura em que a regra fica ativa no ramo que termina em `entry`, ou null. Guardada em cada bloco: só o último
   * bloco de uma janela conta os sinais; os outros herdam do pai. Depende só do ramo, nunca da ponta atual.
   */
  _raizAtivaEm(entry) {
    const P = this.net.raiz;
    if (!P) return null;
    const pendentes = [];
    let e = entry;
    while (e && e.raizAtivaEm === undefined) { pendentes.push(e); e = this.entries.get(e.prevHex); }
    let valor = e ? e.raizAtivaEm : null;
    while (pendentes.length) {
      e = pendentes.pop();
      if (valor === null && e.height >= P.inicio && (e.height - P.inicio + 1) % P.janela === 0) {
        let sinais = 0;
        for (const b of this.ancestors(e, P.janela)) if (sinaliza(b.txs[0].tx.coinbase.extra)) sinais++;
        if (sinais >= P.limiar) valor = e.height + 1 + P.janela;
      }
      e.raizAtivaEm = valor;
    }
    return valor;
  }

  /** As regras do Endereço Raiz valem para um bloco cujo pai é `pai`? */
  _raizAtiva(pai) { const em = this._raizAtivaEm(pai); return em !== null && pai.height + 1 >= em; }

  /** Estado da ativação para o próximo bloco: esperando, travada ou ativa. */
  estadoRaiz() {
    const ativaEm = this._raizAtivaEm(this.tip);
    return { estado: ativaEm === null ? 'esperando' : this.height + 1 >= ativaEm ? 'ativa' : 'travada', ativaEm };
  }

  // ------------------------------------------------------------ consultas

  get tip() { return this.entries.get(this.tipHex); }
  get height() { return this.tip.height; }
  /** A cadeia daqui já tem o trabalho que a rede sabidamente fez? Não é consenso: só diz se dá para confiar nela. */
  get trabalhoSuficiente() { return !this.net.trabalhoMinimo || this.tip.work >= this.net.trabalhoMinimo; }
  entryAt(height) { const hex = this.best[height]; return hex ? this.entries.get(hex) : null; }

  ancestors(entry, n) {
    const out = [];
    let e = entry;
    while (e && out.length < n) { out.push(e); e = e.prevHex ? this.entries.get(e.prevHex) : null; }
    return out.reverse();
  }

  medianTimePast(entry) {
    const times = this.ancestors(entry, 11).map((e) => e.header.time).sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
  }

  /** Ajuste de dificuldade LWMA: média ponderada dos últimos N tempos de bloco. */
  nextBits(parent) {
    const N = this.net.lwmaN, T = this.net.blockTime;
    const n = Math.min(N, parent.height);
    if (n < 1) return targetToCompact(this.limit);
    const win = this.ancestors(parent, n + 1);
    let weighted = 0, sumTarget = 0n;
    for (let i = 1; i <= n; i++) {
      const st = Math.max(1, Math.min(6 * T, win[i].header.time - win[i - 1].header.time));
      weighted += st * i;
      sumTarget += win[i].target;
    }
    let next = (sumTarget / BigInt(n)) * BigInt(weighted) / BigInt((n * (n + 1) / 2) * T);
    if (next > this.limit) next = this.limit;
    if (next < 1n) next = 1n;
    return targetToCompact(next);
  }

  supplyAt(height) {
    let s = 0;
    const interval = this.net.halvingInterval;
    for (let h = 1; h <= height; h += interval) {
      const reward = blockReward(h, this.net);
      if (!reward) break;
      s += Math.min(interval, height - h + 1) * reward;
    }
    return s;
  }

  issuance() {
    const scheduled = this.supplyAt(this.height);
    const cap = this.supplyAt(Infinity);
    return { mined: this.mined, remaining: cap - scheduled, unclaimed: scheduled - this.mined, cap };
  }

  // ------------------------------------------------------------ blocos

  /**
   * Recebe um bloco de qualquer origem (mineração, som, luz, arquivo, rede).
   * Retorna { status: 'aceito'|'duplicado'|'órfão'|'inválido', reason?, hex, tipChanged }
   */
  async addBlock(bytes, opts = {}) { return this._serial(() => this._addBlock(bytes, opts)); }

  /** Uma alteração por vez: mineração, som, arquivo e internet podem chegar ao mesmo tempo. */
  _serial(fn) {
    const run = this._lock.then(fn, fn);
    this._lock = run.catch(() => {});
    return run;
  }

  _mempoolBytes() { let n = 0; for (const m of this.mempool.values()) n += m.bytes.length; return n; }
  hasOrphan(hex) { return this.orphanHashes.has(hex); }

  _trimOrphans(incoming) {
    let count = 0, size = incoming;
    for (const list of this.orphans.values()) { count += list.length; for (const b of list) size += b.length; }
    while ((count >= MAX_ORPHANS || size > MAX_ORPHAN_BYTES) && this.orphans.size) {
      const [k, list] = this.orphans.entries().next().value;
      this.orphans.delete(k);
      count -= list.length;
      for (const b of list) {
        size -= b.length;
        const hx = this._orphanHex.get(b);
        if (hx) this.orphanHashes.delete(hx);
      }
    }
  }

  async _addBlock(bytes, { trusted = false, save = true, quiet = false } = {}) {
    if (bytes.length > this.net.maxBlockBytes) return { status: 'inválido', reason: 'bloco grande demais' };
    // Antes da abertura da rede nenhum bloco é aceito (ninguém minera em vantagem).
    if (this.clock() < this.net.genesisTime) return { status: 'inválido', reason: 'a rede ainda não abriu' };
    let blk;
    try { blk = decodeBlock(bytes, { raiz: !!this.net.raiz }); } catch (e) { return { status: 'inválido', reason: e.message }; }
    const hash = await headerHash(bytes.subarray(0, HEADER_BYTES));
    const hex = toHex(hash);
    if (this.entries.has(hex)) return { status: 'duplicado', hex };
    const prevHex = toHex(blk.header.prev);
    const parent = this.entries.get(prevHex);
    if (!parent) {
      // Bloco sem pai conhecido: só guarda se tiver ao menos a prova de trabalho mínima da rede,
      // e com teto de quantidade e de bytes (senão qualquer um enche a memória com lixo).
      if (blk.header.version !== BLOCK_VERSION || !hashMeetsTarget(await powHash(bytes.subarray(0, HEADER_BYTES), this.net), powLimit(this.net))) return { status: 'inválido', hex, reason: 'prova de trabalho insuficiente' };
      this._trimOrphans(bytes.length);
      const list = this.orphans.get(prevHex) || [];
      if (!list.some((b) => bytesEqual(b, bytes))) {
        list.push(bytes);
        this._orphanHex.set(bytes, hex);
        this.orphanHashes.add(hex);
      }
      this.orphans.set(prevHex, list);
      return { status: 'órfão', hex, reason: 'falta o bloco anterior — sincronize mais para trás' };
    }
    if (parent.status === 'invalid') return { status: 'inválido', hex, reason: 'descende de bloco inválido' };

    // Blocos já guardados neste aparelho foram conferidos ao chegar: não refaz o Argon2id ao abrir o app.
    const reason = await this._checkStateless(blk, trusted ? null : await powHash(bytes.subarray(0, HEADER_BYTES), this.net), parent, trusted);
    if (reason) return { status: 'inválido', hex, reason };
    if (this.net.raiz && blk.txs.some((t) => usaRaiz(t.tx)) && !this._raizAtiva(parent)) return { status: 'inválido', hex, reason: 'o Endereço Raiz ainda não está ativo' };

    const txs = await this._decorate(blk.txs);
    const target = compactToTarget(blk.header.bits);
    const entry = { hash, hex, header: blk.header, bytes, height: parent.height + 1, target, work: parent.work + workOf(target), prevHex, status: 'valid', txs, seq: this.seq++ };
    const merkle = await merkleRoot(txs.map((t) => t.txid));
    if (!bytesEqual(merkle, blk.header.merkle)) return { status: 'inválido', hex, reason: 'raiz das transações não confere' };
    if (new Set(txs.map((t) => t.txidHex)).size !== txs.length) return { status: 'inválido', hex, reason: 'transação repetida no bloco' };
    // Assinaturas: sempre conferidas, exceto ao recarregar (trusted) um bloco que o próprio nó já validou por
    // completo e cujos bytes conferem com o registro dele (assumeValid, só no blokund; o app não usa).
    if (!(trusted && this.assumeValid && await this.assumeValid(hex, bytes))) {
      const sigErr = await this._checkSigs(txs);
      if (sigErr) return { status: 'inválido', hex, reason: sigErr };
    }
    this.entries.set(hex, entry);
    for (const t of txs) this.allOutputs.set(t.txidHex, t.tx.outputs);
    let tipChanged = false;
    if (entry.work > this.tip.work) {
      if (entry.prevHex === this.tipHex) {
        const r = this._connect(entry);
        if (r) { entry.status = 'invalid'; return { status: 'inválido', hex, reason: r }; }
      } else {
        this._rebuild();
      }
      tipChanged = this.tipHex === hex || this.best.includes(hex);
      await this._revalidateMempool();
    }
    if (save && entry.status === 'valid') {
      await this.store.saveBlock(hex, bytes, entry.height);
      if (this.best[entry.height] === hex) await this._forgetPayments(txs.map(t => t.txidHex));
    }
    const result = { status: entry.status === 'invalid' ? 'inválido' : 'aceito', hex, tipChanged, reason: entry.invalidReason };

    const waiting = this.orphans.get(hex);
    if (waiting) {
      this.orphans.delete(hex);
      for (const b of waiting) {
        const hx = this._orphanHex.get(b);
        if (hx) this.orphanHashes.delete(hx);
      }
      for (const b of waiting) await this._addBlock(b, { trusted, save, quiet: true });
    }
    if (!quiet) this._emit({ type: 'block', hex, tipChanged });
    return result;
  }

  async _checkStateless(blk, hash, parent, trusted) {
    const h = blk.header;
    if (h.version !== BLOCK_VERSION) return 'versão de bloco desconhecida';
    if (h.bits !== this.nextBits(parent)) return 'dificuldade diferente da exigida pelo ajuste LWMA';
    if (hash && !hashMeetsTarget(hash, compactToTarget(h.bits))) return 'prova de trabalho insuficiente';
    if (h.time <= this.medianTimePast(parent)) return 'horário anterior à mediana dos últimos blocos';
    const horario = motivoHorario(this.net, parent.height + 1, h.time, parent.header.time, trusted ? null : this.clock());
    if (horario) return horario;
    if (!blk.txs.length || !blk.txs[0].tx.coinbase) return 'primeira transação não é coinbase';
    if (blk.txs[0].tx.coinbase.height !== parent.height + 1) return 'altura errada na coinbase';
    if (blk.txs.slice(1).some((t) => t.tx.coinbase)) return 'mais de uma coinbase';
    return null;
  }

  async _checkSigs(txs) {
    const local = new Map(), jobs = [];
    for (const t of txs) {
      if (!t.tx.coinbase) {
        const addrs = [], tipos = [];
        for (const inp of t.tx.inputs) {
          const ph = toHex(inp.prevTxid);
          const outs = local.get(ph) || this.allOutputs.get(ph);
          if (!outs || !outs[inp.prevIndex]) return `entrada desconhecida (${ph.slice(0, 12)}…)`;
          addrs.push(outs[inp.prevIndex].addr);
          tipos.push(outs[inp.prevIndex].type);
        }
        jobs.push([t, addrs, tipos]);
      }
      local.set(t.txidHex, t.tx.outputs);
    }
    // Com vários núcleos, todas as transações do bloco são conferidas ao mesmo tempo.
    if (globalThis.__blokunVerifyPool && !globalThis.__blokunVerifyPool.broken) {
      const errs = await Promise.all(jobs.map(([t, addrs, tipos]) => verifyTxSigs(t.tx, t.txid, addrs, tipos)));
      return errs.find(Boolean) || null;
    }
    for (const [t, addrs, tipos] of jobs) {
      const err = await verifyTxSigs(t.tx, t.txid, addrs, tipos);
      if (err) return err;
    }
    return null;
  }

  /** Aplica um bloco sobre um UTXO (com sobreposição: só altera se tudo for válido). */
  /**
   * O pagamento de versão 2 com este corpo nunca mais entra nesta cadeia? Morre se outra entrada dele deixou de existir
   * ou ganhou outra chave, ou se uma raiz de destino não tem mais lugar (a fila só cresce). saida(ref) devolve a moeda
   * disponível; filas(nome), os contadores. `moeda` é a que está sendo destravada.
   */
  _pagamentoMorreu({ inputs, outputs }, moeda, saida, filas) {
    for (const e of inputs) {
      const k = outKey(toHex(e.prevTxid), e.prevIndex);
      if (k === moeda) continue;
      const u = saida(k);
      if (!u || u.chave !== e.chave) return true;
    }
    const pedidos = new Map();
    for (const o of outputs) if (TIPOS_RAIZ.has(o.type)) { const k = `${o.type}:${toHex(o.addr)}`; pedidos.set(k, (pedidos.get(k) ?? 0) + 1); }
    for (const [k, n] of pedidos) if ((filas(k) ?? SEM_FILAS).comum + n > inicioFilaCoinbase(+k.split(':')[0])) return true;
    return false;
  }

  /**
   * Devolução (versão 4): motivo da recusa, ou null. O pagamento antigo morreu; vão juntas todas as moedas de uso único
   * dele que ainda existem, para o endereço de devolução receber uma vez só; e o valor é a soma menos 0,01%.
   */
  _erroDaDevolucao({ corpo, inputs, outputs: [o] }, saida, filas) {
    if (!corpo.devolucao) return 'o pagamento antigo não traz endereço de devolução';
    if (!this._pagamentoMorreu(corpo, null, saida, filas)) return 'o pagamento que estas moedas assinaram ainda pode valer';
    const vivas = corpo.inputs.flatMap((e, i) => { const u = e.nSigs && saida(outKey(toHex(e.prevTxid), e.prevIndex)); return u && u.chave === undefined ? [[i, u.value]] : []; });
    if (vivas.length !== inputs.length || vivas.some(([i], n) => i !== inputs[n].posicao)) return 'a devolução precisa levar todas as moedas que sobraram';
    const soma = vivas.reduce((s, [, v]) => s + v, 0);
    if ((o.type ?? 1) !== corpo.devolucao.type || !bytesEqual(o.addr, corpo.devolucao.addr) || o.value !== soma - taxaDestravar(soma)) return 'destino ou valor da devolução diferente do exigido';
    return null;
  }
  /**
   * Segundo depósito (versão 5): motivo da recusa, ou null. Não importa se o pagamento antigo vale: a chave já assinou, e
   * estas moedas não são dele. Devolver para o mesmo endereço é recusado: a taxa poderia ser cobrada sem fim.
   */
  _erroDoSegundo({ corpo, inputs, outputs: [o] }, saida) {
    if (!corpo.devolucao) return 'o pagamento antigo não traz endereço de devolução';
    const moedas = inputs.map((e) => saida(outKey(toHex(e.prevTxid), e.prevIndex)));
    if (moedas.some((u) => !u)) return 'gasta uma moeda inexistente';
    if (moedas.some((u) => bytesEqual(u.addr, corpo.devolucao.addr))) return 'a devolução não pode ser o mesmo endereço';
    const soma = moedas.reduce((s, u) => s + u.value, 0);
    if ((o.type ?? 1) !== corpo.devolucao.type || !bytesEqual(o.addr, corpo.devolucao.addr) || o.value !== soma - taxaDestravar(soma)) return 'destino ou valor da devolução diferente do exigido';
    return null;
  }
  /** Um pai deste pagamento antigo ainda espera na fila: ele pode renascer. */
  _podeRenascer(corpo) { return corpo.inputs.some((e) => { const h = toHex(e.prevTxid); return this.mempool.has(h) || this.pendingTx.has(h); }); }

  /** O mesmo, para a fila e a carteira: uma moeda que ainda pode nascer de um pagamento em espera conta como viva. */
  pagamentoMorreu(corpo, moeda) {
    if (this._podeRenascer(corpo)) return false;
    return this._pagamentoMorreu(corpo, moeda, (k) => this.utxo.get(k), (k) => this.raizes.get(k));
  }

  _apply(entry, utxo, raizes) {
    const added = new Map(), removed = new Set();
    const filas = new Map(); // filas de raiz mexidas neste bloco
    /** Moeda que a saída cria. Numa raiz, a cadeia dá a próxima chave da fila; { err } se não couber. */
    const naCoinbase = []; // raízes em que um destravamento gastou chave da metade da coinbase (índice da pool)
    const moeda = (o, coinbase, { filaCoinbase = coinbase, destrava = false } = {}) => {
      const u = { value: o.value, addr: o.addr, addrHex: toHex(o.addr), height: entry.height, coinbase };
      if (!TIPOS_RAIZ.has(o.type)) return u;
      if (o.value <= 0) return { err: 'saída sem valor para uma raiz' };
      const k = `${o.type}:${u.addrHex}`, f = filas.get(k) ?? raizes.get(k) ?? SEM_FILAS, metade = inicioFilaCoinbase(o.type);
      // Destravamento com a fila da moeda cheia: usa a outra metade, para a moeda nunca ficar presa por falta de chave.
      if (destrava && (filaCoinbase ? f.coinbase : f.comum) >= metade) filaCoinbase = !filaCoinbase;
      if (destrava && filaCoinbase) naCoinbase.push(k);
      const n = filaCoinbase ? f.coinbase : f.comum;
      if (n >= metade) return { err: 'raiz cheia' };
      filas.set(k, filaCoinbase ? { ...f, coinbase: n + 1 } : { ...f, comum: n + 1 });
      u.type = o.type;
      u.chave = filaCoinbase ? metade + n : n;
      return u;
    };
    const get = (k) => (removed.has(k) ? null : added.get(k) || utxo.get(k));
    const maxSupBig = BigInt(this.net.maxSupply);
    let feesBig = 0n;
    for (const t of entry.txs.slice(1)) {
      let sumInBig = 0n, daCoinbase = false, destrava = false;
      if (t.tx.version === TX_VERSION_DEVOLVER) { const err = this._erroDaDevolucao(t.tx, get, (r) => filas.get(r) ?? raizes.get(r)); if (err) return { err }; }
      if (t.tx.version === TX_VERSION_SEGUNDO) { const err = this._erroDoSegundo(t.tx, get); if (err) return { err }; }
      {
        for (const inp of t.tx.inputs) {
          const k = outKey(toHex(inp.prevTxid), inp.prevIndex);
          const u = get(k);
          if (!u) return { err: `gasta saída inexistente ou já gasta (${k.slice(0, 14)}…)` };
          if (u.coinbase && entry.height - u.height < this.net.coinbaseMaturity) return { err: 'gasta recompensa antes do amadurecimento' };
          if (u.chave !== undefined || inp.chave !== undefined) {
            if (inp.chave !== u.chave) return { err: `a chave ${inp.chave} não é a da moeda (${u.chave})` };
            if (!inp.prova && entry.height - u.height < MATURIDADE_RAIZ) return { err: 'moeda de raiz ainda imatura' };
            if (inp.prova) {
              const [o] = t.tx.outputs;
              if (o.type !== u.type || !bytesEqual(o.addr, u.addr)) return { err: 'destino do destravamento diferente da raiz da moeda' };
              if (o.value !== u.value - taxaDestravar(u.value)) return { err: 'valor do destravamento diferente do exigido' };
              if (inp.prova.corpo && !this._pagamentoMorreu(inp.prova.corpo, k, get, (r) => filas.get(r) ?? raizes.get(r))) return { err: 'o pagamento que esta moeda assinou ainda pode valer' };
              destrava = true;
              daCoinbase = u.chave >= inicioFilaCoinbase(u.type); // a moeda nova fica na mesma fila, se houver chave
            }
          }
          removed.add(k);
          added.delete(k);
          sumInBig += BigInt(u.value);
          if (sumInBig > maxSupBig) return { err: 'soma de entradas fora do limite' };
        }
      }
      let sumOutBig = 0n;
      for (const o of t.tx.outputs) {
        sumOutBig += BigInt(o.value);
        if (sumOutBig > maxSupBig) return { err: 'soma de saídas fora do limite' };
      }
      if (sumOutBig > sumInBig) return { err: 'transação cria valor do nada' };
      feesBig += sumInBig - sumOutBig;
      if (feesBig > maxSupBig) return { err: 'soma de taxas fora do limite' };
      for (const [i, o] of t.tx.outputs.entries()) {
        const u = moeda(o, false, { filaCoinbase: daCoinbase, destrava });
        if (u.err) return u;
        added.set(outKey(t.txidHex, i), u);
      }
    }
    const cb = entry.txs[0];
    let cbOutBig = 0n;
    for (const o of cb.tx.outputs) {
      cbOutBig += BigInt(o.value);
      if (cbOutBig > maxSupBig) return { err: 'recompensa maior que a permitida' };
    }
    if (cbOutBig > BigInt(blockReward(entry.height, this.net)) + feesBig) return { err: 'recompensa maior que a permitida' };
    const pagas = new Set();
    for (const [i, o] of cb.tx.outputs.entries()) {
      const u = moeda(o, true);
      if (u.err) return u;
      // Sem esta trava, quem minera um bloco encheria a fila da coinbase de outra pessoa de uma vez.
      if (u.chave !== undefined) { const k = `${u.type}:${u.addrHex}`; if (pagas.has(k)) return { err: 'duas saídas para a mesma raiz na coinbase' }; pagas.add(k); }
      added.set(outKey(cb.txidHex, i), u);
    }
    entry.naCoinbase = naCoinbase; // só depende do ramo do bloco
    const fees = Number(feesBig);
    const cbOut = Number(cbOutBig);
    return {
      fees,
      minted: Math.max(0, cbOut - fees),
      commit: () => {
        // undo: o estado anterior de cada chave tocada, para desfazer o bloco numa reorganização (incrementalReorg)
        const undo = [];
        for (const k of removed) { if (utxo.has(k)) undo.push([k, utxo.get(k)]); utxo.delete(k); }
        for (const [k, v] of added) { undo.push([k, utxo.has(k) ? utxo.get(k) : undefined]); utxo.set(k, v); }
        for (const [k, f] of filas) { undo.push([k, raizes.get(k), true]); raizes.set(k, f); } // true: é fila de raiz
        return undo;
      },
    };
  }

  _connect(entry) {
    const r = this._apply(entry, this.utxo, this.raizes);
    if (r.err) { entry.invalidReason = r.err; return r.err; }
    const undo = r.commit();
    if (this.incrementalReorg) { entry.undo = { undo, minted: r.minted }; this._dropOldUndo(entry.height); }
    this.mined += r.minted;
    this.tipHex = entry.hex;
    this.best.push(entry.hex);
    for (const t of entry.txs) this.txLoc.set(t.txidHex, entry.height);
    return null;
  }

  /**
   * Reorganização incremental (só com incrementalReorg, no blokund): desfaz os blocos da cadeia principal acima do
   * ponto de desvio com os dados de desfazer de cada um e aplica os do novo ramo, em vez de refazer o UTXO desde a
   * gênese. Mesmas escolhas e mesmo resultado que _rebuildFull (testes diferenciais: node/test/reorg.test.mjs);
   * se faltar dado de desfazer em algum bloco, cai na reconstrução completa.
   */
  _rebuild() {
    if (!this.incrementalReorg || !this.best?.length || !this.utxo) return this._rebuildFull();
    const oldBest = new Set(this.best);
    for (;;) {
      let cand = null;
      for (const e of this.entries.values()) {
        if (e.status !== 'valid') continue;
        if (!cand || e.work > cand.work || (e.work === cand.work && e.seq < cand.seq)) cand = e;
      }
      // novo ramo: do candidato até o primeiro ancestral que já está na cadeia principal
      const branch = [];
      let f = cand;
      while (f && this.best[f.height] !== f.hex) { branch.push(f); f = this.entries.get(f.prevHex); }
      if (!f) return this._rebuildFull();
      for (let h = this.best.length - 1; h > f.height; h--) if (!this.entries.get(this.best[h])?.undo) return this._rebuildFull();
      // desfaz do topo até o ponto de desvio
      for (let h = this.best.length - 1; h > f.height; h--) {
        const e = this.entries.get(this.best[h]);
        const { undo, minted } = e.undo;
        for (let i = undo.length - 1; i >= 0; i--) { const [k, v, raiz] = undo[i], mapa = raiz ? this.raizes : this.utxo; if (v === undefined) mapa.delete(k); else mapa.set(k, v); }
        this.mined -= minted;
        for (const t of e.txs) this.txLoc.delete(t.txidHex);
        e.undo = null;
      }
      this.best = this.best.slice(0, f.height + 1);
      this.tipHex = f.hex;
      // aplica o novo ramo; um bloco inválido é marcado e a escolha recomeça a partir do estado atual
      let bad = null;
      for (let i = branch.length - 1; i >= 0; i--) {
        const e = branch[i];
        const r = this._apply(e, this.utxo, this.raizes);
        if (r.err) { bad = e; e.invalidReason = r.err; break; }
        e.undo = { undo: r.commit(), minted: r.minted };
        this._dropOldUndo(e.height);
        this.mined += r.minted;
        this.best.push(e.hex);
        this.tipHex = e.hex;
        for (const t of e.txs) this.txLoc.set(t.txidHex, e.height);
      }
      if (bad) { this._invalidate(bad); continue; }
      this._disconnected = [];
      const now = new Set(this.best);
      for (const hex of oldBest) if (!now.has(hex)) {
        const e = this.entries.get(hex);
        if (e) for (const t of e.txs.slice(1)) this._disconnected.push(t.bytes);
      }
      return;
    }
  }

  /** Escolhe a cadeia válida mais pesada e reconstrói o UTXO do zero (usado em reorganizações). */
  _rebuildFull() {
    const oldBest = this.best ? new Set(this.best) : new Set();
    for (;;) {
      let cand = null;
      for (const e of this.entries.values()) {
        if (e.status !== 'valid') continue;
        if (!cand || e.work > cand.work || (e.work === cand.work && e.seq < cand.seq)) cand = e;
      }
      const path = this.ancestors(cand, cand.height + 1);
      const utxo = new Map(), raizes = new FilasDeRaiz();
      let mined = 0;
      let bad = null;
      for (const e of path) {
        if (e.height === 0) { e.txs[0].tx.outputs.forEach((o, i) => utxo.set(outKey(e.txs[0].txidHex, i), { value: o.value, addr: o.addr, addrHex: toHex(o.addr), height: 0, coinbase: true })); continue; }
        const r = this._apply(e, utxo, raizes);
        if (r.err) { bad = e; e.invalidReason = r.err; break; }
        const undo = r.commit();
        if (this.incrementalReorg) e.undo = cand.height - e.height < this.undoDepth ? { undo, minted: r.minted } : null;
        mined += r.minted;
      }
      if (bad) { this._invalidate(bad); continue; }
      this.utxo = utxo;
      this.raizes = raizes;
      this.mined = mined;
      this.best = path.map((e) => e.hex);
      this.tipHex = cand.hex;
      this.txLoc = new Map();
      for (const e of path) for (const t of e.txs) this.txLoc.set(t.txidHex, e.height);
      // transações de blocos que saíram da cadeia principal voltam para a mempool
      this._disconnected = [];
      for (const hex of oldBest) if (!this.best.includes(hex)) {
        const e = this.entries.get(hex);
        if (e) { e.undo = null; for (const t of e.txs.slice(1)) this._disconnected.push(t.bytes); }
      }
      return;
    }
  }

  /** Os dados de desfazer só valem perto do topo: o bloco a undoDepth da nova altura deixa de guardá-los. */
  _dropOldUndo(height) {
    const old = this.best[height - this.undoDepth];
    if (old) { const e = this.entries.get(old); if (e) e.undo = null; }
  }

  _invalidate(entry) {
    entry.status = 'invalid';
    for (const e of this.entries.values()) if (e.prevHex === entry.hex && e.status !== 'invalid') this._invalidate(e);
  }

  // ------------------------------------------------------------ mempool

  async _revalidateMempool() {
    const again = [...this.mempool.values()].map(tx => tx.bytes).concat(this._disconnected || [], [...this.pendingTx.values()]);
    for (const [id, row] of this.savedPayments) {
      if (!this.mempool.has(id) && !this.pendingTx.has(id)) again.push(row.bytes);
    }
    this._disconnected = [];
    this.mempool.clear();
    this.pendingTx.clear();
    for (const b of again) await this._addTx(b, { quiet: true, noRetry: true });
    await this._retryPending();
  }

  /** Tenta de novo as transações que esperavam moedas desconhecidas. */
  async _retryPending() {
    let progress = true;
    while (progress && this.pendingTx.size) {
      progress = false;
      for (const [h, b] of [...this.pendingTx]) {
        this.pendingTx.delete(h);
        const r = await this._addTx(b, { quiet: true, noRetry: true });
        if (r.status === 'aceita') progress = true;
      }
    }
  }

  /**
   * Pacote de envio: a transação e, antes dela, as transações ainda não confirmadas de que
   * ela depende (ex.: troco de um pagamento anterior). Assim quem recebe por som/luz/texto
   * consegue validar tudo sem internet, mesmo se o pagamento anterior nunca chegou a ele.
   */
  packageFor(txidHex) {
    const out = [], seen = new Set();
    const visit = (h) => {
      if (seen.has(h)) return;
      seen.add(h);
      const m = this.mempool.get(h);
      if (!m) return;
      for (const inp of m.tx.inputs) visit(toHex(inp.prevTxid));
      out.push(m.bytes);
    };
    visit(txidHex);
    return out;
  }

  /** O mesmo que _mempoolSpent, guardado até a fila mudar. Só para consulta. */
  _gastasNaFila() {
    if (this._gastas?.versao !== this.mempool.mudancas) this._gastas = { versao: this.mempool.mudancas, moedas: this._mempoolSpent() };
    return this._gastas.moedas;
  }

  _mempoolSpent() {
    const spent = new Map();
    for (const m of this.mempool.values()) {
      for (const inp of m.tx.inputs) spent.set(outKey(toHex(inp.prevTxid), inp.prevIndex), m.txidHex);
    }
    return spent;
  }

  /** Saída disponível para a próxima transação: confirmada (UTXO) ou criada na mempool. */
  /** As moedas que um pagamento gasta: 'existe', 'gasta' (na cadeia ou por outro da fila) ou 'desconhecida'. Não confere assinatura. */
  moedasDe(entradas) {
    let nova = false;
    for (const k of entradas) {
      if (this._gastasNaFila().has(k)) return 'gasta';
      if (this._findOutput(k)) continue;
      if (this.txLoc.has(k.slice(0, 64))) return 'gasta';
      nova = true;
    }
    return nova ? 'desconhecida' : 'existe';
  }

  _findOutput(k) {
    const u = this.utxo.get(k);
    if (u) return u;
    const [txh, idx] = k.split(':');
    const m = this.mempool.get(txh);
    if (m && m.tx.outputs[+idx]) { const o = m.tx.outputs[+idx]; return { value: o.value, addr: o.addr, addrHex: toHex(o.addr), ...(TIPOS_RAIZ.has(o.type) ? { type: o.type } : {}), height: Infinity, coinbase: false, unconfirmed: true }; }
    return null;
  }

  /**
   * Recebe uma transação avulsa (pagamento por som/luz/texto).
   * status: 'aceita' | 'duplicada' | 'confirmada' | 'pendente' | 'conflito' | 'inválida'
   */
  async addTx(bytes, opts = {}) { return this._serial(() => this._addTx(bytes, opts)); }

  async _savePayment(hex, bytes, checked) {
    if (!this.store.savePayment) return false;
    const previous = this.savedPayments.get(hex);
    if (previous && (!checked || bytesEqual(previous.bytes, bytes))) {
      return this.store.persistent === true && bytesEqual(previous.bytes, bytes);
    }
    const size = [...this.savedPayments.values()].reduce((sum, row) => sum + row.bytes.length, 0);
    if ((!previous && this.savedPayments.size >= MAX_STORED_PAYMENTS) || size + bytes.length - (previous?.bytes.length || 0) > MAX_STORED_PAYMENT_BYTES) {
      throw Error('O armazenamento de pagamentos está cheio');
    }
    const row = { hex, bytes: bytes.slice(), time: previous?.time ?? Date.now() };
    const saved = await this.store.savePayment(row, { checked });
    this.savedPayments.set(hex, saved);
    return this.store.persistent === true && bytesEqual(saved.bytes, bytes);
  }

  async _forgetPayments(ids) {
    const saved = ids.filter(id => this.savedPayments.has(id));
    if (!saved.length) return;
    try {
      await this.store.deletePayments(saved);
      for (const id of saved) this.savedPayments.delete(id);
    } catch (error) { console.error(error); }
  }

  async _verifyPaymentSignatures(bytes, signedBytes, tx, txid, addresses, tipos) {
    const previous = this.#paymentSignatures.get(bytes);
    if (previous && bytesEqual(previous.bytes, signedBytes) && previous.addresses.length === addresses.length &&
        addresses.every((addr, i) => bytesEqual(addr, previous.addresses[i]))) return null;
    // A new block rechecks spendability and fees. Repeat the hash work only if the
    // exact signed bytes or any previous output's owner changed in this session.
    const owners = addresses.map(addr => addr.slice());
    const error = await verifyTxSigs(tx, txid, owners, tipos);
    if (!error) this.#paymentSignatures.set(bytes, { bytes: signedBytes, addresses: owners });
    return error;
  }

  /** simular: só confere, sem pôr na fila nem guardar. */
  async _addTx(bytes, { quiet = false, noRetry = false, remember = false, simular = false } = {}) {
    let tx, signedBytes;
    try {
      const decoded = decodeTx(bytes, 0, { raiz: !!this.net.raiz });
      if (decoded.off !== bytes.length) throw Error('Bytes sobrando na transação');
      ({ tx, bytes: signedBytes } = decoded);
    } catch (e) { return { status: 'inválida', reason: e.message }; }
    if (tx.coinbase) return { status: 'inválida', reason: 'coinbase só existe dentro de bloco' };
    const txid = await txidOf(tx);
    const txidHex = toHex(txid);
    if (this.txLoc.has(txidHex)) return { status: 'confirmada', txidHex, height: this.txLoc.get(txidHex) };
    if (this.mempool.has(txidHex)) {
      if (remember) await this._savePayment(txidHex, this.mempool.get(txidHex).bytes, true);
      return { status: 'duplicada', txidHex };
    }
    if (usaRaiz(tx)) {
      if (!this._raizAtiva(this.tip)) return { status: 'inválida', txidHex, reason: 'o Endereço Raiz ainda não está ativo' };
      if (tx.version !== TX_VERSION_DESTRAVAR && tx.outputs.some((o) => TIPOS_RAIZ.has(o.type) && o.value < MIN_RAIZ_NOS)) return { status: 'inválida', txidHex, reason: 'saída para raiz abaixo do mínimo dos nós' };
      if (tx.version !== TX_VERSION_DESTRAVAR && !this._cabeNasFilas(tx, new Map())) return { status: 'inválida', txidHex, reason: 'raiz cheia' };
    }
    const spent = this._gastasNaFila();
    const mayWait = remember || this.savedPayments.has(txidHex);
    const maxSupBig = BigInt(this.net.maxSupply);
    let sumInBig = 0n, waiting = false;
    const addrs = [], tipos = [];
    {
      const ownInputs=new Set();
      for(const inp of tx.inputs){const k=outKey(toHex(inp.prevTxid),inp.prevIndex);if(ownInputs.has(k))return {status:'inválida',txidHex,reason:'entrada repetida'};ownInputs.add(k);}
      for (const inp of tx.inputs) {
        const k = outKey(toHex(inp.prevTxid), inp.prevIndex);
        if (spent.has(k)) return { status: 'conflito', txidHex, reason: 'gasta uma saída que outra transação pendente já gastou (tentativa de gasto duplo)' };
        const u = this._findOutput(k);
        if (!u) {
          const previous=toHex(inp.prevTxid);
          if(this.txLoc.has(previous))return {status:'conflito',txidHex,reason:'saída já gasta ou inexistente na cadeia local'};
          waiting = true;
          continue;
        }
        if (u.coinbase && this.height + 1 - u.height < this.net.coinbaseMaturity) {
          if (!mayWait) return { status: 'inválida', txidHex, reason: 'recompensa ainda não amadureceu' };
          waiting = true;
        }
        const deRaiz = TIPOS_RAIZ.has(u.type);
        if (deRaiz && !inp.prova && this.height + 1 - u.height < MATURIDADE_RAIZ || deRaiz && u.unconfirmed) {
          if (!mayWait) return { status: 'inválida', txidHex, reason: 'moeda de raiz ainda imatura' };
          waiting = true;
        } else if (inp.chave !== u.chave) return { status: 'inválida', txidHex, reason: 'a chave da entrada não é a da moeda' };
        else if (inp.prova) {
          const [o] = tx.outputs;
          if (o.type !== u.type || !bytesEqual(o.addr, u.addr) || o.value !== u.value - taxaDestravar(u.value)) return { status: 'inválida', txidHex, reason: 'destino ou valor do destravamento diferente do exigido' };
          if (inp.prova.corpo && !this.pagamentoMorreu(inp.prova.corpo, k)) return { status: 'inválida', txidHex, reason: 'o pagamento que esta moeda assinou ainda pode valer' };
        }
        addrs.push(u.addr);
        tipos.push(u.type);
        sumInBig += BigInt(u.value);
        if (sumInBig > maxSupBig) return { status: 'inválida', txidHex, reason: 'soma de entradas fora do limite' };
      }
    }
    let sumOutBig = 0n;
    for (const o of tx.outputs) {
      sumOutBig += BigInt(o.value);
      if (sumOutBig > maxSupBig) return { status: 'inválida', txidHex, reason: 'soma de saídas fora do limite' };
    }
    if (waiting) {
      if (simular) return { status: 'pendente', txidHex, reason: 'Faltam dados para validar as moedas deste pagamento' };
      if (!this.pendingTx.has(txidHex) && this.pendingTx.size >= MAX_STORED_PAYMENTS) {
        // Cheia: sai um sorteado que não esteja guardado.
        const soltos = [...this.pendingTx.keys()].filter((h) => !this.savedPayments.has(h));
        if (!soltos.length) return { status: 'inválida', txidHex, reason: 'Fila de validação cheia' };
        this.pendingTx.delete(soltos[Math.floor(Math.random() * soltos.length)]);
      }
      const stored = remember && await this._savePayment(txidHex, bytes, false);
      this.pendingTx.set(txidHex, this.savedPayments.get(txidHex)?.bytes ?? bytes);
      if (!quiet) this._emit({ type: 'tx', txidHex });
      return { status: 'pendente', txidHex, stored, reason: 'Faltam dados para validar as moedas deste pagamento' };
    }
    if (sumOutBig > sumInBig) return { status: 'inválida', txidHex, reason: 'gasta mais do que tem' };
    if (tx.version === TX_VERSION_DEVOLVER) {
      const reason = this._podeRenascer(tx.corpo) ? 'o pagamento que estas moedas assinaram ainda pode valer' : this._erroDaDevolucao(tx, (k) => this.utxo.get(k), (k) => this.raizes.get(k));
      if (reason) return { status: 'inválida', txidHex, reason };
    }
    if (tx.version === TX_VERSION_SEGUNDO) {
      const reason = this._erroDoSegundo(tx, (k) => this._findOutput(k));
      if (reason) return { status: 'inválida', txidHex, reason };
    }
    const sumIn = Number(sumInBig), sumOut = Number(sumOutBig);
    const err = await this._verifyPaymentSignatures(bytes, signedBytes, tx, txid, addrs, tipos);
    if (err) return { status: 'inválida', txidHex, reason: err };
    if (simular) return { status: 'aceita', txidHex, fee: sumIn - sumOut };
    const entry = { tx, bytes, txid, txidHex, fee: sumIn - sumOut, t: Date.now() };
    // Só depois da assinatura conferida: um pagamento falso nunca tira ninguém da fila.
    if ((this.mempool.size >= MAX_MEMPOOL_TXS || this._mempoolBytes() + bytes.length > MAX_MEMPOOL_BYTES)
      && !abrirEspaco(this, entry, MAX_MEMPOOL_TXS, MAX_MEMPOOL_BYTES)) {
      return { status: 'inválida', txidHex, reason: 'Fila de pagamentos cheia · tente de novo depois do próximo bloco' };
    }
    // Pagamento já conferido vale mesmo sem espaço para guardar a cópia.
    if (mayWait) await this._savePayment(txidHex, bytes, true).catch(() => null);
    this.pendingTx.delete(txidHex);
    this.mempool.set(txidHex, entry);
    this.allOutputs.set(txidHex, tx.outputs);
    if (!noRetry) await this._retryPending();
    if (!quiet) this._emit({ type: 'tx', txidHex });
    return { status: 'aceita', txidHex, fee: sumIn - sumOut };
  }

  // ------------------------------------------------------------ mineração

  /**
   * As saídas (ou a moeda nova de um destravamento) cabem nas filas das raízes, contando `usadas` ('fila' → chaves já
   * reservadas neste bloco)? Se couberem, reserva. Só olha as filas comuns e, no destravamento, a fila da moeda ou, se
   * ela encheu, a outra (a mesma escolha de _apply).
   */
  _cabeNasFilas(tx, usadas) {
    const pedidos = new Map();
    const [e] = tx.inputs;
    let naCoinbase = false;
    if (e?.prova) {
      const [o] = tx.outputs, r = `${o.type}:${toHex(o.addr)}`, metade = inicioFilaCoinbase(o.type), f = this.raizes.get(r) ?? SEM_FILAS;
      const cheia = (fila) => f[fila] + (usadas.get(`${r}:${fila}`) ?? 0) >= metade;
      naCoinbase = e.chave >= metade;
      if (cheia(naCoinbase ? 'coinbase' : 'comum')) naCoinbase = !naCoinbase;
    }
    for (const o of tx.outputs) if (TIPOS_RAIZ.has(o.type)) { const k = `${o.type}:${toHex(o.addr)}:${naCoinbase ? 'coinbase' : 'comum'}`; pedidos.set(k, (pedidos.get(k) ?? 0) + 1); }
    for (const [k, n] of pedidos) {
      const [tipo, addr, fila] = k.split(':');
      const folga = fila === 'coinbase' ? 1 : 0; // a última chave da coinbase fica para a recompensa do próprio bloco
      if ((this.raizes.get(`${tipo}:${addr}`) ?? SEM_FILAS)[fila] + (usadas.get(k) ?? 0) + n + folga > inicioFilaCoinbase(+tipo)) return false;
    }
    for (const [k, n] of pedidos) usadas.set(k, (usadas.get(k) ?? 0) + n);
    return true;
  }

  /**
   * Tira do bloco a transação que estouraria alguma raiz, e as que dependem dela: ficam para o próximo. Também o
   * destravamento ou a devolução cujo pagamento antigo poderia voltar a valer com outro pagamento da fila: invalidaria o bloco inteiro.
   */
  _semEstourarRaizes(picked) {
    if (!this.net.raiz) return picked;
    const usadas = new Map(), fora = new Set();
    return picked.filter((m) => {
      const [e] = m.tx.inputs, renasce = m.tx.version === TX_VERSION_DEVOLVER ? this._podeRenascer(m.tx.corpo)
        : !!e?.prova?.corpo && !this.pagamentoMorreu(e.prova.corpo, outKey(toHex(e.prevTxid), e.prevIndex));
      if (!renasce && !m.tx.inputs.some((i) => fora.has(toHex(i.prevTxid))) && this._cabeNasFilas(m.tx, usadas)) return true;
      fora.add(m.txidHex);
      return false;
    });
  }

  /** Monta o próximo bloco: coinbase para `minerAddr` + transações da mempool. */
  async template(minerAddr, extraText = 'Blokun') {
    const tip = this.tip;
    const height = tip.height + 1;
    const picked = this._semEstourarRaizes(escolherPagamentos(this, this.net.maxBlockBytes - HEADER_BYTES - 200));
    const fees = picked.reduce((s, m) => s + m.fee, 0);
    const cb = { coinbase: { height, extra: textEncoder.encode(extraText).slice(0, 64) }, inputs: [], outputs: [{ value: blockReward(height, this.net) + fees, addr: minerAddr }] };
    const cbBytes = encodeTx(cb);
    const txids = [await txidOf(cb), ...picked.map((m) => m.txid)];
    const header = {
      version: BLOCK_VERSION,
      prev: tip.hash,
      merkle: await merkleRoot(txids),
      time: Math.max(this.clock(), this.medianTimePast(tip) + 1, tip.header.time),
      bits: this.nextBits(tip),
      nonce: new Uint8Array(8),
    };
    return { height, header, headerBytes: encodeHeader(header), txs: [cbBytes, ...picked.map((m) => m.bytes)], target: compactToTarget(header.bits), reward: blockReward(height, this.net), fees };
  }

  // ------------------------------------------------------------ sincronização

  /** "Meu ponto": hashes (8 bytes) da cadeia em alturas h, h-1, h-2, h-4, h-8… 0. */
  locator(dense = 10) {
    const out = [];
    let h = this.height, step = 1;
    while (h > 0) {
      out.push(fromHex(this.best[h]).slice(0, 8));
      if (out.length >= dense) step *= 2;
      h -= step;
    }
    out.push(fromHex(this.best[0]).slice(0, 8));
    return out;
  }

  /** Dado o ponto de outro aparelho, quais blocos meus ele não tem. */
  blocksAfterLocator(locator, maxBytes = 30_000) {
    const prefix = new Map(this.best.map((hex, h) => [hex.slice(0, 16), h]));
    let fork = 0;
    for (const p of locator) {
      const h = prefix.get(toHex(p));
      if (h !== undefined) { fork = h; break; }
    }
    const out = [];
    let size = 0;
    for (let h = fork + 1; h <= this.height; h++) {
      const b = this.entryAt(h).bytes;
      if (out.length && size + b.length > maxBytes) break;
      out.push(b); size += b.length;
    }
    return { fork, blocks: out, complete: fork + out.length === this.height };
  }

  /** Toda a cadeia principal (sem a gênese), para arquivo/pen drive. */
  allBlocks() {
    return this.best.slice(1).map((hex) => this.entries.get(hex).bytes);
  }

  async importBlocks(list) {
    const counts = {};
    for (const b of list) {
      const r = await this.addBlock(b, { quiet: true });
      counts[r.status] = (counts[r.status] || 0) + 1;
    }
    this._emit({ type: 'sync' });
    return counts;
  }
}
