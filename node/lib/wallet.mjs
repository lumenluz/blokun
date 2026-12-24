// blokund · exchange wallet.
//
// Blokun addresses are W-OTS+ one-time keys (post-quantum, hash-based). One key may sign ONE
// message, ever. A second signature with the same key leaks enough of the secret for an attacker
// to forge signatures. This wallet is built around that rule:
//
//  1. Before any signature, the wallet writes a "spend" record (inputs, unsigned transaction,
//     request id) to its journal and fsyncs it. A key listed there may only ever sign that txid.
//     After a crash the same transaction is re-signed (signatures are deterministic) — never a
//     different one.
//  2. Each address spends at most ONE output. If an address received twice, only the first
//     output is spendable; the others are reported as "stranded" (see docs/EXCHANGE-INTEGRATION.md).
//  3. Deposits (outputs from other people's transactions) are spent only after `spendMinConf`
//     confirmations, to reduce the risk of losing inputs to a reorganisation.
//  4. Withdrawals to an address that already received coins are refused: the recipient could
//     not spend the second output. Fixed addresses (Root Address proposal, once active) can receive again.
//
// Key derivation is the app's: master = PBKDF2(seed), key i → address (src/core/wots.js). A wallet
// restored from the 17-word phrase in the Blokun app sees the same addresses.

import { createHash, randomBytes } from 'node:crypto';
import { toHex, fromHex } from '../../src/core/bytes.js';
import { deriveMaster, seedToPhrase, phraseToSeed } from '../../src/core/seed.js';
import { encodeTx, txidOf, sighash, decodeTx, decodeCorpoRaiz, ADDR_TYPE_WOTS, outKey } from '../../src/core/tx.js';
import { sha256 } from '../../src/core/hash.js';
import { inicioFilaCoinbase, MIN_RAIZ_NOS, taxaDestravar } from '../../src/core/raiz.js';
import { codigoDoTroco, codigoDaDevolucao, mestraDoTroco } from '../../src/core/keys.js';
import { SIG_BYTES } from '../../src/core/wots.js';
import { deriveAddress, sign as wotsSign } from './wots-native.mjs';
import { seal, open as openBox } from './secretbox.mjs';
import { Journal } from './storage.mjs';
import { encodeAddress, isFixed } from './addr.mjs';
import { RpcError, RPC } from './errors.mjs';
import { confirmations, prevOutput, locateTx } from './chainview.mjs';
import { openSync, writeSync, fsyncSync, closeSync, renameSync, readFileSync } from 'node:fs';

export const MAX_TX_BYTES = 64_000;          // < 65,535 (u16 length in blocks) and < relay limit (90,000 base64 chars)
export const MAX_OUTPUTS = 255;
export const DEFAULT_MAX_INPUTS = 40;
const RESCAN_GAP = 500;

const now = () => Math.floor(Date.now() / 1000);
const werr = (code, msg) => new RpcError(code, msg);

export class ExchangeWallet {
  #closed = false;
  /**
   * @param {object} o
   * @param {object} o.net         network params
   * @param {string} o.file        journal path
   * @param {object} o.chain       consensus Chain
   * @param {Set<string>} o.seenAddresses  every output address ever seen (OutputAddressMap.addresses)
   * @param {object} o.policy      { spendMinConf, maxInputs, feeRate (kostab/kB), minFee, keypool }
   */
  constructor({ net, file, chain, seenAddresses, policy, log = () => {}, derivePool = null }) {
    this.net = net;
    this.chain = chain;
    this.derivePool = derivePool;
    this.chainSeq = 0;           // bumps on every chain/mempool change (coins cache key)
    this.coinsCache = null;
    this.offChain = chain.onChange(() => { this.chainSeq++; });
    this.seen = seenAddresses;
    this.policy = { spendMinConf: 10, maxInputs: DEFAULT_MAX_INPUTS, feeRate: 0, minFee: 0, keypool: 1000, ...policy };
    this.log = log;
    this.journal = new Journal(file);
    this.keys = new Map();       // addrHex → { index, label, kind, created }
    this.byIndex = new Map();    // index → addrHex
    this.pool = [];              // derived, not handed out (addrHex, ascending index)
    this.imported = new Map();   // addrHex → { label, type, index? } (watch-only)
    this.used = new Map();       // addrHex → txid that this key signed (or will sign)
    this.intents = new Map();    // txid → { req, inputs, unsignedHex, fee, created, signedHex? }
    this.requests = new Map();   // request id → txid
    this.labels = new Map();     // addrHex → label
    this.picks = new Map();      // addrHex → outpoint chosen as the spendable output (journaled, survives reorgs)
    this.nextIndex = 0;
    this.secret = null;          // { enc:false, seed } | { enc:true, box }
    this.master = null;          // unlocked master key (Uint8Array) or null
    this.unlockTimer = null;
    this.mutex = Promise.resolve();
    this.watchOnly = false;
    this.version = 0;            // bumps when past blocks may become relevant (imports, restores)
  }

  // ---------------------------------------------------------------- lifecycle

  get exists() { return !!this.secret || this.watchOnly; }
  get encrypted() { return !!this.secret?.enc; }
  get locked() { return !this.watchOnly && !this.master; }

  /**
   * Opens the journal. Creates a fresh wallet when empty (unless `create` is false).
   * @param {string|null} passphrase   encrypts a NEW wallet from its first record: the seed is never
   *                                   written in plain text. The wallet ends locked, with a full keypool.
   * @param {boolean} requireEncryption refuse to create a new wallet whose seed would be stored in plain text
   */
  async open({ create = true, restoreSeed = null, watchOnly = false, passphrase = null, requireEncryption = false } = {}) {
    await this.journal.acquireWriter();
    const records = this.journal.read();
    for (const r of records) this.#apply(r);
    let lockAfterBirth = false;
    if (!records.length) {
      if (!create && !restoreSeed) return this;
      if (watchOnly) {
        this.#commitSync({ t: 'init', v: 1, net: this.net.id, c: now(), watchOnly: true });
      } else {
        if (!passphrase && requireEncryption) {
          throw new Error('Refusing to create a wallet with an unencrypted seed on this network. Start with -walletpassphrasefile=<file> (encrypted from the first byte), -watchonly (keys in blokun-signer) or -disablewallet. -insecureplaintextwallet overrides (not for funds).');
        }
        const seed = restoreSeed ?? new Uint8Array(randomBytes(32));
        let secret;
        if (passphrase) {
          try { secret = { enc: true, box: seal(seed, passphrase) }; } catch (e) { throw werr(RPC.WALLET_ENCRYPTION_FAILED, e.message); }
          lockAfterBirth = true;
        } else secret = { enc: false, seed: toHex(seed) };
        this.#commitSync({ t: 'init', v: 1, net: this.net.id, c: now(), secret });
        if (restoreSeed) this.#commitSync({ t: 'restore', c: now() });
        if (passphrase || restoreSeed) await this.#unlockWith(seed);
        // No rescan here: the chain is not synced yet, so it would find nothing. reconcileRestore() rescans after sync.
        // Encrypted restore: derive the rescan window now, while the seed is in memory, so the reconciliation
        // after sync can finish while the wallet is locked (see reconcileRestore).
        if (restoreSeed && passphrase) await this.topUpKeypool(Math.max(this.policy.keypool, RESCAN_GAP));
      }
    }
    if (lockAfterBirth) {
      // Encrypted from birth: derive the whole keypool now, so deposit addresses keep flowing while locked.
      await this.topUpKeypool(this.policy.keypool);
      this.lock();
      return this;
    }
    if (this.secret && !this.secret.enc) await this.#unlockWith(fromHex(this.secret.seed));
    if (this.master) {
      await this.topUpKeypool(Math.min(this.policy.keypool, 10));
      this.backgroundTopUp();
    }
    return this;
  }

  #apply(r) {
    switch (r.t) {
      case 'init':
        if (r.net !== this.net.id) throw new Error(`wallet belongs to ${r.net}, node runs ${this.net.id}`);
        if (r.watchOnly) this.watchOnly = true; else this.secret = r.secret;
        break;
      case 'secret': this.secret = r.secret; break;
      case 'key':
        this.keys.set(r.a, { index: r.i, label: '', kind: 'pool', created: r.c });
        this.byIndex.set(r.i, r.a);
        this.nextIndex = Math.max(this.nextIndex, r.i + 1);
        this.pool.push(r.a);
        break;
      case 'take': {
        const k = this.keys.get(r.a);
        if (!k) throw new Error(`journal: take of unknown key ${r.a}`);
        k.kind = r.k; k.label = r.l ?? ''; k.taken = r.c;
        if (r.l) this.labels.set(r.a, r.l);
        this.pool = this.pool.filter((a) => a !== r.a);
        break;
      }
      case 'found': // restored from chain during a rescan
        this.version++;
        this.keys.set(r.a, { index: r.i, label: '', kind: 'restored', created: r.c });
        this.byIndex.set(r.i, r.a);
        this.nextIndex = Math.max(this.nextIndex, r.i + 1);
        break;
      case 'codekey': // key derived from one of our payments: its return address, or change made by the app
        this.version++;
        this.keys.set(r.a, { index: 0, code: r.code, use: r.u, label: '', kind: r.u === 'devolucao' ? 'return' : 'change', created: r.c });
        break;
      case 'import': this.version++; this.imported.set(r.a, { label: r.l ?? '', type: r.ty ?? ADDR_TYPE_WOTS, index: r.i ?? null, reserved: r.k }); if (r.l) this.labels.set(r.a, r.l); break;
      case 'reserve': { const v = this.imported.get(r.a); if (v) { v.reserved = r.k; } if (r.l) this.labels.set(r.a, r.l); break; }
      case 'label': this.labels.set(r.a, r.l); { const k = this.keys.get(r.a); if (k) k.label = r.l; } break;
      case 'pick': this.picks.set(r.a, r.k); break;
      case 'spend':
        this.intents.set(r.txid, { req: r.req ?? null, requestDigest: r.requestDigest, inputs: r.inputs, unsignedHex: r.tx, fee: r.fee, created: r.c, signedHex: null, kind: r.kind ?? 'send' });
        if (r.req) this.requests.set(r.req, r.txid);
        for (const [, addrHex] of r.inputs) this.used.set(addrHex, r.txid);
        break;
      case 'signed': { const i = this.intents.get(r.txid); if (i) i.signedHex = r.hex; break; }
      case 'spentelsewhere': this.used.set(r.a, r.txid ?? 'external'); break;
      case 'restore': this.restorePending = true; break; // restored from the phrase: no signing or addresses until reconciled
      case 'reconciled': this.restorePending = false; this.reconciledAt = r.h; break;
      default: throw new Error(`journal: unknown record type ${r.t}`);
    }
  }

  #commitSync(...records) {
    this.journal.appendSync(...records);
    for (const r of records) this.#apply(r);
    this.coinsCache = null;
  }

  /** Serialises wallet mutations (address handout, signing). */
  exclusive(fn) {
    const run = this.mutex.then(fn, fn);
    this.mutex = run.catch(() => {});
    return run;
  }

  async #unlockWith(seed) {
    const master = await deriveMaster(seed);
    if (this.#closed) {
      master.fill(0); seed.fill(0);
      throw new Error('Wallet is closed');
    }
    this.master = master;
    this.seedBytes = seed;
  }

  // ---------------------------------------------------------------- encryption

  async encrypt(passphrase) {
    if (this.watchOnly) throw werr(RPC.WALLET_WRONG_ENC_STATE, 'Watch-only wallets hold no keys to encrypt');
    if (this.encrypted) throw werr(RPC.WALLET_WRONG_ENC_STATE, 'Error: running with an encrypted wallet, but encryptwallet was called.');
    let box;
    try { box = seal(this.seedBytes, passphrase); } catch (e) { throw werr(RPC.WALLET_ENCRYPTION_FAILED, e.message); }
    // Generate a large keypool first so deposit addresses keep flowing while locked.
    await this.topUpKeypool(this.policy.keypool);
    await this.exclusive(() => this.#commitSync({ t: 'secret', secret: { enc: true, box }, c: now() }));
    this.lock();
  }

  async unlock(passphrase, seconds) {
    if (!this.encrypted) throw werr(RPC.WALLET_WRONG_ENC_STATE, 'Error: running with an unencrypted wallet, but walletpassphrase was called.');
    const seed = openBox(this.secret.box, passphrase);
    if (!seed) throw werr(RPC.WALLET_PASSPHRASE_INCORRECT, 'Error: The wallet passphrase entered was incorrect.');
    await this.#unlockWith(seed);
    clearTimeout(this.unlockTimer);
    const ms = Math.min(Math.max(1, seconds) * 1000, 2 ** 31 - 1); // timers cap at ~24.8 days
    this.unlockTimer = setTimeout(() => this.lock(), ms);
    this.unlockTimer.unref?.();
    this.unlockedUntil = now() + Math.ceil(ms / 1000);
    this.backgroundTopUp();
  }

  lock() {
    if (!this.encrypted) throw werr(RPC.WALLET_WRONG_ENC_STATE, 'Error: running with an unencrypted wallet, but walletlock was called.');
    clearTimeout(this.unlockTimer);
    this.master?.fill(0); this.seedBytes?.fill(0);
    this.master = null; this.seedBytes = null; this.unlockedUntil = 0;
  }

  #needKeys() {
    if (this.watchOnly) throw werr(RPC.WALLET_ERROR, 'This is a watch-only wallet: sign offline with blokun-signer');
    if (!this.master) throw werr(RPC.WALLET_UNLOCK_NEEDED, 'Error: Please enter the wallet passphrase with walletpassphrase first.');
  }

  /**
   * A wallet restored from its phrase does not know yet which one-time keys the old wallet used: the chain was not
   * synced when it was restored, and a payment the old wallet signed may still be in the relays' mempool. Signing
   * or handing out an address before the node has synced and re-scanned could reuse a key, so both wait.
   */
  #needReconciled() {
    if (this.restorePending) throw werr(RPC.WALLET_ERROR, 'Wallet restored from its phrase: waiting until the node is synced and has re-scanned the chain and mempool for used keys (blokun_walletrestore shows progress). No payment is signed and no address is handed out before that, so no one-time key is reused.');
  }

  /**
   * Finishes a restore once the node is synced: rescans the keys (gap limit) against the full chain and marks every key
   * spent on chain or in the mempool. With a locked wallet the rescan uses the keys derived at restore; if the old
   * wallet used keys beyond that window, it waits for walletpassphrase. Returns { done, reason? }.
   */
  async reconcileRestore() {
    if (!this.restorePending) return { done: true };
    if (this.master) await this.rescanKeys();
    else if (this.#codedCandidates().length) return { done: false, reason: 'the old wallet has payments whose change or returned coins can only be found with the seed; unlock the wallet (walletpassphrase)' };
    else {
      let lastSeen = -1, maxIndex = -1;
      for (const [a, k] of this.keys) { maxIndex = Math.max(maxIndex, k.index); if (this.seen.has(a)) lastSeen = Math.max(lastSeen, k.index); }
      if (lastSeen + RESCAN_GAP > maxIndex) return { done: false, reason: `key ${lastSeen} was used; unlock the wallet (walletpassphrase) so the rescan can derive past index ${maxIndex}` };
      await this.syncUsed();
    }
    await this.exclusive(() => {
      this.syncUsedFromChain();
      this.#commitSync({ t: 'reconciled', h: this.chain.height, c: now() });
    });
    return { done: true };
  }

  async backupPhrase() { this.#needKeys(); return seedToPhrase(this.seedBytes); }

  // ---------------------------------------------------------------- addresses

  isMine(addrHex) { return this.keys.has(addrHex) || this.imported.has(addrHex); }
  ownsKey(addrHex) { return this.keys.has(addrHex); }
  label(addrHex) { return this.labels.get(addrHex) ?? ''; }

  backgroundTopUp() {
    if (this.toppingUp || !this.master) return;
    this.toppingUp = this.topUpKeypool().catch((e) => this.log('warn', `keypool: ${e.message}`)).finally(() => { this.toppingUp = null; });
  }

  /** Derives keys until the pool has `target` fresh addresses. Requires the master key. */
  async topUpKeypool(target = this.policy.keypool) {
    if (!this.master) return 0;
    let added = 0;
    while (this.pool.length < target && this.master) {
      const batch = [];
      const from = this.nextIndex;
      if (this.derivePool) {
        const count = Math.min(64, target - this.pool.length);
        const addrs = await this.derivePool.derive(this.master, from, count);
        if (!this.master) break;
        addrs.forEach((a, i) => batch.push({ t: 'key', i: from + i, a, c: now() }));
      } else {
        for (let i = 0; i < Math.min(4, target - this.pool.length); i++) batch.push({ t: 'key', i: from + i, a: toHex(deriveAddress(this.master, from + i)), c: now() });
      }
      await this.exclusive(() => {
        // Re-check under the lock: another caller may have extended the pool.
        const fresh = batch.filter((r) => r.i >= this.nextIndex);
        if (fresh.length && fresh[0].i === this.nextIndex) this.#commitSync(...fresh);
      });
      added += batch.length;
      await new Promise((r) => setImmediate(r)); // keep RPC responsive while deriving
    }
    return added;
  }

  /** Hands out a fresh address. Never returns an address that has appeared on chain or in the mempool. */
  /** Next imported signer address that never received and was never handed out (watch-only wallets). */
  #reserveImported(kind, label = '') {
    for (const [a, v] of this.imported) {
      if (v.index == null || v.reserved || this.seen.has(a) || this.used.has(a)) continue;
      this.#commitSync({ t: 'reserve', a, k: kind, l: label || undefined, c: now() });
      return a;
    }
    throw werr(RPC.WALLET_KEYPOOL_RAN_OUT, 'No fresh signer address left: export more with blokun-signer and import them (blokun_importsignerkeys)');
  }

  async newAddress(label = '', kind = 'receive') {
    if (this.watchOnly) {
      return this.exclusive(() => { const a = this.#reserveImported(kind, label); return { addrHex: a, text: encodeAddress(this.net, fromHex(a)) }; });
    }
    this.#needReconciled();
    return this.exclusive(async () => {
      for (;;) {
        let addrHex = this.pool[0];
        if (!addrHex) {
          if (!this.master) throw werr(RPC.WALLET_KEYPOOL_RAN_OUT, 'Error: Keypool ran out, please call keypoolrefill first');
          const index = this.nextIndex;
          this.#commitSync({ t: 'key', i: index, a: toHex(deriveAddress(this.master, index)), c: now() });
          addrHex = this.pool[0];
        }
        if (this.seen.has(addrHex)) {
          // Already received on chain (e.g. the same seed is used elsewhere): skip it, never hand it out.
          this.#commitSync({ t: 'take', a: addrHex, k: 'skipped', l: '', c: now() });
          continue;
        }
        this.#commitSync({ t: 'take', a: addrHex, k: kind, l: label || undefined, c: now() });
        if (this.pool.length < this.policy.keypool / 2) this.backgroundTopUp();
        return { addrHex, text: encodeAddress(this.net, fromHex(addrHex)) };
      }
    });
  }

  setLabel(addrHex, label) { return this.exclusive(() => this.#commitSync({ t: 'label', a: addrHex, l: label, c: now() })); }

  /** Watch-only import. `index` lets blokun-signer sign for this address offline. */
  importAddress(addrHex, { label = '', type = ADDR_TYPE_WOTS, index = null, project = false } = {}) {
    return this.exclusive(() => {
      if (project) {
        const current = this.imported.get(addrHex);
        if (this.isMine(addrHex) && (current?.index !== index || (current.reserved && current.reserved !== 'project'))) {
          throw werr(RPC.INVALID_PARAMETER, 'Project address already assigned to a different use');
        }
        if (current?.reserved === 'project') return false;
        const reserve = { t: 'reserve', a: addrHex, k: 'project', c: now() };
        if (current) { this.#commitSync(reserve); return false; }
        // Store the reservation on import and in the existing record format, so
        // a project address remains unavailable for change after a restart.
        this.#commitSync({ t: 'import', a: addrHex, ty: type, i: index, k: 'project', c: now() }, reserve);
        return true;
      }
      if (this.isMine(addrHex)) { if (label) this.#commitSync({ t: 'label', a: addrHex, l: label, c: now() }); return false; }
      this.#commitSync({ t: 'import', a: addrHex, l: label || undefined, ty: type, i: index ?? undefined, c: now() });
      return true;
    });
  }

  /** Finds used keys of a restored seed on chain (gap limit 500, like the app). */
  async rescanKeys(gap = RESCAN_GAP) {
    this.#needKeys();
    let last = -1;
    const found = [];
    // Keys already in the journal are not derived again; the rest are derived in batches on the worker threads
    // when available (W-OTS+ derivation is slow: deriving 500 keys on the main thread blocked RPC for ~18 s).
    for (let from = 0; from <= last + gap; from += 64) {
      const count = Math.min(64, last + gap + 1 - from);
      const known = Array.from({ length: count }, (_, j) => this.byIndex.get(from + j) ?? null);
      let derived = null;
      if (known.some((x) => !x)) {
        const master = this.master;
        if (!master) throw werr(RPC.WALLET_UNLOCK_NEEDED, 'Error: Please enter the wallet passphrase with walletpassphrase first.');
        derived = this.derivePool ? await this.derivePool.derive(master, from, count) : Array.from({ length: count }, (_, j) => toHex(deriveAddress(master, from + j)));
      }
      for (let j = 0; j < count; j++) {
        const i = from + j, a = known[j] ?? derived[j];
        if (this.seen.has(a)) { last = i; if (!this.keys.has(a)) found.push({ t: 'found', i, a, c: now() }); }
      }
      await new Promise((r) => setImmediate(r));
    }
    await this.exclusive(() => {
      if (found.length) this.#commitSync(...found);
      this.nextIndex = Math.max(this.nextIndex, last + 1);
    });
    await this.syncUsed();
    return { found: found.length, nextIndex: this.nextIndex };
  }

  /** syncUsedFromChain behind the wallet lock: never runs in the middle of a payment being built. */
  syncUsed(fromHeight = 0) {
    return this.exclusive(async () => { await this.#findCoded(fromHeight); return this.syncUsedFromChain(fromHeight); });
  }

  // ---------------------------------------------------------------- keys derived from a payment (Root Address proposal)

  get #raizActive() { return !!this.net.raiz && this.chain.estadoRaiz().estado === 'ativa'; }
  #decode(bytes) { return decodeTx(bytes, 0, { raiz: !!this.net.raiz }); }

  /** [master, index] that signs for an own address. */
  async #signingKey(addrHex, master = this.master) {
    const k = this.keys.get(addrHex);
    return k.code ? [await mestraDoTroco(master, fromHex(k.code), k.use), 0] : [master, k.index];
  }

  /**
   * Transactions of our coins that pay an address this wallet does not know and that may be its own: a returned coin
   * (versions 4 and 5), or change created by the app from the same phrase. Only the seed can tell.
   */
  #codedCandidates(fromHeight = 0) {
    if (!this.net.raiz) return [];
    const out = [], mine = new Set();
    const look = (t) => {
      const { tx } = t, o = tx.version >= 4 ? tx.outputs[0] : tx.version === 2 && tx.outputs.length === 2 && !this.intents.has(t.txidHex) ? tx.outputs[1] : null;
      if (!o || (o.type ?? ADDR_TYPE_WOTS) !== ADDR_TYPE_WOTS || this.isMine(toHex(o.addr)) || this.notOurs?.has(t.txidHex)) return;
      if (tx.inputs.some((i) => { const p = prevOutput(this.chain, i); return p && (this.isMine(toHex(p.addr)) || mine.has(toHex(p.addr))); })) { out.push({ t, o }); mine.add(toHex(o.addr)); }
    };
    for (let h = Math.max(0, fromHeight); h < this.chain.best.length; h++) for (const t of this.chain.entries.get(this.chain.best[h]).txs) look(t);
    for (const m of this.chain.mempool.values()) look(m);
    return out;
  }

  /** Derives and journals the own addresses among those candidates. Call with the lock held. */
  async #findCoded(fromHeight = 0) {
    const master = this.master;
    if (!master) return 0;
    let found = 0;
    for (const { t: { tx, txidHex }, o } of this.#codedCandidates(fromHeight)) {
      const use = tx.version >= 4 ? 'devolucao' : 'troco', code = tx.version >= 4 ? await codigoDaDevolucao(tx.corpo) : await codigoDoTroco(tx, o.value);
      const key = await mestraDoTroco(master, code, use);
      if (this.master !== master) throw werr(RPC.WALLET_UNLOCK_NEEDED, 'Wallet was locked during the scan');
      if (toHex(deriveAddress(key, 0)) !== toHex(o.addr)) { (this.notOurs ??= new Set()).add(txidHex); continue; }
      this.#commitSync({ t: 'codekey', a: toHex(o.addr), u: use, code: toHex(code), c: now() });
      found++;
    }
    return found;
  }

  // ---------------------------------------------------------------- recovery

  /**
   * Body (txid form) of the payment that key signed: ours, or found on chain. A key marked by a returned coin (versions
   * 4 and 5) leads to the original payment inside it, already verified by consensus.
   */
  #signedBody(txid) {
    const own = this.intents.get(txid);
    if (own) return encodeTx(this.#decode(fromHex(own.unsignedHex)).tx, false);
    const tx = locateTx(this.chain, txid)?.t.tx;
    return tx?.morta ?? (tx?.version === 2 ? encodeTx(tx, false) : null);
  }

  /** How a coin whose one-time key already signed can still be moved: { kind, of, body, corpo, position }, or null. */
  #recovery(coin) {
    const of = this.used.get(coin.addrHex);
    if (!of || !this.keys.has(coin.addrHex) || !this.#raizActive) return null;
    let body, corpo;
    try { body = this.#signedBody(of); corpo = body && decodeCorpoRaiz(body); } catch { return null; }
    if (!corpo?.devolucao || toHex(corpo.devolucao.addr) === coin.addrHex) return null;
    const own = corpo.inputs.findIndex((e) => e.nSigs && outKey(toHex(e.prevTxid), e.prevIndex) === coin.key);
    if (own >= 0) return this.chain.pagamentoMorreu(corpo, coin.key) ? { kind: 'return', of, body, corpo, position: own } : null;
    const position = corpo.inputs.findIndex((e) => { const o = e.nSigs && prevOutput(this.chain, e); return o && toHex(o.addr) === coin.addrHex; });
    return position < 0 ? null : { kind: 'second-deposit', of, body, corpo, position };
  }

  /**
   * An own payment that can no longer enter this chain (an input is gone, or the fixed address it pays is full). A
   * reorganisation can still change that until the returned coins are confirmed.
   */
  isDead(txid) {
    const i = this.intents.get(txid);
    if (!i || !this.net.raiz || i.unsignedHex.slice(0, 2) !== '02' || this.chain.txLoc.has(txid) || this.chain.mempool.has(txid)) return false;
    return this.chain.pagamentoMorreu(decodeCorpoRaiz(this.#signedBody(txid)), null);
  }

  /**
   * Moves every recoverable coin to the return address signed in the payment that used its key. Costs 0.01% to the
   * miner (consensus rule). Signs nothing new: it repeats the signature of that payment. Safe to call again.
   */
  async recover(broadcast) {
    this.#needKeys();
    this.#needReconciled();
    return this.exclusive(async () => {
      const master = this.master, mature = (c) => !c.coinbase || this.chain.height + 1 - c.height >= this.chain.net.coinbaseMaturity;
      const jobs = new Map();
      for (const c of this.coins()) {
        if (c.status !== 'recoverable' || c.confirmations < 1) continue;
        const r = this.#recovery(c);
        if (!r) continue;
        const id = r.kind === 'return' ? r.of : c.addrHex;
        if (!jobs.has(id)) jobs.set(id, { ...r, coins: [] });
        jobs.get(id).coins.push({ ...c, position: r.position });
      }
      const sign = async (addrHex, body, position) => {
        const [key, index] = await this.#signingKey(addrHex, master), digest = await sighash(await sha256(body), position);
        if (this.master !== master) throw werr(RPC.WALLET_UNLOCK_NEEDED, 'Wallet was locked during the recovery');
        return wotsSign(key, index, digest);
      };
      const out = [];
      for (const { kind, of, body, corpo, position, coins } of jobs.values()) {
        // The key may only repeat what it already signed: a body of ours must hash to the txid the key is bound to.
        if (this.intents.has(of) && toHex(await sha256(body)) !== of) throw new Error(`journal: payment ${of} does not hash to its id`);
        const to = toHex(corpo.devolucao.addr);
        if (!this.keys.has(to)) {
          // The payment was made by another copy of this wallet (the app): prove that the return address is ours first.
          const code = await codigoDaDevolucao(corpo), key = await mestraDoTroco(master, code, 'devolucao');
          if (this.master !== master) throw werr(RPC.WALLET_UNLOCK_NEEDED, 'Wallet was locked during the recovery');
          if (toHex(deriveAddress(key, 0)) !== to) { this.log('warn', `recover: the return address signed in ${of} is not from this wallet; left untouched`); continue; }
          this.#commitSync({ t: 'codekey', a: to, u: 'devolucao', code: toHex(code), c: now() });
        }
        const groups = [];
        if (kind === 'return') { if (coins.every(mature)) groups.push([...coins].sort((a, b) => a.position - b.position)); }
        else {
          const sorted = coins.filter(mature).sort((a, b) => (a.txid + String.fromCharCode(a.vout) < b.txid + String.fromCharCode(b.vout) ? -1 : 1));
          for (let i = 0; i < sorted.length; i += 255) groups.push(sorted.slice(i, i + 255));
        }
        for (const g of groups) {
          const total = g.reduce((s, c) => s + c.value, 0), fee = taxaDestravar(total), outputs = [{ value: total - fee, ...corpo.devolucao }];
          const ref = (c) => ({ prevTxid: fromHex(c.txid), prevIndex: c.vout });
          const tx = kind === 'return'
            ? { version: 4, coinbase: null, morta: body, corpo, outputs, inputs: await Promise.all(g.map(async (c) => ({ ...ref(c), posicao: c.position, sigs: [await sign(c.addrHex, body, c.position)] }))) }
            : { version: 5, coinbase: null, morta: body, corpo, outputs, posicao: position, sigs: [await sign(g[0].addrHex, body, position)], inputs: g.map(ref) };
          const bytes = encodeTx(tx), result = await broadcast(bytes);
          this.coinsCache = null;
          out.push({ txid: toHex(await txidOf(tx)), kind, of, amount: total - fee, fee, inputs: g.length, ...(result?.error ? { error: result.error } : {}) });
        }
      }
      return out;
    });
  }

  /** Marks keys whose outputs were spent by transactions this wallet did not sign (shared seed). Call with the lock held. */
  syncUsedFromChain(fromHeight = 0) {
    const marks = [];
    const check = (t) => {
      if (t.tx.coinbase) return;
      for (const inp of t.tx.inputs) {
        const o = prevOutput(this.chain, inp);
        if (!o) continue;
        const a = toHex(o.addr);
        if (this.keys.has(a) && !this.used.has(a) && !marks.some((m) => m.a === a)) marks.push({ t: 'spentelsewhere', a, txid: t.txidHex, c: now() });
      }
    };
    for (let h = Math.max(0, fromHeight); h < this.chain.best.length; h++) for (const t of this.chain.entries.get(this.chain.best[h]).txs) check(t);
    for (const m of this.chain.mempool.values()) check(m);
    if (marks.length) this.#commitSync(...marks);
    return marks.length;
  }

  // ---------------------------------------------------------------- coins

  /**
   * Wallet outputs of the best chain plus mempool outputs, classified.
   * status: spendable | immature | pending-confirmations | stranded | key-used | recoverable | spending | watch-only | unconfirmed
   */
  coins() {
    const key = `${this.chain.tipHex}|${this.chainSeq}|${this.chain.mempool.size}|${this.picks.size}`;
    if (this.coinsCache?.key === key) return this.coinsCache.rows;
    const rows = this.#computeCoins();
    this.coinsCache = { key, rows };
    return rows;
  }

  /**
   * Journals, for every own address whose first output is confirmed, which output is the spendable one.
   * Called after each block (and at start). Only addresses without a pick are written.
   */
  notePicks() {
    const recs = [];
    const per = new Map();
    for (const r of this.coins()) {
      if (r.confirmations < 1 || this.picks.has(r.addrHex)) continue;
      if (r.status === 'stranded' || r.status === 'key-used' || r.status === 'recoverable') { if (!per.has(r.addrHex)) per.set(r.addrHex, null); continue; }
      per.set(r.addrHex, r.key);
    }
    for (const [a, k] of per) if (k) recs.push({ t: 'pick', a, k, c: now() });
    if (!recs.length) return 0;
    this.#commitSync(...recs);
    return recs.length;
  }

  #computeCoins() {
    const chain = this.chain;
    const spent = chain._mempoolSpent();
    const tip = chain.height;
    const rows = [];
    const perAddress = new Map();
    for (const [key, u] of chain.utxo) {
      if (!this.isMine(u.addrHex)) continue;
      const row = { key, txid: key.slice(0, 64), vout: Number(key.slice(65)), addrHex: u.addrHex, value: u.value, height: u.height, coinbase: u.coinbase, confirmations: tip - u.height + 1, type: u.type ?? ADDR_TYPE_WOTS };
      rows.push(row);
      if (!perAddress.has(u.addrHex)) perAddress.set(u.addrHex, []);
      perAddress.get(u.addrHex).push(row);
    }
    for (const m of chain.mempool.values()) {
      m.tx.outputs.forEach((o, vout) => {
        const addrHex = toHex(o.addr);
        if (!this.isMine(addrHex)) return;
        const row = { key: outKey(m.txidHex, vout), txid: m.txidHex, vout, addrHex, value: o.value, height: null, coinbase: false, confirmations: 0, type: o.type ?? ADDR_TYPE_WOTS };
        rows.push(row);
        if (!perAddress.has(addrHex)) perAddress.set(addrHex, []);
        perAddress.get(addrHex).push(row);
      });
    }
    // One spendable output per address: the FIRST one received (oldest confirmed; ties by outpoint).
    // Later outputs at the same address are stranded. The choice is journaled at the first confirmation
    // (notePicks), so a reorganisation that mines the payments in another order cannot flip it.
    const chosen = new Set();
    for (const [addrHex, list] of perAddress) {
      if (list.length > 1) {
        const picked = this.picks.get(addrHex);
        const best = list.find((r) => r.key === picked) ?? [...list].sort((a, b) => b.confirmations - a.confirmations || (a.key < b.key ? -1 : 1))[0];
        chosen.add(best.key);
        for (const r of list) if (r !== best) r.reused = true;
      } else chosen.add(list[0].key);
      void addrHex;
    }
    for (const r of rows) {
      const own = this.intents.has(r.txid);
      if (spent.has(r.key)) r.status = 'spending';
      else if (this.used.has(r.addrHex)) r.status = r.confirmations > 0 && this.#recovery(r) ? 'recoverable' : 'key-used';
      else if (!chosen.has(r.key)) r.status = 'stranded';
      else if (!this.keys.has(r.addrHex)) r.status = this.imported.get(r.addrHex)?.index != null ? 'watch-only' : 'watch-only';
      else if (r.confirmations === 0) r.status = own ? 'unconfirmed-own' : 'unconfirmed';
      else if (r.coinbase && tip + 1 - r.height < chain.net.coinbaseMaturity) r.status = 'immature';
      else if (!own && r.confirmations < this.policy.spendMinConf) r.status = 'pending-confirmations';
      else r.status = 'spendable';
    }
    return rows;
  }

  balances() {
    const b = { spendable: 0n, pendingConfirmations: 0n, unconfirmed: 0n, unconfirmedOwn: 0n, immature: 0n, stranded: 0n, keyUsed: 0n, recoverable: 0n, watchOnly: 0n, watchOnlyPending: 0n };
    for (const r of this.coins()) {
      const v = BigInt(r.value);
      if (r.status === 'spendable') b.spendable += v;
      else if (r.status === 'pending-confirmations') b.pendingConfirmations += v;
      else if (r.status === 'unconfirmed') b.unconfirmed += v;
      else if (r.status === 'unconfirmed-own') b.unconfirmedOwn += v;
      else if (r.status === 'immature') b.immature += v;
      else if (r.status === 'stranded') b.stranded += v;
      else if (r.status === 'key-used') b.keyUsed += v;
      else if (r.status === 'recoverable') b.recoverable += v;
      else if (r.status === 'watch-only') { if (r.confirmations > 0) b.watchOnly += v; else b.watchOnlyPending += v; }
    }
    return b;
  }

  // ---------------------------------------------------------------- sending

  #feeFor(size) {
    const rate = BigInt(this.policy.feeRate);
    const fee = (BigInt(size) * rate + 999n) / 1000n;
    return fee > BigInt(this.policy.minFee) ? fee : BigInt(this.policy.minFee);
  }

  /** Size in bytes of a transaction with n single-signature inputs and these outputs. */
  static txSize(nInputs, nOutputs, withReturn = false) { return (withReturn ? 34 : 0) + 1 + 1 + nInputs * (32 + 1 + 1 + SIG_BYTES) + 1 + nOutputs * (8 + 1 + 32); }

  /**
   * Validates destinations: network, no duplicates, never-used addresses, not this wallet.
   * @param {{addrHex, type, value: bigint, text}[]} outputs
   */
  checkDestinations(outputs) {
    if (!outputs.length) throw werr(RPC.INVALID_PARAMETER, 'Invalid parameter, at least one output is required');
    if (outputs.length > MAX_OUTPUTS - 1) throw werr(RPC.INVALID_PARAMETER, `Too many outputs (max ${MAX_OUTPUTS - 1} per transaction; split the batch)`);
    const dup = new Set();
    for (const o of outputs) {
      if (dup.has(o.addrHex)) throw werr(RPC.INVALID_PARAMETER, `Invalid parameter, duplicated address: ${o.text}`);
      dup.add(o.addrHex);
      if (this.isMine(o.addrHex)) throw werr(RPC.INVALID_ADDRESS_OR_KEY, `Address belongs to this wallet: ${o.text}`);
      if (isFixed(o.type)) {
        if (!this.#raizActive) throw werr(RPC.INVALID_ADDRESS_OR_KEY, `Fixed addresses are not active on this network yet: ${o.text}`);
        if (o.value < BigInt(MIN_RAIZ_NOS)) throw werr(RPC.INVALID_PARAMETER, `Amount to a fixed address must be at least 0.00001 BLUN: ${o.text}`);
        if (this.roomAt(o.type, o.addrHex) < 1) throw werr(RPC.INVALID_ADDRESS_OR_KEY, `This fixed address is full; ask the recipient for a new one: ${o.text}`);
      } else if (this.seen.has(o.addrHex)) {
        throw werr(RPC.INVALID_ADDRESS_OR_KEY, `Address already received a payment and must not be reused (Blokun addresses are one-time post-quantum keys): ${o.text}`);
      }
      if (o.value <= 0n) throw werr(RPC.TYPE_ERROR, 'Amount must be greater than 0');
    }
  }

  /** Payments a fixed address can still receive, counting the ones waiting for a block. */
  roomAt(type, addrHex) {
    let waiting = 0;
    for (const m of this.chain.mempool.values()) for (const o of m.tx.outputs) if (o.type === type && toHex(o.addr) === addrHex) waiting++;
    return Math.max(0, inicioFilaCoinbase(type) - (this.chain.raizes.get(`${type}:${addrHex}`)?.comum ?? 0) - waiting);
  }

  #requestDigest(kind, outputs, subtractFeeFrom) {
    const destinations = outputs.map(o => [o.addrHex, o.type ?? ADDR_TYPE_WOTS, o.value.toString()]);
    destinations.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    // Fee remainders go to the first recipient in this list, so preserve that order.
    const feeRecipients = subtractFeeFrom.map(index => outputs[index].addrHex);
    const payload = JSON.stringify(['blokund/withdrawal/v1', this.net.id, kind, destinations, feeRecipients]);
    return createHash('sha256').update(payload).digest('hex');
  }

  #priorRequest(requestId, requestDigest, kind) {
    const txid = this.requests.get(requestId);
    if (!txid) return null;
    const intent = this.intents.get(txid);
    // Legacy journals contain the final transaction but may omit the pre-fee amounts.
    if (intent.kind !== kind || (intent.requestDigest && intent.requestDigest !== requestDigest)) {
      throw werr(RPC.INVALID_PARAMETER, 'request_id already belongs to a different withdrawal');
    }
    return { txid, duplicate: true, fee: intent.fee };
  }

  /**
   * Builds, records, signs and broadcasts a payment.
   * @param {object} p
   * @param {{addrHex, type, value: bigint, text}[]} p.outputs
   * @param {string|null} p.requestId    idempotency key for an authorised withdrawal
   * @param {number[]} p.subtractFeeFrom output indexes that pay the fee
   * @param {(bytes: Uint8Array) => Promise<object>} broadcast
   */
  async send({ outputs, requestId = null, subtractFeeFrom = [], kind = 'send', inputsFilter = null, maxInputs = this.policy.maxInputs }, broadcast) {
    this.#needKeys();
    this.#needReconciled();
    return this.exclusive(async () => {
      const requestDigest = requestId == null ? undefined : this.#requestDigest(kind, outputs, subtractFeeFrom);
      const existing = this.#priorRequest(requestId, requestDigest, kind);
      if (existing) return existing;
      if (kind === 'send') this.checkDestinations(outputs);
      const coins = this.coins().filter((c) => c.status === 'spendable' && (!inputsFilter || inputsFilter(c)));
      const plan = this.#select(coins, outputs, subtractFeeFrom, kind, Math.min(maxInputs, this.policy.maxInputs));
      return this.#commitAndSign(plan, { requestId, requestDigest, kind }, broadcast);
    });
  }

  #select(coins, outputs, subtractFeeFrom, kind, maxIn = this.policy.maxInputs) {
    const size = (i, o) => ExchangeWallet.txSize(i, o, this.#raizActive);
    const want = outputs.reduce((s, o) => s + o.value, 0n);
    let picked = [];
    if (kind === 'consolidate') {
      picked = [...coins].sort((a, b) => a.value - b.value).slice(0, maxIn);
      if (picked.length < 2) throw werr(RPC.WALLET_ERROR, 'Nothing to consolidate (needs at least 2 spendable outputs)');
    } else {
      // Largest first: fewest inputs, fewest signatures, smallest transaction.
      const sorted = [...coins].sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1));
      let total = 0n;
      for (const c of sorted) {
        if (picked.length >= maxIn) break;
        picked.push(c); total += BigInt(c.value);
        const fee = subtractFeeFrom.length ? 0n : this.#feeFor(size(picked.length, outputs.length + 1));
        if (total >= want + fee) break;
      }
      const total2 = picked.reduce((s, c) => s + BigInt(c.value), 0n);
      const feeNeeded = subtractFeeFrom.length ? 0n : this.#feeFor(size(picked.length, outputs.length + 1));
      if (total2 < want + feeNeeded) {
        const all = coins.reduce((s, c) => s + BigInt(c.value), 0n);
        if (all >= want + feeNeeded) throw werr(RPC.WALLET_INSUFFICIENT_FUNDS, `Transaction would need more than ${maxIn} inputs. Run blokun_consolidate first, or send a smaller amount.`);
        throw werr(RPC.WALLET_INSUFFICIENT_FUNDS, 'Insufficient funds');
      }
    }
    const totalIn = picked.reduce((s, c) => s + BigInt(c.value), 0n);
    const outs = outputs.map((o) => ({ ...o }));
    // Fee and change. With change the transaction has one more output.
    let fee = this.#feeFor(size(picked.length, outs.length + 1));
    if (subtractFeeFrom.length) {
      const share = fee / BigInt(subtractFeeFrom.length);
      let rest = fee - share * BigInt(subtractFeeFrom.length);
      for (const i of subtractFeeFrom) {
        const cut = share + rest; rest = 0n;
        outs[i].value -= cut;
        if (outs[i].value <= 0n || (isFixed(outs[i].type) && outs[i].value < BigInt(MIN_RAIZ_NOS))) throw werr(RPC.WALLET_ERROR, 'The transaction amount is too small to pay the fee');
      }
    }
    let change = totalIn - outs.reduce((s, o) => s + o.value, 0n) - fee;
    if (change < 0n) throw werr(RPC.WALLET_INSUFFICIENT_FUNDS, 'Insufficient funds');
    if (change === 0n) fee = totalIn - outs.reduce((s, o) => s + o.value, 0n);
    return { picked, outs, fee, change };
  }

  /** Every input against the live chain state (not the coins cache), right before an intent is committed. */
  #liveCheck(picked) {
    const liveSpent = this.chain._mempoolSpent();
    for (const c of picked) {
      const live = this.chain.utxo.get(c.key);
      if (!live || live.addrHex !== c.addrHex || live.value !== c.value || liveSpent.has(c.key)) {
        this.coinsCache = null;
        throw werr(RPC.WALLET_ERROR, 'Wallet state changed while building the transaction; retry');
      }
    }
  }

  /**
   * Last look before the durable intent, with nothing awaited in between: another copy of this wallet (same phrase)
   * may have spent one of these one-time keys while the transaction was being built.
   */
  #recheckKeys(picked) {
    this.syncUsedFromChain(this.chain.height - 1);
    this.#liveCheck(picked);
    for (const c of picked) if (this.used.has(c.addrHex)) throw werr(RPC.WALLET_ERROR, 'Wallet state changed while building the transaction: key already used; retry');
  }

  async #commitAndSign({ picked, outs, fee, change }, { requestId, requestDigest, kind }, broadcast) {
    // Re-check every input against the live chain state (not the coins cache) and every key,
    // right before committing: a wrong input here would burn one-time keys for nothing.
    this.#liveCheck(picked);
    for (const c of picked) {
      const k = this.keys.get(c.addrHex);
      if (!k) throw werr(RPC.WALLET_ERROR, 'internal: input not owned');
      if (this.used.has(c.addrHex)) throw werr(RPC.WALLET_ERROR, 'internal: key already used');
      if (toHex(deriveAddress(...await this.#signingKey(c.addrHex))) !== c.addrHex) throw new Error(`key index mismatch for ${c.addrHex}: journal corrupted, stopping`);
    }
    const outputs = outs.map((o) => ({ value: Number(o.value), type: o.type ?? ADDR_TYPE_WOTS, addr: fromHex(o.addrHex) }));
    let changeAddr = null;
    if (change > 0n) {
      // Change goes to a fresh key, recorded before the transaction that pays it.
      let addrHex = this.pool[0];
      while (addrHex && this.seen.has(addrHex)) { this.#commitSync({ t: 'take', a: addrHex, k: 'skipped', c: now() }); addrHex = this.pool[0]; }
      if (!addrHex) {
        const index = this.nextIndex;
        this.#commitSync({ t: 'key', i: index, a: toHex(deriveAddress(this.master, index)), c: now() });
        addrHex = this.pool[0];
      }
      this.#commitSync({ t: 'take', a: addrHex, k: kind === 'consolidate' ? 'consolidation' : 'change', c: now() });
      changeAddr = addrHex;
      outputs.push({ value: Number(change), type: ADDR_TYPE_WOTS, addr: fromHex(addrHex) });
    }
    // Change position is randomised so observers cannot tell it apart by index.
    if (changeAddr && outputs.length > 1) {
      const j = randomBytes(1)[0] % outputs.length;
      [outputs[j], outputs[outputs.length - 1]] = [outputs[outputs.length - 1], outputs[j]];
    }
    const tx = { coinbase: null, inputs: picked.map((c) => ({ prevTxid: fromHex(c.txid), prevIndex: c.vout, sig: new Uint8Array(SIG_BYTES) })), outputs };
    let returnKey = null;
    if (this.#raizActive) {
      // Version 2: every signature also covers a return address of ours. If this payment can never confirm, that is the
      // only place its coins can go (docs/ENDERECO-RAIZ.md, 7-A).
      const code = await codigoDaDevolucao(tx), addr = deriveAddress(await mestraDoTroco(this.master, code, 'devolucao'), 0);
      Object.assign(tx, { version: 2, grupos: [], devolucao: { type: ADDR_TYPE_WOTS, addr } });
      returnKey = { t: 'codekey', a: toHex(addr), u: 'devolucao', code: toHex(code), c: now() };
    }
    const unsigned = encodeTx(tx);
    if (unsigned.length > MAX_TX_BYTES) throw werr(RPC.WALLET_ERROR, `Transaction too large (${unsigned.length} bytes)`);
    const txid = toHex(await txidOf(tx));
    this.#recheckKeys(picked);
    // 1) durable intent — after this line the input keys belong to this txid forever
    this.#commitSync(...(returnKey ? [returnKey] : []), { t: 'spend', txid, req: requestId ?? undefined, requestDigest, kind, fee: Number(fee), c: now(), tx: toHex(unsigned), inputs: picked.map((c) => [c.key, c.addrHex, this.keys.get(c.addrHex).index]) });
    // Fault injection for the crash tests (regtest only): die right after the durable intent.
    if (this.net.name === 'regtest' && process.env.BLOKUND_FAULT === 'after-spend') process.kill(process.pid, 'SIGKILL');
    // 2) sign (deterministic) and 3) persist the signed bytes
    const signed = await this.#signIntent(txid);
    if (this.net.name === 'regtest' && process.env.BLOKUND_FAULT === 'after-sign') process.kill(process.pid, 'SIGKILL');
    // 4) hand to the network
    const result = await broadcast(signed);
    return { txid, fee: Number(fee), change: changeAddr, broadcast: result };
  }

  async #signIntent(txid) {
    const intent = this.intents.get(txid);
    if (intent.signedHex) return fromHex(intent.signedHex);
    this.#needKeys();
    const master = this.master;
    const { tx } = this.#decode(fromHex(intent.unsignedHex));
    const id = await txidOf(tx);
    if (toHex(id) !== txid) throw new Error(`journal: intent ${txid} does not hash to its id`);
    for (let i = 0; i < tx.inputs.length; i++) {
      const [, addrHex] = intent.inputs[i];
      if (this.used.get(addrHex) !== txid) throw new Error(`refusing to sign: key ${addrHex} is bound to ${this.used.get(addrHex)}`);
      const digest = await sighash(id, i), [key, index] = await this.#signingKey(addrHex, master);
      if (this.master !== master) throw new Error('Wallet signing session changed');
      const sig = wotsSign(key, index, digest);
      tx.inputs[i].sig = sig; tx.inputs[i].sigs = [sig];
    }
    const bytes = encodeTx(tx);
    this.#commitSync({ t: 'signed', txid, hex: toHex(bytes), c: now() });
    return bytes;
  }

  /** Signs intents left unsigned by a crash (same txid, same signatures). Returns their bytes. */
  async resumeIntents() {
    if (!this.master) return [];
    const out = [];
    for (const [txid, i] of this.intents) if (!i.signedHex) out.push(await this.exclusive(() => this.#signIntent(txid)));
    return out;
  }

  /** Own transactions not yet in a block (for rebroadcast). */
  pendingOwn() {
    const out = [];
    for (const [txid, i] of this.intents) {
      if (!i.signedHex) continue;
      if (this.chain.txLoc.has(txid) || this.isDead(txid)) continue;
      out.push({ txid, bytes: fromHex(i.signedHex), created: i.created });
    }
    return out;
  }

  /** Unsigned transaction for an offline signer (watch-only wallets). */
  async createUnsigned({ outputs, requestId = null }) {
    return this.exclusive(async () => {
      const requestDigest = requestId == null ? undefined : this.#requestDigest('offline', outputs, []);
      const existing = this.#priorRequest(requestId, requestDigest, 'offline');
      if (existing) return this.#unsignedPackage(existing.txid);
      if (outputs.some((o) => isFixed(o.type))) throw werr(RPC.INVALID_ADDRESS_OR_KEY, 'The offline signer cannot pay fixed addresses yet');
      this.checkDestinations(outputs);
      const coins = this.coins().filter((c) => c.status === 'watch-only' && c.confirmations > 0 && !c.reused
        && (this.intents.has(c.txid) || c.confirmations >= this.policy.spendMinConf)
        && this.imported.get(c.addrHex)?.index != null && !this.used.has(c.addrHex));
      const plan = this.#select(coins, outputs, [], 'send');
      // Same checks as the hot path (#commitAndSign): live inputs, keys not bound, size limit.
      this.#liveCheck(plan.picked);
      for (const c of plan.picked) if (this.used.has(c.addrHex)) throw werr(RPC.WALLET_ERROR, 'internal: key already used');
      const outs = plan.outs.map((o) => ({ value: Number(o.value), type: o.type ?? ADDR_TYPE_WOTS, addr: fromHex(o.addrHex) }));
      const sizeCheck = encodeTx({ coinbase: null, inputs: plan.picked.map((c) => ({ prevTxid: fromHex(c.txid), prevIndex: c.vout, sig: new Uint8Array(SIG_BYTES) })), outputs: plan.change > 0n ? [...outs, { value: Number(plan.change), type: ADDR_TYPE_WOTS, addr: new Uint8Array(32) }] : outs });
      if (sizeCheck.length > MAX_TX_BYTES) throw werr(RPC.WALLET_ERROR, `Transaction too large (${sizeCheck.length} bytes)`);
      if (plan.change > 0n) plan.outs.push({ addrHex: this.#reserveImported('change'), type: ADDR_TYPE_WOTS, value: plan.change });
      const tx = { coinbase: null, inputs: plan.picked.map((c) => ({ prevTxid: fromHex(c.txid), prevIndex: c.vout, sig: new Uint8Array(SIG_BYTES) })), outputs: plan.outs.map((o) => ({ value: Number(o.value), type: o.type ?? ADDR_TYPE_WOTS, addr: fromHex(o.addrHex) })) };
      const unsigned = encodeTx(tx);
      const txid = toHex(await txidOf(tx));
      this.#recheckKeys(plan.picked);
      this.#commitSync({ t: 'spend', txid, req: requestId ?? undefined, requestDigest, kind: 'offline', fee: Number(plan.fee), c: now(), tx: toHex(unsigned), inputs: plan.picked.map((c) => [c.key, c.addrHex, this.imported.get(c.addrHex).index]) });
      return this.#unsignedPackage(txid);
    });
  }

  #changeIndexes(unsignedHex) {
    return this.#decode(fromHex(unsignedHex)).tx.outputs.map((o) => this.imported.get(toHex(o.addr))).filter((v) => v?.reserved === 'change' && v.index != null).map((v) => v.index);
  }

  #unsignedPackage(txid) {
    const i = this.intents.get(txid);
    // prevtxs: the full transactions that created the inputs. The offline signer hashes each one, checks it is the
    // outpoint's txid and reads the value and address from it, so the fee it shows is computed, not trusted.
    const prevtxs = {};
    for (const [key] of i.inputs) {
      const t = locateTx(this.chain, key.slice(0, 64))?.t;
      if (t?.bytes) prevtxs[key.slice(0, 64)] = toHex(t.bytes);
    }
    return {
      format: 'blokun-unsigned-v1', network: this.net.id, txid, fee: i.fee,
      unsigned: i.unsignedHex,
      inputs: i.inputs.map(([key, addrHex, index]) => {
        const out = this.chain.allOutputs.get(key.slice(0, 64))?.[Number(key.slice(65))];
        return { outpoint: key, address: encodeAddress(this.net, fromHex(addrHex)), index, value: out?.value ?? null };
      }),
      prevtxs,
      // Key index of the change output. The signer derives that key and compares: a wrong or missing index just means
      // the output is shown as a payment.
      change: this.#changeIndexes(i.unsignedHex),
    };
  }

  /** Key indexes bound to a transaction, for blokun-signer reconcile after the signer is restored from its phrase. */
  signerReservations() {
    const entries = [];
    for (const [a, txid] of this.used) {
      const index = this.imported.get(a)?.index;
      if (index != null) entries.push({ index, txid });
    }
    entries.sort((x, y) => x.index - y.index);
    return { format: 'blokun-signer-reservations-v1', network: this.net.id, height: this.chain.height, entries };
  }

  /** Atomic, consistent copy of the journal (taken under the wallet lock, written to a temp file and renamed). */
  backupTo(destination) {
    return this.exclusive(() => {
      const tmp = `${destination}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
      const fd = openSync(tmp, 'wx', 0o600);
      try { writeSync(fd, readFileSync(this.journal.file)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(tmp, destination);
    });
  }

  /** Records the signed bytes returned by blokun-signer for an offline intent. */
  async acceptSigned(txid, bytes) {
    return this.exclusive(async () => {
      const intent = this.intents.get(txid);
      if (!intent) throw werr(RPC.INVALID_PARAMETER, 'Unknown offline transaction');
      const { tx, off } = this.#decode(bytes);
      if (off !== bytes.length || toHex(await txidOf(tx)) !== txid) throw werr(RPC.DESERIALIZATION_ERROR, 'Signed transaction does not match the unsigned one');
      if (!intent.signedHex) this.#commitSync({ t: 'signed', txid, hex: toHex(bytes), c: now() });
    });
  }

  info() {
    return { keys: this.keys.size, imported: this.imported.size, pool: this.pool.length, nextIndex: this.nextIndex, usedKeys: this.used.size, intents: this.intents.size };
  }

  close() {
    this.#closed = true;
    clearTimeout(this.unlockTimer);
    this.master?.fill(0); this.seedBytes?.fill(0);
    this.master = null; this.seedBytes = null;
    this.offChain?.();
    this.journal.close();
  }
}

export { phraseToSeed, confirmations };
