// blokund · RPC method table (Bitcoin Core names and result shapes where they apply).

import { copyFileSync, statSync } from 'node:fs';
import { toHex, fromHex } from '../../src/core/bytes.js';
import { txidOf, verifyTxSigs, outKey, ADDR_TYPE_WOTS } from '../../src/core/tx.js';
import { encodeHeader, compactToTarget, workOf } from '../../src/core/block.js';
import { blockReward } from '../../src/core/params.js';
import { RawNumber, amountJSON, parseAmount, amountText } from './amount.mjs';
import { encodeAddress, decodeAddress, isFixed, ADDRESS_TYPES } from './addr.mjs';
import { inicioFilaCoinbase, TIPOS_RAIZ } from '../../src/core/raiz.js';
import { RpcError, RPC, fail } from './errors.mjs';
import { prevOutput, forkPoint, chainWork } from './chainview.mjs';
import { VERSION } from './version.mjs';

const HEX64 = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------- parameter helpers

function int(v, name, { def, min = -Infinity, max = Infinity } = {}) {
  if (v === undefined || v === null) {
    if (def === undefined) fail(RPC.INVALID_PARAMETER, `Missing required parameter: ${name}`);
    return def;
  }
  const n = v instanceof RawNumber ? Number(v.source) : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : v;
  if (!Number.isSafeInteger(n)) fail(RPC.TYPE_ERROR, `Expected integer for ${name}`);
  if (n < min || n > max) fail(RPC.INVALID_PARAMETER, `${name} out of range`);
  return n;
}
function bool(v, name, def) {
  if (v === undefined || v === null) return def;
  if (typeof v === 'boolean') return v;
  if (v instanceof RawNumber) return Number(v.source) !== 0;
  fail(RPC.TYPE_ERROR, `Expected boolean for ${name}`);
}
function str(v, name, def) {
  if (v === undefined || v === null) {
    if (def === undefined) fail(RPC.INVALID_PARAMETER, `Missing required parameter: ${name}`);
    return def;
  }
  if (typeof v !== 'string') fail(RPC.TYPE_ERROR, `Expected string for ${name}`);
  return v;
}
function hash(v, name) {
  const s = str(v, name);
  if (!HEX64.test(s)) fail(RPC.INVALID_PARAMETER, `${name} must be of length 64 (not ${s.length}, for '${s.slice(0, 80)}')`);
  return s;
}
function hexBytes(v, name) {
  const s = str(v, name);
  if (!/^([0-9a-f]{2})+$/i.test(s)) fail(RPC.DESERIALIZATION_ERROR, `${name}: invalid hex`);
  return fromHex(s.toLowerCase());
}

export function buildMethods(node, { stop }) {
  const net = node.net;
  const chain = () => node.chain;
  const wallet = () => {
    if (!node.wallet) fail(RPC.METHOD_NOT_FOUND, 'Method not found (wallet disabled)');
    return node.wallet;
  };
  const address = (v, name = 'address') => {
    const a = decodeAddress(net, str(v, name));
    if (a.error) fail(RPC.INVALID_ADDRESS_OR_KEY, `Invalid Blokun address: ${a.error}`);
    return a;
  };
  const addrText = (addrHex, type = ADDR_TYPE_WOTS) => encodeAddress(net, fromHex(addrHex), type);
  const requireSynced = () => {
    if (!node.synced) fail(RPC.CLIENT_IN_INITIAL_DOWNLOAD, 'Blokun is downloading blocks...');
  };

  // ---------------------------------------------------------------- serialisation

  function txJSON(t, ctx = {}) {
    const bytes = t.bytes;
    const o = { txid: t.txidHex, hash: t.txidHex, version: t.tx.version ?? 1, size: bytes.length, vsize: bytes.length, weight: bytes.length * 4, locktime: 0 };
    if (t.tx.version) o.blokun_kind = { 2: 'payment', 3: 'unlock', 4: 'return', 5: 'second-deposit' }[t.tx.version];
    if (t.tx.devolucao) o.blokun_return = addrText(toHex(t.tx.devolucao.addr), t.tx.devolucao.type);
    if (t.tx.coinbase) {
      o.vin = [{ coinbase: toHex(t.tx.coinbase.extra), height: t.tx.coinbase.height, sequence: 4294967295 }];
    } else {
      o.vin = t.tx.inputs.map((inp) => {
        const prev = prevOutput(chain(), inp);
        return {
          txid: toHex(inp.prevTxid), vout: inp.prevIndex, ...(inp.chave !== undefined ? { blokun_key: inp.chave } : {}), signatures: (inp.sigs ?? [inp.sig]).length, sequence: 4294967295,
          ...(prev ? { prevout: { value: amountJSON(prev.value), address: addrText(toHex(prev.addr), prev.type) } } : {}),
        };
      });
    }
    o.vout = t.tx.outputs.map((out, n) => ({
      value: amountJSON(out.value), n,
      scriptPubKey: { address: addrText(toHex(out.addr), out.type), type: ADDRESS_TYPES[out.type ?? 1], hex: toHex(out.addr) },
    }));
    if (!t.tx.coinbase) {
      let inSum = 0n, known = true;
      for (const inp of t.tx.inputs) { const p = prevOutput(chain(), inp); if (!p) { known = false; break; } inSum += BigInt(p.value); }
      if (known) o.fee = amountJSON(inSum - t.tx.outputs.reduce((s, x) => s + BigInt(x.value), 0n));
    }
    o.hex = toHex(bytes);
    if (ctx.entry) {
      o.blockhash = ctx.entry.hex;
      o.confirmations = chain().best[ctx.entry.height] === ctx.entry.hex ? chain().height - ctx.entry.height + 1 : 0;
      o.time = ctx.entry.header.time; o.blocktime = ctx.entry.header.time;
    }
    return o;
  }

  function headerJSON(e) {
    const c = chain();
    const onBest = c.best[e.height] === e.hex;
    const next = onBest && e.height < c.height ? c.best[e.height + 1] : undefined;
    return {
      hash: e.hex,
      confirmations: onBest ? c.height - e.height + 1 : -1,
      height: e.height,
      version: e.header.version ?? 1,
      versionHex: '00000001',
      merkleroot: toHex(e.header.merkle),
      time: e.header.time,
      mediantime: c.medianTimePast(e),
      nonce: toHex(e.header.nonce),
      bits: e.header.bits.toString(16).padStart(8, '0'),
      difficulty: Number(workOf(e.target)),
      chainwork: chainWork(e),
      nTx: e.txs.length,
      ...(e.prevHex ? { previousblockhash: e.prevHex } : {}),
      ...(next ? { nextblockhash: next } : {}),
    };
  }

  const getEntry = (h) => {
    const e = chain().entries.get(hash(h, 'blockhash'));
    if (!e) fail(RPC.INVALID_ADDRESS_OR_KEY, 'Block not found');
    return e;
  };

  // ---------------------------------------------------------------- outputs param (sendmany / blokun_send)

  function outputsParam(amounts) {
    const list = [];
    if (Array.isArray(amounts)) {
      for (const item of amounts) {
        if (!item || typeof item !== 'object') fail(RPC.TYPE_ERROR, 'outputs: expected {address, amount} objects');
        const a = address(item.address);
        list.push({ addrHex: a.hex, type: a.type, text: a.text, value: parseAmount(item.amount) });
      }
    } else if (amounts && typeof amounts === 'object') {
      for (const [k, v] of Object.entries(amounts)) {
        const a = address(k);
        list.push({ addrHex: a.hex, type: a.type, text: a.text, value: parseAmount(v) });
      }
    } else fail(RPC.TYPE_ERROR, 'Expected object of address → amount');
    return list;
  }

  async function doSend(outputs, { requestId = null, subtractFeeFrom = [] } = {}) {
    requireSynced();
    const w = wallet();
    const r = await w.send({ outputs, requestId, subtractFeeFrom }, (bytes) => node.broadcast(bytes).catch((e) => ({ error: e.message })));
    if (r.broadcast?.error) node.log('warn', `transaction ${r.txid} signed but not accepted yet: ${r.broadcast.error} (will retry)`);
    return r;
  }

  const m = {};
  const def = (name, params, fn, help) => { m[name] = { params, fn, help }; };

  // ---------------------------------------------------------------- control

  def('help', ['command'], (cmd) => {
    if (cmd) { const x = m[str(cmd, 'command')]; if (!x) fail(RPC.MISC_ERROR, `help: unknown command: ${cmd}`); return `${cmd} ${x.params.map((p) => `( ${p} )`).join(' ')}\n${x.help ?? ''}`; }
    return Object.keys(m).sort().map((k) => `${k} ${m[k].params.map((p) => `"${p}"`).join(' ')}`).join('\n');
  }, 'List commands, or get help for a command.');
  def('stop', [], () => { setTimeout(stop, 50); return 'Blokun server stopping'; }, 'Stop the node.');
  def('uptime', [], () => Math.floor((Date.now() - node.startedAt) / 1000));
  def('ping', [], () => null);

  // ---------------------------------------------------------------- blockchain

  def('getblockchaininfo', [], () => {
    const c = chain();
    const size = (() => { try { return statSync(node.blocks.file).size; } catch { return 0; } })();
    return {
      chain: net.name === 'mainnet' ? 'main' : net.name === 'testnet' ? 'test' : 'regtest',
      network_id: net.id,
      blocks: c.height,
      headers: node.headers,
      bestblockhash: c.tipHex,
      difficulty: Number(workOf(c.tip.target)),
      time: c.tip.header.time,
      mediantime: c.medianTimePast(c.tip),
      verificationprogress: node.headers ? Math.min(1, c.height / node.headers) : 1,
      initialblockdownload: !node.synced,
      chainwork: chainWork(c.tip),
      size_on_disk: size,
      pruned: false,
      coinbase_maturity: net.coinbaseMaturity,
      target_block_time: net.blockTime,
      supply: amountJSON(c.mined),
      warnings: (() => { const h = node.networkHealth(); return h.reasons.length ? `blokun: ${h.reasons.join(', ')} (see blokun_networkhealth)` : ''; })(),
    };
  });
  def('blokun_networkhealth', [], () => node.networkHealth(), 'Is this node\'s view of the chain corroborated? credit_safe=false means: pause crediting deposits and sending withdrawals. reasons lists why.');
  def('getblockcount', [], () => chain().height);
  def('getbestblockhash', [], () => chain().tipHex);
  def('getblockhash', ['height'], (h) => {
    const height = int(h, 'height', { min: 0 });
    const hex = chain().best[height];
    if (!hex) fail(RPC.INVALID_PARAMETER, 'Block height out of range');
    return hex;
  });
  def('getblockheader', ['blockhash', 'verbose'], (b, v) => {
    const e = getEntry(b);
    return bool(v, 'verbose', true) ? headerJSON(e) : toHex(encodeHeader(e.header));
  });
  def('getblock', ['blockhash', 'verbosity'], (b, v) => {
    const e = getEntry(b);
    const verbosity = int(v, 'verbosity', { def: 1, min: 0, max: 2 });
    if (verbosity === 0) return toHex(e.bytes);
    const o = headerJSON(e);
    o.size = e.bytes.length; o.strippedsize = e.bytes.length; o.weight = e.bytes.length * 4;
    o.tx = verbosity === 1 ? e.txs.map((t) => t.txidHex) : e.txs.map((t) => { const j = txJSON(t); delete j.hex; return j; });
    return o;
  });
  def('getchaintips', [], () => {
    const c = chain();
    const hasChild = new Set();
    for (const e of c.entries.values()) if (e.prevHex) hasChild.add(e.prevHex);
    const tips = [];
    for (const e of c.entries.values()) {
      if (hasChild.has(e.hex)) continue;
      const fork = forkPoint(c, e);
      const status = e.hex === c.tipHex ? 'active' : e.status === 'invalid' ? 'invalid' : 'valid-fork';
      tips.push({ height: e.height, hash: e.hex, branchlen: e.height - fork.height, status });
    }
    return tips.sort((a, b) => b.height - a.height);
  });
  def('getdifficulty', [], () => Number(workOf(chain().tip.target)));
  def('getmempoolinfo', [], () => {
    const c = chain();
    let bytes = 0, fees = 0n;
    for (const x of c.mempool.values()) { bytes += x.bytes.length; fees += BigInt(x.fee); }
    return { loaded: true, size: c.mempool.size, bytes, usage: bytes, total_fee: amountJSON(fees), maxmempool: 8 * 1024 * 1024, maxtransactions: 2000, mempoolminfee: amountJSON(0), minrelaytxfee: amountJSON(0) };
  });
  const mempoolEntry = (x) => ({ vsize: x.bytes.length, weight: x.bytes.length * 4, time: Math.floor(x.t / 1000), height: chain().height, fees: { base: amountJSON(x.fee) }, depends: x.tx.inputs.map((i) => toHex(i.prevTxid)).filter((h) => chain().mempool.has(h)), 'bip125-replaceable': false });
  def('getrawmempool', ['verbose'], (v) => {
    const c = chain();
    if (!bool(v, 'verbose', false)) return [...c.mempool.keys()];
    return Object.fromEntries([...c.mempool.values()].map((x) => [x.txidHex, mempoolEntry(x)]));
  });
  def('getmempoolentry', ['txid'], (t) => {
    const x = chain().mempool.get(hash(t, 'txid'));
    if (!x) fail(RPC.INVALID_ADDRESS_OR_KEY, 'Transaction not in mempool');
    return mempoolEntry(x);
  });
  def('gettxout', ['txid', 'n', 'include_mempool'], (t, n, inc) => {
    const c = chain();
    const key = outKey(hash(t, 'txid'), int(n, 'n', { min: 0, max: 255 }));
    const includeMempool = bool(inc, 'include_mempool', true);
    if (includeMempool && c._mempoolSpent().has(key)) return null;
    let u = c.utxo.get(key);
    if (!u && includeMempool) { const f = c._findOutput(key); if (f?.unconfirmed) u = f; }
    if (!u) return null;
    return {
      bestblock: c.tipHex,
      confirmations: u.unconfirmed ? 0 : c.height - u.height + 1,
      value: amountJSON(u.value),
      scriptPubKey: { address: addrText(u.addrHex, u.type), type: ADDRESS_TYPES[u.type ?? 1], hex: u.addrHex },
      coinbase: !!u.coinbase,
    };
  });
  def('getrawtransaction', ['txid', 'verbose', 'blockhash'], (t, v, bh) => {
    const c = chain();
    const id = hash(t, 'txid');
    let found = null, entry = null;
    if (bh !== undefined && bh !== null) {
      entry = getEntry(bh);
      found = entry.txs.find((x) => x.txidHex === id);
      if (!found) fail(RPC.INVALID_ADDRESS_OR_KEY, 'No such transaction found in the provided block');
    } else if (c.txLoc.has(id)) {
      entry = c.entryAt(c.txLoc.get(id));
      found = entry.txs.find((x) => x.txidHex === id);
    } else if (c.mempool.has(id)) found = c.mempool.get(id);
    if (!found) fail(RPC.INVALID_ADDRESS_OR_KEY, 'No such mempool or blockchain transaction');
    return bool(v, 'verbose', false) ? txJSON(found, { entry }) : toHex(found.bytes);
  });
  def('decoderawtransaction', ['hexstring'], async (h) => {
    const bytes = hexBytes(h, 'hexstring');
    const { tx } = node.decodeTxBytes(bytes);
    const j = txJSON({ tx, bytes, txidHex: toHex(await txidOf(tx)) });
    delete j.hex;
    return j;
  });
  def('sendrawtransaction', ['hexstring', 'maxfeerate'], async (h) => {
    const r = await node.broadcast(hexBytes(h, 'hexstring'));
    return r.txid;
  });
  def('testmempoolaccept', ['rawtxs'], async (list) => {
    if (!Array.isArray(list) || list.length !== 1) fail(RPC.INVALID_PARAMETER, 'Array must contain exactly one raw transaction');
    const bytes = hexBytes(list[0], 'rawtxs[0]');
    const { tx } = node.decodeTxBytes(bytes);
    const id = await txidOf(tx);
    const txid = toHex(id);
    const res = { txid, wtxid: txid };
    const c = chain();
    const reject = (reason) => [{ ...res, allowed: false, 'reject-reason': reason }];
    if (tx.coinbase) return reject('coinbase');
    if (c.txLoc.has(txid)) return reject('txn-already-known');
    if (c.mempool.has(txid)) return reject('txn-already-in-mempool');
    if (tx.version || tx.outputs.some((o) => TIPOS_RAIZ.has(o.type))) {
      // New formats depend on the order of the chain: ask the consensus code itself, without storing anything.
      const r = await c.addTx(bytes, { simular: true });
      return r.status === 'aceita' ? [{ ...res, allowed: true, vsize: bytes.length, fees: { base: amountJSON(r.fee) } }]
        : reject(r.status === 'pendente' ? 'missing-inputs' : r.status === 'conflito' ? 'txn-mempool-conflict' : r.reason);
    }
    const spent = c._mempoolSpent();
    const addrs = []; let sumIn = 0n; const keys = new Set();
    for (const inp of tx.inputs) {
      const k = outKey(toHex(inp.prevTxid), inp.prevIndex);
      if (keys.has(k)) return reject('bad-txns-inputs-duplicate');
      keys.add(k);
      if (spent.has(k)) return reject('txn-mempool-conflict');
      const u = c._findOutput(k);
      if (!u) return reject('missing-inputs');
      if (u.coinbase && c.height + 1 - u.height < net.coinbaseMaturity) return reject('bad-txns-premature-spend-of-coinbase');
      addrs.push(u.addr); sumIn += BigInt(u.value);
    }
    const sumOut = tx.outputs.reduce((s, o) => s + BigInt(o.value), 0n);
    if (sumOut > sumIn) return reject('bad-txns-in-belowout');
    const err = await verifyTxSigs(tx, id, addrs);
    if (err) return reject(`bad-signature: ${err}`);
    return [{ ...res, allowed: true, vsize: bytes.length, fees: { base: amountJSON(sumIn - sumOut) } }];
  });
  def('validateaddress', ['address'], (v) => {
    const a = decodeAddress(net, typeof v === 'string' ? v : '');
    if (a.error) return { isvalid: false, error: a.error };
    if (isFixed(a.type)) {
      const active = chain().estadoRaiz().estado === 'ativa', waiting = [...chain().mempool.values()].reduce((s, x) => s + x.tx.outputs.filter((o) => o.type === a.type && toHex(o.addr) === a.hex).length, 0);
      const room = Math.max(0, inicioFilaCoinbase(a.type) - (chain().raizes.get(`${a.type}:${a.hex}`)?.comum ?? 0) - waiting);
      const warning = !active ? 'Fixed addresses are not active on this network yet: a payment would be refused.' : room ? null : 'This fixed address is full: ask the owner for a new address.';
      return { isvalid: true, address: a.text, scriptPubKey: a.hex, type: ADDRESS_TYPES[a.type], isscript: false, iswitness: false, blokun_fixed: true, blokun_active: active, blokun_room: room, blokun_used: room === 0, ...(warning ? { blokun_warning: warning } : {}) };
    }
    const used = node.seen.has(a.hex);
    return { isvalid: true, address: a.text, scriptPubKey: a.hex, type: ADDRESS_TYPES[a.type], isscript: false, iswitness: false, blokun_used: used, ...(used ? { blokun_warning: 'This address already received a payment. Blokun addresses are one-time keys: ask the owner for a new address.' } : {}) };
  });

  // ---------------------------------------------------------------- network

  def('getconnectioncount', [], () => node.sync?.connected ?? 0);
  def('getpeerinfo', [], () => node.relayInfo().map((r, id) => ({ id, addr: r.addr, network: 'nostr-relay', state: r.state, lastrecv: r.lastmessage, subver: 'nostr' })));
  def('getnetworkinfo', [], () => ({
    version: VERSION.number, subversion: `/blokund:${VERSION.text}/`, protocolversion: 1, localservices: '0', localrelay: true,
    timeoffset: 0, networkactive: true, connections: node.sync?.connected ?? 0, networks: [{ name: 'nostr', limited: false, reachable: true }],
    relayfee: amountJSON(0), incrementalfee: amountJSON(0), localaddresses: [], warnings: '',
  }));
  def('blokun_status', [], () => ({
    network: net.id, height: chain().height, headers: node.headers, synced: node.synced, relays: node.relayInfo(),
    mempool: chain().mempool.size, orphans: chain().orphans.size,
    wallet: node.wallet ? { ...node.wallet.info(), locked: node.wallet.locked, encrypted: node.wallet.encrypted, watchonly: node.wallet.watchOnly } : null,
    version: VERSION.text,
  }));

  // ---------------------------------------------------------------- wallet

  def('getwalletinfo', [], () => {
    const w = wallet();
    const b = w.balances();
    const pending = w.pendingOwn();
    return {
      walletname: 'default', walletversion: 1, format: 'blokun-journal',
      balance: amountJSON(b.spendable), unconfirmed_balance: amountJSON(b.unconfirmed + b.unconfirmedOwn), immature_balance: amountJSON(b.immature),
      txcount: w.intents.size, keypoolsize: w.pool.length, keypoolsize_hd_internal: w.pool.length,
      ...(w.encrypted ? { unlocked_until: w.locked ? 0 : (w.unlockedUntil ?? 0) } : {}),
      paytxfee: amountJSON(w.policy.feeRate), private_keys_enabled: !w.watchOnly, avoid_reuse: true, scanning: false, descriptors: false,
      blokun_spendminconf: w.policy.spendMinConf,
      blokun_unconfirmed_own: pending.length,
      blokun_stranded_balance: amountJSON(b.stranded),
    };
  });
  def('getnewaddress', ['label', 'address_type'], async (l) => (await wallet().newAddress(str(l, 'label', ''))).text);
  def('blokun_getdepositaddress', ['label'], (l) => wallet().depositAddress(str(l, 'label')), 'Current deposit address of a customer. label identifies the customer. Repeat it before showing the address: it returns the same one until it should change. fixed=true: many deposits. fixed=false: one deposit only, with the reason.');
  def('blokun_assignfixed', ['owners', 'release'], (owners, release) => {
    if (!owners || typeof owners !== 'object' || Array.isArray(owners)) fail(RPC.TYPE_ERROR, 'owners must be an object of address → label');
    return wallet().assignFixed(owners, { release: bool(release, 'release', false) });
  }, 'After a restore from the phrase: which customer owns each fixed address. release=true reuses the ones after the last assigned or used; set it only if owners lists every address ever given to a customer.');
  def('getrawchangeaddress', ['address_type'], async () => (await wallet().newAddress('', 'change')).text);
  def('setlabel', ['address', 'label'], async (a, l) => {
    const x = address(a);
    if (!wallet().isMine(x.hex)) fail(RPC.MISC_ERROR, 'Address is not in wallet');
    await wallet().setLabel(x.hex, str(l, 'label'));
    return null;
  });
  def('getaddressinfo', ['address'], (a) => {
    const x = address(a);
    const w = wallet();
    const key = w.keys.get(x.hex);
    const imp = w.imported.get(x.hex);
    const coins = w.coins().filter((c) => c.addrHex === x.hex);
    const root = w.roots.get(x.hex);
    return {
      address: x.text, scriptPubKey: x.hex, ismine: !!key || (!!root && !w.watchOnly), iswatchonly: !!imp || (!!root && w.watchOnly), solvable: !!key || !!root || imp?.index != null,
      isscript: false, ischange: key?.kind === 'change' || key?.kind === 'consolidation', iswitness: false,
      labels: [w.label(x.hex)].filter(Boolean),
      ...(key ? { hdkeypath: key.code ? `wots/${key.kind}/${key.code}` : `wots/${key.index}` } : imp?.index != null ? { hdkeypath: `wots/${imp.index}` } : {}),
      ...(root ? { hdkeypath: `root/${root.conta}`, blokun_fixed: true, blokun_deposits: chain().raizes.get(`${root.tipo}:${x.hex}`)?.comum ?? 0, blokun_room: w.roomAt(root.tipo, x.hex) } : {}),
      blokun_received: node.seen.has(x.hex),
      blokun_key_used: w.used.has(x.hex),
      blokun_outputs: coins.map((c) => ({ txid: c.txid, vout: c.vout, amount: amountJSON(c.value), status: c.status })),
    };
  });
  def('getbalance', ['dummy', 'minconf', 'include_watchonly', 'avoid_reuse'], (d, mc) => {
    const w = wallet();
    const minconf = int(mc, 'minconf', { def: 0, min: 0 });
    if (d !== undefined && d !== null && d !== '*') fail(RPC.METHOD_DEPRECATED, 'dummy first argument must be excluded or set to "*".');
    let total = 0n;
    for (const c of w.coins()) if (c.status === 'spendable' && c.confirmations >= minconf) total += BigInt(c.value);
    return amountJSON(total);
  });
  def('getunconfirmedbalance', [], () => { const b = wallet().balances(); return amountJSON(b.unconfirmed + b.unconfirmedOwn); });
  def('getbalances', [], () => {
    const b = wallet().balances();
    return {
      mine: {
        trusted: amountJSON(b.spendable), untrusted_pending: amountJSON(b.unconfirmed), immature: amountJSON(b.immature),
        blokun_pending_confirmations: amountJSON(b.pendingConfirmations), blokun_unconfirmed_change: amountJSON(b.unconfirmedOwn),
        blokun_stranded: amountJSON(b.stranded), blokun_key_used: amountJSON(b.keyUsed), blokun_recoverable: amountJSON(b.recoverable),
      },
      watchonly: { trusted: amountJSON(b.watchOnly), untrusted_pending: amountJSON(b.watchOnlyPending), immature: amountJSON(0) },
      lastprocessedblock: { hash: chain().tipHex, height: chain().height },
    };
  });
  def('listunspent', ['minconf', 'maxconf', 'addresses', 'include_unsafe', 'query_options'], (mn, mx, addrs, unsafe) => {
    const w = wallet();
    const minconf = int(mn, 'minconf', { def: 1, min: 0 });
    const maxconf = int(mx, 'maxconf', { def: 9999999, min: 0 });
    const includeUnsafe = bool(unsafe, 'include_unsafe', true);
    let filter = null;
    if (addrs !== undefined && addrs !== null) {
      if (!Array.isArray(addrs)) fail(RPC.TYPE_ERROR, 'addresses must be an array');
      filter = new Set(addrs.map((a) => address(a).hex));
    }
    return w.coins()
      .filter((c) => c.status !== 'spending' && c.confirmations >= minconf && c.confirmations <= maxconf && (!filter || filter.has(c.addrHex)))
      .filter((c) => includeUnsafe || c.confirmations > 0 || c.status === 'unconfirmed-own')
      .map((c) => ({
        txid: c.txid, vout: c.vout, address: addrText(c.addrHex, c.type), label: w.label(c.addrHex), scriptPubKey: c.addrHex,
        amount: amountJSON(c.value), confirmations: c.confirmations, spendable: c.status === 'spendable', solvable: w.ownsKey(c.addrHex),
        safe: c.confirmations > 0 || c.status === 'unconfirmed-own', blokun_status: c.status, ...(c.reused ? { reused: true } : {}),
      }));
  });
  def('listtransactions', ['label', 'count', 'skip', 'include_watchonly'], (l, n, s) => {
    wallet();
    return node.history.listTransactions(str(l, 'label', '*'), int(n, 'count', { def: 10, min: 0, max: 100_000 }), int(s, 'skip', { def: 0, min: 0 }));
  });
  def('listsinceblock', ['blockhash', 'target_confirmations', 'include_watchonly', 'include_removed'], (b, tc, _w, ir) => {
    wallet();
    const bh = b === undefined || b === null || b === '' ? null : hash(b, 'blockhash');
    return node.history.listSinceBlock(bh, int(tc, 'target_confirmations', { def: 1, min: 1 }), bool(ir, 'include_removed', true));
  });
  def('gettransaction', ['txid', 'include_watchonly', 'verbose'], (t) => { wallet(); return node.history.getTransaction(hash(t, 'txid')); });
  def('getreceivedbyaddress', ['address', 'minconf'], (a, mc) => {
    const x = address(a);
    if (!wallet().isMine(x.hex)) fail(RPC.WALLET_ERROR, 'Address not found in wallet');
    return amountJSON(node.history.receivedBy(x.hex, int(mc, 'minconf', { def: 1, min: 0 })));
  });
  def('sendtoaddress', ['address', 'amount', 'comment', 'comment_to', 'subtractfeefromamount'], async (a, amt, _c, _ct, sub) => {
    const x = address(a);
    const out = [{ addrHex: x.hex, type: x.type, text: x.text, value: parseAmount(amt) }];
    return (await doSend(out, { subtractFeeFrom: bool(sub, 'subtractfeefromamount', false) ? [0] : [] })).txid;
  });
  def('sendmany', ['dummy', 'amounts', 'minconf', 'comment', 'subtractfeefrom'], async (d, amounts, _mc, _c, sub) => {
    if (d !== undefined && d !== null && d !== '') fail(RPC.INVALID_PARAMETER, 'Dummy value must be set to ""');
    const outs = outputsParam(amounts);
    let subtract = [];
    if (Array.isArray(sub)) subtract = sub.map((s) => { const i = outs.findIndex((o) => o.text === address(s).text); if (i < 0) fail(RPC.INVALID_PARAMETER, `Invalid parameter, subtractfeefrom address not in outputs: ${s}`); return i; });
    return (await doSend(outs, { subtractFeeFrom: subtract })).txid;
  });
  def('blokun_send', ['outputs', 'request_id', 'subtract_fee_from'], async (outputs, req, sub) => {
    const outs = outputsParam(outputs);
    const requestId = req === undefined || req === null ? null : str(req, 'request_id');
    if (requestId !== null && (requestId.length < 1 || requestId.length > 128)) fail(RPC.INVALID_PARAMETER, 'request_id must have 1 to 128 characters');
    const subtract = Array.isArray(sub) ? sub.map((i) => int(i, 'subtract_fee_from[]', { min: 0, max: outs.length - 1 })) : [];
    const r = await doSend(outs, { requestId, subtractFeeFrom: subtract });
    const intent = wallet().intents.get(r.txid);
    return { txid: r.txid, fee: amountJSON(intent?.fee ?? r.fee ?? 0), duplicate: !!r.duplicate, state: wallet().isDead(r.txid) ? 'dead' : chain().mempool.has(r.txid) ? 'mempool' : chain().txLoc.has(r.txid) ? 'confirmed' : 'pending-broadcast' };
  }, 'Idempotent withdrawal: replay the same request_id and withdrawal details to recover the original txid. outputs: {address: amount} or [{address, amount}].');
  def('blokun_consolidate', ['max_inputs'], async (mi) => {
    requireSynced();
    const w = wallet();
    const max = int(mi, 'max_inputs', { def: w.policy.maxInputs, min: 2, max: w.policy.maxInputs });
    const r = await w.send({ outputs: [], kind: 'consolidate', maxInputs: max }, (bytes) => node.broadcast(bytes).catch((e) => ({ error: e.message })));
    return { txid: r.txid, fee: amountJSON(r.fee) };
  }, 'Merges up to max_inputs small spendable outputs into one, to keep withdrawals small and fast.');
  def('blokun_recover', [], async () => {
    requireSynced();
    const list = await wallet().recover((bytes) => node.broadcast(bytes).catch((e) => ({ error: e.message })));
    return { recovered: list.map((r) => ({ ...r, amount: amountJSON(r.amount), fee: amountJSON(r.fee) })) };
  }, 'Moves coins with status "recoverable" to the return address signed in the payment that used their one-time key. The miner receives 0.01%. Safe to repeat.');
  def('estimatesmartfee', ['conf_target', 'estimate_mode'], (t) => ({
    feerate: amountJSON(wallet().policy.feeRate), blocks: int(t, 'conf_target', { def: 6, min: 1, max: 1008 }),
    errors: ['Blokun miners currently take transactions in arrival order; the fee does not change confirmation time. The value is this node\'s paytxfee.'],
  }));
  def('settxfee', ['amount'], (a) => { wallet().policy.feeRate = Number(parseAmount(a, { allowZero: true })); return true; }, 'Fee rate in BLUN per 1,000 bytes for this session.');
  def('keypoolrefill', ['newsize'], async (n) => { const w = wallet(); if (w.locked) fail(RPC.WALLET_UNLOCK_NEEDED, 'Error: Please enter the wallet passphrase with walletpassphrase first.'); await w.topUpKeypool(int(n, 'newsize', { def: w.policy.keypool, min: 1, max: 1_000_000 })); return null; });
  def('encryptwallet', ['passphrase'], async (p) => { await wallet().encrypt(str(p, 'passphrase')); return 'wallet encrypted; the keypool was filled. Unlock with walletpassphrase to sign.'; });
  def('walletpassphrase', ['passphrase', 'timeout'], async (p, t) => { await wallet().unlock(str(p, 'passphrase'), int(t, 'timeout', { min: 1, max: 100_000_000 })); return null; });
  def('walletlock', [], () => { wallet().lock(); return null; });
  def('backupwallet', ['destination'], async (d) => { await wallet().backupTo(str(d, 'destination')); return null; }, 'Copies the wallet journal (keys, labels, own transactions) atomically, under the wallet lock.');
  def('blokun_walletrestore', [], () => {
    const w = wallet();
    return { restored: w.restorePending || w.reconciledAt != null, pending: !!w.restorePending, reconciled_height: w.reconciledAt ?? null, status: w.restorePending ? (node.restore?.reason ?? 'waiting') : 'ready',
      ...(net.raiz ? { fixed_addresses: w.rootSearch ? (w.locked ? 'locked: walletpassphrase needed to search' : `searching: ${node.rootsChecked ?? w.nextRoot} checked`) : 'ready' } : {}) };
  }, 'Progress of a restore from the phrase: signing and addresses wait until it is reconciled with the synced chain.');
  def('blokun_signerreservations', [], () => wallet().signerReservations(), 'Key indexes already bound to a transaction (watch-only). After restoring blokun-signer from its phrase, load this with blokun-signer reconcile before signing.');
  def('blokun_backupphrase', [], async () => ({ phrase: await wallet().backupPhrase(), words: 17, note: 'Compatible with the Blokun app. Store offline. Anyone with these words can spend the wallet.' }));
  def('importaddress', ['address', 'label', 'rescan', 'p2sh'], async (a, l) => {
    const x = address(a);
    await wallet().importAddress(x.hex, { label: str(l, 'label', ''), type: x.type });
    return null;
  });
  def('blokun_importsignerkeys', ['keys'], async (keys) => {
    if (!Array.isArray(keys)) fail(RPC.TYPE_ERROR, 'keys must be the array exported by blokun-signer');
    return { imported: await wallet().importSigner(keys.map((k) => {
      const x = address(k?.address), index = { min: 0, max: 0xffffffff };
      return isFixed(x.type) ? { address: x.text, account: int(k.account, 'account', index), nodes: str(k.nodes, 'nodes'), held: bool(k.held, 'held', false) }
        : { address: x.text, index: int(k.index, 'index', index), label: typeof k.label === 'string' ? k.label : '' };
    })) };
  }, 'Watch-only import of the addresses exported by blokun-signer: one-time (export) and fixed (export-fixed).');
  def('blokun_importprojectkeys', ['keys'], async (keys) => {
    const w = wallet();
    if (!w.watchOnly) fail(RPC.INVALID_PARAMETER, 'Project keys require a watch-only wallet');
    if (!Array.isArray(keys)) fail(RPC.TYPE_ERROR, 'keys must be an array of {address, index}');
    const parsed = keys.map(k => {
      const x = address(k?.address);
      if (x.type !== ADDR_TYPE_WOTS) fail(RPC.INVALID_PARAMETER, 'Project keys must be W-OTS addresses');
      return { hex: x.hex, index: int(k.index, 'index', { min: 0, max: 0xffffffff }) };
    });
    let imported = 0;
    for (const { hex, index } of parsed) if (await w.importAddress(hex, { index, project: true })) imported++;
    return { imported };
  }, 'Watch project addresses for offline withdrawals, excluding them from receiving address and change allocation.');
  def('blokun_createunsigned', ['outputs', 'request_id'], async (outputs, req) => {
    requireSynced();
    return wallet().createUnsigned({ outputs: outputsParam(outputs), requestId: req == null ? null : str(req, 'request_id') });
  }, 'Watch-only wallets: builds an unsigned withdrawal for blokun-signer. Its input keys are reserved for this txid.');
  def('blokun_getunsigned', ['txid'], (t) => wallet().unsignedPackage(hash(t, 'txid')), 'Package of a withdrawal already created with blokun_createunsigned, to sign it again.');
  def('blokun_submitsigned', ['txid', 'hexstring'], async (t, h) => {
    const id = hash(t, 'txid');
    const bytes = hexBytes(h, 'hexstring');
    await wallet().acceptSigned(id, bytes);
    const r = await node.broadcast(bytes).catch((e) => ({ error: e.message }));
    return { txid: id, state: r.error ? `pending-broadcast: ${r.error}` : 'mempool' };
  });

  // ---------------------------------------------------------------- regtest

  if (net.name === 'regtest') {
    def('generatetoaddress', ['nblocks', 'address', 'maxtries'], async (n, a) => {
      const x = address(a);
      return node.generate(int(n, 'nblocks', { min: 1, max: 10_000 }), fromHex(x.hex));
    });
    def('blokun_generate', ['nblocks'], async (n) => {
      const count = int(n, 'nblocks', { min: 1, max: 10_000 });
      const hashes = [];
      // One fresh wallet address per block: Blokun keys are one-time, so a single mining address
      // would leave every reward after the first stranded.
      for (let i = 0; i < count; i++) {
        const { addrHex } = await wallet().newAddress('', 'mined');
        hashes.push(...await node.generate(1, fromHex(addrHex)));
      }
      return hashes;
    }, 'regtest: mines blocks paying fresh wallet addresses.');
    def('setmocktime', ['timestamp'], (t) => { node.mockTime = int(t, 'timestamp', { min: 0 }); return null; });
    def('blokun_blockreward', ['height'], (h) => amountJSON(blockReward(int(h, 'height', { min: 0 }), net)));
  }

  return m;
}

export { amountText, compactToTarget };
