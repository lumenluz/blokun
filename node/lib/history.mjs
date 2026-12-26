// blokund · wallet transaction history in Bitcoin Core's listtransactions / listsinceblock shape.

import { toHex } from '../../src/core/bytes.js';
import { outKey } from '../../src/core/tx.js';
import { encodeAddress } from './addr.mjs';
import { amountJSON } from './amount.mjs';
import { prevOutput, forkPoint } from './chainview.mjs';
import { RpcError, RPC } from './errors.mjs';

export class History {
  constructor(node) {
    this.node = node;
    this.cache = new Map(); // block hex → row templates (immutable for a fixed set of wallet addresses)
    this.cacheVersion = -1;
    this.firstSeen = new Map(); // txid → unix time first seen by this node
  }

  get chain() { return this.node.chain; }
  get wallet() { return this.node.wallet; }

  noteSeen(txid, when = Math.floor(Date.now() / 1000)) {
    if (!this.firstSeen.has(txid)) this.firstSeen.set(txid, when);
    if (this.firstSeen.size > 200_000) this.firstSeen.delete(this.firstSeen.keys().next().value);
  }

  #checkCache() {
    if (this.cacheVersion !== this.wallet.version) { this.cache.clear(); this.cacheVersion = this.wallet.version; }
  }

  /** Row templates for one decorated transaction (no confirmation-dependent fields). */
  templates(t) {
    const w = this.wallet, net = this.node.net;
    const rows = [];
    const ins = t.tx.coinbase ? [] : t.tx.inputs.map((inp) => prevOutput(this.chain, inp));
    let debit = 0n, minedIns = 0;
    for (const o of ins) if (o && w.isMine(toHex(o.addr))) { debit += BigInt(o.value); minedIns++; }
    const outs = t.tx.outputs.map((o, vout) => ({ vout, addrHex: toHex(o.addr), type: o.type, value: BigInt(o.value) }));
    const sumOut = outs.reduce((s, o) => s + o.value, 0n);
    const fromMe = debit > 0n;
    const fee = fromMe && minedIns === ins.length ? debit - sumOut : null;
    for (const o of outs) {
      const mine = w.isMine(o.addrHex);
      const watch = mine && !w.ownsKey(o.addrHex);
      const base = { addrHex: o.addrHex, address: encodeAddress(net, Uint8Array.from(Buffer.from(o.addrHex, 'hex')), o.type ?? 1), vout: o.vout, label: w.label(o.addrHex) };
      if (fromMe && !mine) rows.push({ ...base, category: 'send', amount: -o.value, fee: fee === null ? null : -fee });
      if (mine) {
        const kind = w.keys.get(o.addrHex)?.kind;
        if (fromMe && t.tx.version >= 3) continue; // an unlocked or returned coin was credited when it first arrived
        if (fromMe && (kind === 'change' || kind === 'consolidation' || kind === 'return')) continue; // own change and returned coins are not receipts
        rows.push({ ...base, category: t.tx.coinbase ? 'generate' : 'receive', amount: o.value, watch });
      }
    }
    return { rows, fee, fromMe, coinbase: !!t.tx.coinbase };
  }

  blockTemplates(entry) {
    this.#checkCache();
    let r = this.cache.get(entry.hex);
    if (!r) {
      r = [];
      entry.txs.forEach((t, index) => {
        const tpl = this.templates(t);
        if (tpl.rows.length || tpl.fromMe) r.push({ t, index, tpl });
      });
      this.cache.set(entry.hex, r);
      if (this.cache.size > 50_000) this.cache.delete(this.cache.keys().next().value);
    }
    return r;
  }

  /** Final rows with confirmations and block data. `stranded` = Set of outpoints currently stranded. */
  finalize(t, tpl, ctx, stranded) {
    const chain = this.chain;
    const conf = ctx.height != null ? chain.height - ctx.height + 1 : ctx.inMempool ? 0 : -1;
    const time = this.firstSeen.get(t.txidHex) ?? ctx.blocktime ?? Math.floor(Date.now() / 1000);
    return tpl.rows.map((r) => {
      let category = r.category;
      if (tpl.coinbase) {
        if (conf < 1) category = 'orphan';
        else if (chain.height + 1 - ctx.height < chain.net.coinbaseMaturity) category = 'immature';
      }
      const row = {
        address: r.address, category, amount: amountJSON(r.amount), label: r.label, vout: r.vout,
      };
      if (r.fee !== undefined && r.fee !== null) row.fee = amountJSON(r.fee);
      if (r.watch) row.involvesWatchonly = true;
      row.confirmations = conf;
      if (tpl.coinbase) row.generated = true;
      if (ctx.height != null) { row.blockhash = ctx.blockhash; row.blockheight = ctx.height; row.blockindex = ctx.index; row.blocktime = ctx.blocktime; }
      row.txid = t.txidHex;
      row.time = time;
      row.timereceived = time;
      row['bip125-replaceable'] = 'no';
      if (r.category === 'receive' && stranded?.has(outKey(t.txidHex, r.vout))) row.blokun_stranded = true;
      return row;
    });
  }

  strandedSet() {
    const s = new Set();
    // Unspendable for this wallet: a later output at an address that already received ('stranded'),
    // or any output at an address whose one-time key already signed ('key-used').
    for (const c of this.wallet.coins()) if (c.chave === undefined && (c.status === 'stranded' || c.status === 'key-used' || c.status === 'recoverable')) s.add(c.key);
    return s;
  }

  mempoolItems() {
    const items = [];
    for (const m of this.chain.mempool.values()) {
      const tpl = this.templates(m);
      if (tpl.rows.length || tpl.fromMe) items.push({ t: m, tpl, ctx: { inMempool: true } });
    }
    return items;
  }

  ctxFor(entry, index) {
    return { height: entry.height, blockhash: entry.hex, index, blocktime: entry.header.time };
  }

  /** bitcoind listtransactions: most recent `count` rows after skipping `skip`, oldest first. */
  listTransactions(label, count, skip) {
    const need = count + skip;
    const out = [];
    const stranded = this.strandedSet();
    const take = (rows) => {
      for (const r of rows) if (label === '*' || r.label === label) out.push(r);
    };
    const mem = this.mempoolItems().sort((a, b) => (this.firstSeen.get(b.t.txidHex) ?? 0) - (this.firstSeen.get(a.t.txidHex) ?? 0));
    for (const it of mem) { take(this.finalize(it.t, it.tpl, it.ctx, stranded).reverse()); if (out.length >= need) break; }
    for (let h = this.chain.height; h >= 0 && out.length < need; h--) {
      const e = this.chain.entryAt(h);
      const items = this.blockTemplates(e);
      for (let i = items.length - 1; i >= 0; i--) take(this.finalize(items[i].t, items[i].tpl, this.ctxFor(e, items[i].index), stranded).reverse());
    }
    return out.slice(skip, skip + count).reverse();
  }

  /** bitcoind listsinceblock. */
  listSinceBlock(blockhash, targetConfirmations, includeRemoved) {
    const chain = this.chain;
    let since = -1;
    const removed = [];
    const stranded = this.strandedSet();
    if (blockhash) {
      const entry = chain.entries.get(blockhash);
      if (!entry) throw new RpcError(RPC.INVALID_ADDRESS_OR_KEY, 'Block not found');
      const fork = forkPoint(chain, entry);
      since = fork.height;
      if (includeRemoved) {
        for (let e = entry; e && e.hex !== fork.hex; e = chain.entries.get(e.prevHex)) {
          for (const it of this.blockTemplates(e)) {
            const where = chain.txLoc.has(it.t.txidHex) ? 'chain' : chain.mempool.has(it.t.txidHex) ? 'mempool' : null;
            if (where === 'chain') continue; // re-confirmed in the new branch: listed in transactions
            removed.push(...this.finalize(it.t, it.tpl, { inMempool: where === 'mempool' }, stranded));
          }
        }
      }
    }
    const transactions = [];
    for (let h = since + 1; h <= chain.height; h++) {
      const e = chain.entryAt(h);
      for (const it of this.blockTemplates(e)) transactions.push(...this.finalize(it.t, it.tpl, this.ctxFor(e, it.index), stranded));
    }
    for (const it of this.mempoolItems()) transactions.push(...this.finalize(it.t, it.tpl, it.ctx, stranded));
    const lastHeight = Math.max(0, chain.height + 1 - Math.max(1, targetConfirmations));
    return { transactions, removed, lastblock: chain.best[lastHeight] };
  }

  /** bitcoind gettransaction. */
  getTransaction(txid) {
    const chain = this.chain;
    let t = null, ctx = null;
    const height = chain.txLoc.get(txid);
    if (height !== undefined) {
      const e = chain.entryAt(height);
      const index = e.txs.findIndex((x) => x.txidHex === txid);
      t = e.txs[index]; ctx = this.ctxFor(e, index);
    } else if (chain.mempool.has(txid)) {
      t = chain.mempool.get(txid); ctx = { inMempool: true };
    } else {
      // Not in the best chain nor in the mempool: look for it in blocks of stale branches
      // (a deposit reorganised away), so the exchange can see it was reversed.
      for (const e of chain.entries.values()) {
        if (e.status !== 'valid' || chain.best[e.height] === e.hex) continue;
        const index = e.txs.findIndex((x) => x.txidHex === txid);
        if (index >= 0) { t = e.txs[index]; ctx = { inMempool: false, staleBlock: e.hex }; break; }
      }
    }
    if (!t) {
      const own = this.wallet.intents.get(txid);
      if (own?.signedHex) {
        const bytes = Uint8Array.from(Buffer.from(own.signedHex, 'hex'));
        t = { ...this.node.decodeTxBytes(bytes), bytes };
        ctx = { inMempool: false };
      }
    }
    if (!t) throw new RpcError(RPC.INVALID_ADDRESS_OR_KEY, 'Invalid or non-wallet transaction id');
    const tpl = this.templates(t);
    if (!tpl.rows.length && !tpl.fromMe && !this.wallet.intents.has(txid)) throw new RpcError(RPC.INVALID_ADDRESS_OR_KEY, 'Invalid or non-wallet transaction id');
    const rows = this.finalize(t, tpl, ctx, this.strandedSet());
    let amount = 0n;
    for (const r of tpl.rows) amount += r.amount;
    const res = { amount: amountJSON(amount) };
    if (tpl.fromMe && tpl.fee !== null) res.fee = amountJSON(-tpl.fee);
    const conf = rows[0]?.confirmations ?? (ctx.height != null ? chain.height - ctx.height + 1 : ctx.inMempool ? 0 : -1);
    res.confirmations = conf;
    if (tpl.coinbase) res.generated = true;
    if (ctx.height != null) { res.blockhash = ctx.blockhash; res.blockheight = ctx.height; res.blockindex = ctx.index; res.blocktime = ctx.blocktime; }
    res.txid = txid;
    res.time = this.firstSeen.get(txid) ?? ctx.blocktime ?? Math.floor(Date.now() / 1000);
    res.timereceived = res.time;
    res['bip125-replaceable'] = 'no';
    res.trusted = conf > 0 || (conf === 0 && tpl.fromMe);
    res.details = rows.map(({ address, category, amount: a, label, vout, fee, involvesWatchonly }) => ({ address, category, amount: a, label, vout, ...(fee !== undefined ? { fee } : {}), ...(involvesWatchonly ? { involvesWatchonly } : {}) }));
    res.hex = Buffer.from(t.bytes).toString('hex');
    res.blokun_state = this.wallet.isDead(txid) ? 'dead' : ctx.height != null ? 'confirmed' : ctx.inMempool ? 'mempool' : ctx.staleBlock ? 'reorged-out' : 'not-in-mempool';
    if (ctx.staleBlock) res.blokun_stale_block = ctx.staleBlock;
    if (conf < 0) res.walletconflicts = this.conflictsOf(t);
    return res;
  }

  /** Best-chain or mempool transactions spending the same outputs as `t` (double spends). */
  conflictsOf(t) {
    if (t.tx.coinbase) return [];
    const mine = new Set(t.tx.inputs.map((i) => `${toHex(i.prevTxid)}:${i.prevIndex}`));
    const out = new Set();
    const scan = (x) => { if (x.txidHex !== t.txidHex && !x.tx.coinbase && x.tx.inputs.some((i) => mine.has(`${toHex(i.prevTxid)}:${i.prevIndex}`))) out.add(x.txidHex); };
    for (const m of this.chain.mempool.values()) scan(m);
    for (let h = this.chain.height; h >= 0 && h > this.chain.height - 1000; h--) for (const x of this.chain.entryAt(h).txs) scan(x);
    return [...out];
  }

  /** Total received by an address with at least `minconf` confirmations (best chain + mempool). */
  receivedBy(addrHex, minconf) {
    let total = 0n;
    if (minconf <= 0) for (const m of this.chain.mempool.values()) for (const o of m.tx.outputs) if (toHex(o.addr) === addrHex) total += BigInt(o.value);
    const maxHeight = this.chain.height - Math.max(1, minconf) + 1;
    for (let h = 0; h <= maxHeight; h++) {
      for (const it of this.blockTemplates(this.chain.entryAt(h))) {
        for (const r of it.tpl.rows) if (r.addrHex === addrHex && (r.category === 'receive' || r.category === 'generate')) total += r.amount;
      }
    }
    return total;
  }
}
