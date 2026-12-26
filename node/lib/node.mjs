// blokund · the node: consensus chain + relay sync + wallet + history.

import { VerifiedBlocks } from './verified.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Chain } from '../../src/core/chain.js';
import { encodeBlock, encodeHeader, hashMeetsTarget, compactToTarget } from '../../src/core/block.js';
import { decodeTx, txidOf } from '../../src/core/tx.js';
import { toHex, fromHex } from '../../src/core/bytes.js';
import { SINAL_RAIZ } from '../../src/core/raiz.js';
import { NostrSync, TX_BUDGET } from '../../src/transport/nostr.js';
import { verifyBootstrap } from '../../miner/chain-bootstrap.mjs';
import { BlockFile, KV } from './storage.mjs';
import { GENESIS } from './networks.mjs';
import { trackOutputAddresses, prevOutput } from './chainview.mjs';
import { ExchangeWallet } from './wallet.mjs';
import { History } from './history.mjs';
import { RpcError, RPC } from './errors.mjs';

export class BlokunNode {
  /**
   * @param {object} cfg  see config.mjs
   * @param {(level: string, msg: string) => void} log
   */
  constructor(cfg, log) {
    this.cfg = cfg;
    this.net = cfg.net;
    this.log = log;
    this.startedAt = Date.now();
    this.mockTime = 0;
    this.timers = [];
    this.stopping = false;
  }

  clock = () => (this.mockTime || Math.floor(Date.now() / 1000));

  async start() {
    const { cfg, net } = this;
    this.blocks = new BlockFile(join(cfg.datadir, 'blocks', 'blocks.dat'), net.maxBlockBytes);
    this.chain = new Chain(this.blocks.chainStore(), { net, clock: this.clock });
    this.seen = trackOutputAddresses(this.chain);
    if (!cfg.disablewallet) {
      const { DerivePool } = await import('./derive-pool.mjs');
      this.derivePool = cfg.watchonly ? null : new DerivePool(Math.max(1, cfg.verifyThreads));
      if (net.raiz && !cfg.watchonly) { const { RootWorkers } = await import('./root-workers.mjs'); this.rootWorkers = new RootWorkers(cfg.verifyThreads); }
      this.wallet = new ExchangeWallet({ net, file: join(cfg.datadir, 'wallet', 'wallet.log'), chain: this.chain, seenAddresses: this.seen, policy: cfg.walletPolicy, log: this.log, derivePool: this.derivePool, rootWorkers: this.rootWorkers, findOrphans: (p) => this.sync?.buscarOrfas(p) ?? null });
      await this.wallet.journal.acquireWriter();
    }
    // Blocks this node validated before (signatures included) are not re-verified at load (see verified.mjs).
    this.verified = new VerifiedBlocks(join(cfg.datadir, 'blocks', 'verified.json'), net.id, { ignore: cfg.reverify, log: this.log });
    this.chain.assumeValid = (hex, bytes) => this.verified.check(hex, bytes);
    // Reorganisations undo/redo only the blocks of the fork (last 1000 blocks keep undo data), not from genesis.
    this.chain.incrementalReorg = true;
    const t0 = Date.now();
    let lastLog = 0;
    await this.chain.init({
      onProgress: (done, total, phase) => {
        if (phase === 'blocks' && total && Date.now() - lastLog > 5000) { lastLog = Date.now(); this.log('info', `Loading block archive ${done}/${total}`); }
      },
    });
    const pinned = GENESIS[net.name];
    if (pinned && this.chain.genesisHex !== pinned) throw new Error(`Genesis mismatch: computed ${this.chain.genesisHex}, expected ${pinned}. Consensus code differs from the network.`);
    this.log('info', `${net.label} · genesis ${this.chain.genesisHex.slice(0, 16)}… · height ${this.chain.height}`);
    this.chain.assumeValid = null; // only for blocks loaded from disk; everything received from now on is verified
    { const v = this.verified.stats; if (v.trusted || v.mismatch) this.log('info', `Loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s · ${v.trusted} blocks validated earlier by this node (signatures not re-checked), ${v.unknown + v.mismatch} verified in full${v.mismatch ? ` (${v.mismatch} changed on disk since they were validated)` : ''}`); }
    try { this.verified.save(this.chain); } catch (e) { this.log('warn', `verified.json: ${e.message}`); }

    if (cfg.bootstrap && existsSync(cfg.bootstrap)) {
      try {
        const h = await verifyBootstrap(this.chain, readFileSync(cfg.bootstrap), (height, total) => this.log('info', `Verifying bootstrap ${height}/${total}`));
        this.log('info', `Bootstrap verified up to #${h}`);
      } catch (e) { this.log('warn', `Bootstrap ignored: ${e.message}`); }
    }

    this.history = new History(this);
    if (this.wallet) {
      let restoreSeed = null;
      if (cfg.restorePhraseFile) {
        const { phraseToSeed } = await import('../../src/core/seed.js');
        restoreSeed = await phraseToSeed(readFileSync(cfg.restorePhraseFile, 'utf8'));
      }
      let passphrase = null;
      if (cfg.walletPassphraseFile) {
        passphrase = readFileSync(cfg.walletPassphraseFile, 'utf8').replace(/\r?\n$/, '');
        if (this.wallet.journal.read().length) { passphrase = null; this.log('info', '-walletpassphrasefile ignored: the wallet already exists (it is only used to create a new one)'); }
      }
      await this.wallet.open({ create: true, restoreSeed, watchOnly: cfg.watchonly, passphrase, requireEncryption: cfg.requireEncryptedWallet });
      if (this.wallet.exists) await this.wallet.exclusive(() => this.wallet.notePicks());
      const wi = this.wallet.info();
      this.log('info', `Wallet: ${this.wallet.watchOnly ? 'watch-only' : this.wallet.encrypted ? 'encrypted (locked)' : 'hot (unencrypted)'} · ${wi.keys} keys · ${wi.intents} own transactions`);
    }

    this.chain.onChange((ev) => this.#onChain(ev));
    this.#every(60_000, () => this.verified.save(this.chain));
    const kv = new KV(join(cfg.datadir, 'relays.json'));
    if (cfg.relays.length) {
      // A server verifies third-party payments on worker threads: a larger budget than the phone app.
      // (The app's "retainFor" priority is not used: it stores at most 256 pending payments.)
      TX_BUDGET.perSecond = 200;
      TX_BUDGET.burst = 1000;
      this.sync = new NostrSync(this.chain, {
        relays: cfg.relays,
        WebSocketImpl: WebSocket,
        store: kv,
        gapMs: cfg.publishGapMs,
      });
      this.sync.trackRelayBlocks = true; // per-relay view for networkHealth()
      this.sync.claimWindow = cfg.relayClaimWindow ?? 3600;
      this.sync.start();
      this.log('info', `Relays: ${cfg.relays.join(', ')} · quorum ${cfg.minRelays}`);
    }

    // Own transactions: finish signatures interrupted by a crash, then keep them in the mempool.
    if (this.wallet) {
      for (const bytes of await this.wallet.resumeIntents()) await this.chain.addTx(bytes).catch(() => null);
      // Signed before a crash but possibly never published: back into the mempool now (the relays
      // publish it as soon as they connect), and once more when the first sync completes.
      await this.rebroadcast().catch((e) => this.log('warn', e.message));
      const afterSync = setInterval(() => {
        if (!this.synced) return;
        clearInterval(afterSync);
        this.rebroadcast().catch((e) => this.log('warn', e.message));
      }, 1_000);
      afterSync.unref();
      this.timers.push(afterSync);
      this.#every(60_000, () => this.rebroadcast());
      // Restored from the phrase: once synced and after -restorewait seconds of watching the relays' mempool,
      // re-scan keys and used keys, then allow signing and addresses again (wallet.#needReconciled).
      if (this.wallet.restorePending) {
        this.log('warn', `Wallet restored from its phrase: payments and new addresses wait until the node is synced and has watched the network for ${cfg.restoreWait} s`);
        this.restore = { since: null, reason: 'waiting for sync' };
        this.#every(2_000, async () => {
          if (!this.wallet.restorePending) return;
          if (!this.synced) { this.restore = { since: null, reason: 'waiting for sync' }; return; }
          const t = Math.floor(Date.now() / 1000);
          this.restore.since ??= t;
          if (t - this.restore.since < cfg.restoreWait) { this.restore.reason = `synced; watching the mempool (${cfg.restoreWait - (t - this.restore.since)} s left)`; return; }
          const r = await this.wallet.reconcileRestore();
          if (r.done) { this.restore.reason = null; this.log('info', `Restore reconciled at height ${this.chain.height}: signing and addresses enabled`); }
          else if (this.restore.reason !== r.reason) { this.restore.reason = r.reason; this.log('warn', `Restore: ${r.reason}`); }
        });
      }
      // Fixed deposit addresses: finish the search of a restored wallet, then keep some ready once they are in use.
      if (net.raiz) {
        let busy = false;
        this.#every(5_000, async () => {
          const w = this.wallet;
          if (busy || !this.synced || w.restorePending || w.locked || w.watchOnly) return;
          busy = true;
          try {
            if (w.rootSearch) await w.searchRoots({ onProgress: ({ checked }) => { this.rootsChecked = checked; } });
            else if (w.roots.size) await w.fillRoots();
          } finally { busy = false; }
        });
      }
      // Keys spent by another holder of the same seed (e.g. the phrase also open in the app):
      // full scan once caught up, then the recent window every 30 s.
      let fullScan = false;
      this.#every(30_000, () => {
        if (!this.synced) return;
        const from = fullScan ? this.chain.height - 500 : 0;
        fullScan = true;
        return this.wallet.syncUsed(from);
      });
    }
  }

  #every(ms, fn) {
    const t = setInterval(() => { Promise.resolve().then(fn).catch((e) => this.log('warn', e.message)); }, ms);
    t.unref();
    this.timers.push(t);
  }

  #onChain(ev) {
    if (ev.type === 'tx' && ev.txidHex) this.history?.noteSeen(ev.txidHex);
    if (ev.type === 'block' && ev.tipChanged) this.#noteTip();
    if (ev.type === 'block' && ev.tipChanged && this.wallet?.exists) {
      // Inside the wallet lock: a payment being signed must not see the picks change half-way.
      this.wallet.exclusive(() => this.wallet.notePicks()).catch((e) => this.log('warn', `wallet picks: ${e.message}`));
    }
    if (ev.type === 'block' && ev.tipChanged && this.chain.tip.height % 100 === 0) this.log('info', `Height ${this.chain.height}`);
  }

  // ---------------------------------------------------------------- network health

  /** Remembers reorganisations: when the new tip does not extend the previous one, how deep it went. */
  #noteTip() {
    const chain = this.chain;
    const prev = this.lastTip;
    this.lastTip = { hex: chain.tipHex, height: chain.height };
    if (!prev || prev.hex === chain.tipHex) return;
    if (chain.best[prev.height] === prev.hex) return; // the old tip is still on the best chain: no reorg
    let e = chain.entries.get(prev.hex);
    while (e && chain.best[e.height] !== e.hex) e = chain.entries.get(e.prevHex);
    const depth = prev.height - (e ? e.height : 0);
    this.lastReorg = { depth, at: this.clock(), from: prev.hex, to: chain.tipHex, fork_height: e ? e.height : 0 };
    this.log(depth >= this.cfg.reorgAlertDepth ? 'warn' : 'info', `Reorganisation of ${depth} block(s) at height ${e ? e.height : 0}`);
  }

  /**
   * What an exchange needs before crediting or paying: is this node's view of the chain corroborated?
   * credit_safe is false whenever any reason is present. Reasons:
   *   not_synced                   still downloading, or fewer connected relays than -minrelays
   *   relays_below_quorum          fewer connected relays than -minrelays
   *   tip_not_confirmed_by_quorum  fewer than -minrelays relays delivered our tip block (published by someone else)
   *   behind_relays                a connected relay delivered a higher block than our tip, proven by its proof of work
   *                                (the event's height tag alone never counts; see NostrSync._noteRelayClaim)
   *   stale_tip                    the tip is older than -maxtipage seconds
   *   clock                        the tip is more than 10 minutes ahead of this machine's clock
   *   recent_reorg                 a reorganisation of -reorgalertdepth blocks or more in the last -reorgalertwindow seconds
   */
  networkHealth() {
    const chain = this.chain, cfg = this.cfg;
    const now = this.clock();
    const tip = chain.tip;
    const tipTime = tip?.header?.time ?? 0;
    const reasons = [];
    const relays = [];
    let connected = 0, agreeing = 0, maxSeen = 0;
    if (this.sync) {
      const entry = chain.entries.get(chain.tipHex);
      if (this.tipDigest?.hex !== chain.tipHex) this.tipDigest = { hex: chain.tipHex, digest: entry?.bytes ? createHash('sha256').update(entry.bytes).digest('hex') : null };
      for (const c of this.sync.conns.values()) {
        const up = c.state === 'conectado';
        const seen = c.seen?.get(chain.tipHex);
        const hasTip = up && !!seen && seen.digest === this.tipDigest.digest;
        if (up) connected++;
        if (hasTip) agreeing++;
        const claim = c.claim && !this.sync._claimExpired(c.claim) ? c.claim : null;
        if (up && claim) maxSeen = Math.max(maxSeen, claim.height);
        relays.push({ url: c.url, connected: up, has_tip: hasTip, max_height: claim ? claim.height : null, last_message_age_s: c.lastMsg ? Math.round((Date.now() - c.lastMsg) / 1000) : null });
      }
      const quorum = Math.max(1, cfg.minRelays);
      if (!this.synced) reasons.push('not_synced');
      if (connected < quorum) reasons.push('relays_below_quorum');
      if (agreeing < quorum) reasons.push('tip_not_confirmed_by_quorum');
      if (maxSeen > chain.height) reasons.push('behind_relays');
    }
    if (now - tipTime > cfg.maxTipAge) reasons.push('stale_tip');
    if (tipTime > now + 600) reasons.push('clock');
    const r = this.lastReorg;
    if (r && r.depth >= cfg.reorgAlertDepth && now - r.at < cfg.reorgAlertWindow) reasons.push('recent_reorg');
    return {
      status: reasons.length ? 'warning' : 'ok',
      credit_safe: reasons.length === 0,
      reasons,
      height: chain.height, bestblockhash: chain.tipHex, tip_time: tipTime, tip_age_seconds: now - tipTime,
      min_relays: cfg.minRelays, relays_connected: connected, relays_with_tip: agreeing,
      relays,
      last_reorg: r ?? null,
      thresholds: { max_tip_age: cfg.maxTipAge, reorg_alert_depth: cfg.reorgAlertDepth, reorg_alert_window: cfg.reorgAlertWindow },
    };
  }

  /** True when the node has caught up with the best height reported by its relays. */
  get synced() {
    if (!this.sync) return true;
    return this.sync.connected >= Math.max(1, this.cfg.minRelays ?? 1) && !!this.sync.synced && this.chain.height >= this.sync.provenHeight() && this.chain.trabalhoSuficiente;
  }

  get headers() { return this.sync ? this.sync.provenHeight() : this.chain.height; }

  relayInfo() {
    if (!this.sync) return [];
    return [...this.sync.conns.values()].map((c) => ({ addr: c.url, state: c.state, lastmessage: c.lastMsg ? Math.floor(c.lastMsg / 1000) : 0 }));
  }

  decodeTxBytes(bytes) {
    let decoded;
    try { decoded = decodeTx(bytes, 0, { raiz: !!this.net.raiz }); } catch (e) { throw new RpcError(RPC.DESERIALIZATION_ERROR, `TX decode failed: ${e.message}`); }
    if (decoded.off !== bytes.length) throw new RpcError(RPC.DESERIALIZATION_ERROR, 'TX decode failed: trailing bytes');
    return decoded;
  }

  /** Accepts a signed transaction into the mempool; relays publish it. Maps results to bitcoind errors. */
  async broadcast(bytes) {
    const { tx } = this.decodeTxBytes(bytes);
    if (tx.coinbase) throw new RpcError(RPC.VERIFY_REJECTED, 'coinbase');
    const r = await this.chain.addTx(bytes);
    switch (r.status) {
      case 'aceita': this.history.noteSeen(r.txidHex); return { txid: r.txidHex, status: 'mempool' };
      case 'duplicada': return { txid: r.txidHex, status: 'mempool' };
      case 'confirmada': throw new RpcError(RPC.VERIFY_ALREADY_IN_CHAIN, 'Transaction already in block chain');
      case 'conflito': throw new RpcError(RPC.VERIFY_REJECTED, `txn-mempool-conflict (${r.reason})`);
      case 'pendente': throw new RpcError(RPC.VERIFY_ERROR, 'Missing inputs');
      default: throw new RpcError(RPC.VERIFY_REJECTED, r.reason || 'rejected');
    }
  }

  /** Puts own unconfirmed transactions back into the mempool after reorgs, restarts or evictions. */
  async rebroadcast() {
    if (!this.wallet) return;
    for (const p of this.wallet.pendingOwn()) {
      if (this.chain.mempool.has(p.txid)) continue;
      const r = await this.chain.addTx(p.bytes).catch((e) => ({ status: 'erro', reason: e.message }));
      if (r.status !== 'aceita' && r.status !== 'duplicada' && r.status !== 'confirmada') {
        const key = `${p.txid}:${r.status}`;
        if (this.lastRebroadcastWarn !== key) { this.lastRebroadcastWarn = key; this.log('warn', `Own transaction ${p.txid} not accepted: ${r.status} ${r.reason ?? ''}`); }
      }
    }
  }

  // ---------------------------------------------------------------- regtest

  /** Mines `n` blocks paying `addr` (regtest only). Block times are spaced by the target interval. */
  async generate(n, addr, type = 1) {
    if (this.net.name !== 'regtest') throw new RpcError(RPC.METHOD_NOT_FOUND, 'Method not found (regtest only)');
    const hashes = [];
    for (let k = 0; k < n; k++) {
      const tpl = await this.chain.template(addr, this.net.raiz ? `blokund regtest ${SINAL_RAIZ}` : 'blokund regtest');
      const tip = this.chain.tip;
      const header = { ...tpl.header, time: Math.max(tip.header.time + this.net.blockTime, this.chain.medianTimePast(tip) + 1) };
      const target = compactToTarget(header.bits);
      const hb = encodeHeader(header);
      for (let nonce = 0; ; nonce++) {
        hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
        const h = new Uint8Array(await crypto.subtle.digest('SHA-256', hb));
        if (hashMeetsTarget(h, target)) break;
      }
      const cb = tpl.txs[0];
      void type; void cb;
      const block = encodeBlock({ ...header, nonce: hb.slice(73, 81) }, tpl.txs);
      const r = await this.chain.addBlock(block);
      if (r.status !== 'aceito') throw new RpcError(RPC.MISC_ERROR, `generated block rejected: ${r.reason}`);
      hashes.push(r.hex);
    }
    return hashes;
  }

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    this.sync?.destroy();
    try { if (this.chain && this.verified) this.verified.save(this.chain); } catch (e) { this.log('warn', `verified.json: ${e.message}`); }
    this.wallet?.close();
    await this.derivePool?.close().catch(() => {});
    await this.rootWorkers?.close().catch(() => {});
    this.blocks?.close();
  }
}

export { toHex, fromHex, txidOf, prevOutput };
