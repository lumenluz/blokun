// Blokun · simulação da rede em larga escala (Node, sem navegador).
// Cada "nó" roda a cadeia de verdade (src/core/chain.js) e só conversa com seus vizinhos,
// com atraso de rede e tempo de conferência simulados. A prova de trabalho é real (SHA-256),
// o tempo da rede é simulado. Assinaturas W-OTS+ são conferidas de verdade uma vez e o
// resultado é reaproveitado pelos outros nós (o custo por nó entra como atraso simulado).
//
// Uso:  node --no-warnings sim/rede.mjs <cenário> [opções]
//   cenários: normal · carga · particao · gasto-duplo · ataque51 · inundacao · tudo
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { NET, COIN } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { verifyTxSigs } from '../src/core/tx.js';
import { toHex } from '../src/core/bytes.js';

// SHA-256 síncrono para conferir assinaturas (o mesmo que o app usa no navegador).
const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();

// ---------- custo de conferir assinaturas (medido em sim/bench) ----------
const VERIFY_MS = { celular: 100, computador: 20 };   // por entrada, W-OTS+ nível 5
const BLOCK_BASE_MS = 30;                               // decodificar, merkle, UTXO
const BANDWIDTH = { celular: 250_000, computador: 2_000_000 }; // bytes/s

// ---------- conferência de assinaturas: real uma vez, reaproveitada entre nós ----------
const memo = new Map();
export const verifyStats = { real: 0, reused: 0, realMs: 0 };
const sigKey = (t, addrs) => {
  const h = createHash('sha256');
  for (const i of t.tx.inputs) h.update(i.sig);
  for (const a of addrs) h.update(a);
  return `${t.txidHex}:${h.digest('hex')}`;
};
async function verifyOnce(t, addrs) {
  const k = sigKey(t, addrs);
  if (memo.has(k)) { verifyStats.reused++; return memo.get(k); }
  const t0 = performance.now();
  const err = await verifyTxSigs(t.tx, t.txid, addrs);
  verifyStats.real++; verifyStats.realMs += performance.now() - t0;
  memo.set(k, err);
  return err;
}
Chain.prototype._checkSigs = async function (txs) {
  const local = new Map();
  for (const t of txs) {
    if (!t.tx.coinbase) {
      const addrs = [];
      for (const inp of t.tx.inputs) {
        const ph = toHex(inp.prevTxid);
        const outs = local.get(ph) || this.allOutputs.get(ph);
        if (!outs || !outs[inp.prevIndex]) return `entrada desconhecida (${ph.slice(0, 12)}…)`;
        addrs.push(outs[inp.prevIndex].addr);
      }
      const err = await verifyOnce(t, addrs);
      if (err) return err;
    }
    local.set(t.txidHex, t.tx.outputs);
  }
  return null;
};
Chain.prototype._verifyPaymentSignatures = async function (bytes, signedBytes, tx, txid, addresses) {
  return verifyOnce({ tx, txid, txidHex: toHex(txid) }, addresses);
};

// ---------- utilidades ----------
let seed = 0xb10c;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const exp = (mean) => -Math.log(1 - rnd()) * mean;
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const pct = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r1 = (x) => (x == null ? '—' : Math.round(x * 10) / 10);

class Heap {
  constructor() { this.a = []; this.n = 0; }
  push(t, fn) { const a = this.a; a.push({ t, fn, i: this.n++ }); let k = a.length - 1; while (k) { const p = (k - 1) >> 1; if (this.lt(a[k], a[p])) { [a[k], a[p]] = [a[p], a[k]]; k = p; } else break; } }
  lt(x, y) { return x.t < y.t || (x.t === y.t && x.i < y.i); }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < a.length && this.lt(a[l], a[m])) m = l; if (r < a.length && this.lt(a[r], a[m])) m = r; if (m === k) break; [a[k], a[m]] = [a[m], a[k]]; k = m; } } return top; }
  get size() { return this.a.length; }
}

// ---------- a rede ----------
export class Network {
  constructor({ nodes = 200, peers = 8, phoneShare = 0.6, log = () => {} } = {}) {
    this.T0 = NET.genesisTime + 120;
    this.now = 0; this.q = new Heap(); this.log = log;
    this.nodes = []; this.peers = peers; this.phoneShare = phoneShare; this.N = nodes;
    this.blockSeen = new Map();   // hex -> {mined, by, accepted: [tempos]}
    this.txSeen = new Map();      // txid -> {sent, by}
    this.blocksMined = 0; this.partitioned = false; this.dropped = 0;
  }
  async init() {
    for (let i = 0; i < this.N; i++) {
      const node = { id: i, kind: rnd() < this.phoneShare ? 'celular' : 'computador', peers: new Set(), seenB: new Set(), seenT: new Set(), group: i % 2, online: true };
      node.chain = await new Chain(memoryChainStore(), { clock: () => Math.floor(this.T0 + this.now) }).init();
      this.nodes.push(node);
    }
    // grafo aleatório: cada nó liga em `peers` vizinhos (conexões nos dois sentidos)
    for (const n of this.nodes) {
      while (n.peers.size < Math.min(this.peers, this.N - 1)) { const m = pick(this.nodes); if (m !== n) { n.peers.add(m); m.peers.add(n); } }
    }
    for (const n of this.nodes) n.peers = [...n.peers].map((m) => ({ m, lat: 0.02 + rnd() * 0.25 }));
    return this;
  }
  at(dt, fn) { this.q.push(this.now + dt, fn); }
  async run(until) {
    while (this.q.size && this.q.a[0].t <= until) { const e = this.q.pop(); this.now = e.t; await e.fn(); }
    this.now = until;
  }
  linkOk(a, b) { return a.online && b.online && !(this.partitioned && a.group !== b.group); }

  // --- blocos ---
  async mine(node, extra = 'sim') {
    const addr = node.minerAddr ? node.minerAddr() : await node.wallet.minerAddress();
    const tpl = await node.chain.template(addr, extra);
    const hb = Buffer.from(tpl.headerBytes);
    for (let nonce = 0; ; nonce++) {
      hb.writeUInt32BE(nonce, 77);
      const h = createHash('sha256').update(hb).digest();
      if (hashMeetsTarget(h, tpl.target)) {
        const bytes = encodeBlock({ ...tpl.header, nonce: Uint8Array.from(hb.subarray(73, 81)) }, tpl.txs);
        const hex = h.toString('hex');
        this.blocksMined++;
        this.blockSeen.set(hex, { mined: this.now, by: node.id, accepted: [], txs: tpl.txs.length - 1 });
        await this.deliverBlock(node, bytes, hex, null);
        return hex;
      }
    }
  }
  async deliverBlock(node, bytes, hex, from) {
    if (node.seenB.has(hex)) return;
    node.seenB.add(hex);
    const r = await node.chain.addBlock(bytes, { save: false });
    if (r.status === 'inválido') { node.rejected = (node.rejected || 0) + 1; return; }
    const info = this.blockSeen.get(hex);
    if (info) info.accepted.push(this.now - info.mined);
    const inputs = Math.round(bytes.length / 1153);
    const delay = (BLOCK_BASE_MS + inputs * VERIFY_MS[node.kind]) / 1000;
    for (const { m, lat } of node.peers) {
      if (m === from || m.seenB.has(hex)) continue;
      if (!this.linkOk(node, m)) { this.dropped++; continue; }
      const t = delay + lat + bytes.length / Math.min(BANDWIDTH[node.kind], BANDWIDTH[m.kind]);
      this.at(t, () => this.deliverBlock(m, bytes, hex, node));
    }
  }
  // --- pagamentos ---
  async deliverTx(node, bytes, txid, from) {
    if (node.seenT.has(txid)) return;
    node.seenT.add(txid);
    const r = await node.chain.addTx(bytes, { quiet: true });
    if (r.status === 'inválida' || r.status === 'conflito') { node.txRejected = (node.txRejected || 0) + 1; return r; }
    const delay = (Math.round(bytes.length / 1153) * VERIFY_MS[node.kind]) / 1000;
    for (const { m, lat } of node.peers) {
      if (m === from || m.seenT.has(txid) || !this.linkOk(node, m)) continue;
      this.at(delay + lat + bytes.length / Math.min(BANDWIDTH[node.kind], BANDWIDTH[m.kind]), () => this.deliverTx(m, bytes, txid, node));
    }
    return r;
  }
  /** Reconecta: cada nó reenvia aos vizinhos os últimos blocos da sua cadeia (o que os relays fariam). */
  regossip(depth = 60) {
    for (const n of this.nodes) {
      for (let h = Math.max(1, n.chain.height - depth); h <= n.chain.height; h++) {
        const e = n.chain.entryAt(h); if (!e) continue;
        for (const { m, lat } of n.peers) if (this.linkOk(n, m) && !m.seenB.has(e.hex)) this.at(lat + h * 0.001, () => this.deliverBlock(m, e.bytes, e.hex, n));
      }
    }
  }
  tips() { const c = new Map(); for (const n of this.nodes) c.set(n.chain.tipHex, (c.get(n.chain.tipHex) || 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1]); }
  bestNode() { return this.nodes.reduce((a, b) => (b.chain.tip.work > a.chain.tip.work ? b : a)); }
}

// ---------- carteiras ----------
async function makeWallets(net, count, homeNodes) {
  const ws = [];
  for (let i = 0; i < count; i++) {
    const w = new KeyWallet(memoryKeyStore()); await w.createNew();
    ws.push({ w, home: homeNodes[i % homeNodes.length], addr: await w.newAddress() });
  }
  return ws;
}
function attachMiners(net, minerCount) {
  const miners = [...net.nodes].sort(() => rnd() - 0.5).slice(0, minerCount);
  miners.forEach((m, i) => { m.hash = 1 + rnd() * 3; m.miner = true; m.idx = i; });
  return miners;
}
function scheduleMining(net, miners, { until, mean = NET.blockTime, filter = () => true } = {}) {
  const total = () => miners.filter(filter).reduce((s, m) => s + m.hash, 0);
  const next = () => net.at(exp(mean), async () => {
    if (net.now > until) return;
    const ms = miners.filter(filter); let x = rnd() * total(), who = ms[0];
    for (const m of ms) { x -= m.hash; if (x <= 0) { who = m; break; } }
    await net.mine(who);
    next();
  });
  next();
}
async function pay(net, from, to, amount) {
  const chain = from.home.chain;
  const bal = from.w.balance(chain);
  if (bal.spendable < amount + 10_000) return null;
  try {
    const { bytes, txidHex } = await from.w.pay(chain, to.addr, amount, 10_000);
    net.txSeen.set(txidHex, { sent: net.now, by: from.home.id, amount });
    await net.deliverTx(from.home, bytes, txidHex, null);
    return txidHex;
  } catch { return null; }
}

// ---------- métricas ----------
function report(net, title, extra = {}) {
  const best = net.bestNode().chain;
  const finalBlocks = new Set(); for (let h = 1; h <= best.height; h++) finalBlocks.add(best.best[h]);
  const prop50 = [], prop90 = [], prop100 = [];
  for (const [hex, b] of net.blockSeen) {
    if (!finalBlocks.has(hex)) continue;
    const a = b.accepted; if (!a.length) continue;
    const s = [...a].sort((x, y) => x - y);
    prop50.push(s[Math.floor(net.N * 0.5)] ?? Infinity); prop90.push(s[Math.floor(net.N * 0.9)] ?? Infinity); prop100.push(s.length >= net.N ? s[net.N - 1] : Infinity);
  }
  const conf = []; let included = 0;
  for (let h = 1; h <= best.height; h++) {
    const e = best.entryAt(h), info = net.blockSeen.get(e.hex);
    for (const t of e.txs.slice(1)) { const s = net.txSeen.get(t.txidHex); if (s && info) { conf.push(info.mined - s.sent); included++; } }
  }
  const tips = net.tips();
  const out = {
    cenário: title, nós: net.N, 'tempo simulado (min)': r1(net.now / 60),
    'blocos minerados': net.blocksMined, 'altura final': best.height,
    'blocos perdidos (forks)': net.blocksMined - best.height, 'taxa de forks (%)': r1((100 * (net.blocksMined - best.height)) / Math.max(1, net.blocksMined)),
    'propagação 50% dos nós (s)': r1(pct(prop50, 0.5)), 'propagação 90% (s, mediana)': r1(pct(prop90, 0.5)), 'propagação 90% (s, pior 10%)': r1(pct(prop90, 0.9)),
    'pagamentos enviados': net.txSeen.size, 'pagamentos confirmados': included,
    'confirmação mediana (s)': r1(pct(conf, 0.5)), 'confirmação pior 10% (s)': r1(pct(conf, 0.9)),
    'nós na mesma cadeia no fim': `${tips[0]?.[1] ?? 0}/${net.N}`, 'cadeias diferentes no fim': tips.length,
    ...extra,
  };
  return out;
}

// ---------- cenários ----------
export async function normal({ nodes = 1000, minutes = 60, miners = 50, wallets = 60, txPerMin = 6 } = {}) {
  const net = await new Network({ nodes }).init();
  const ms = attachMiners(net, miners);
  const ws = await makeWallets(net, wallets, ms);
  for (const m of ms) { const w = ws.find((x) => x.home === m); m.wallet = w.w; }
  const end = minutes * 60;
  scheduleMining(net, ms, { until: end });
  const tx = () => net.at(exp(60 / txPerMin), async () => { if (net.now > end) return; const a = pick(ws), b = pick(ws); if (a !== b) await pay(net, a, b, Math.round((0.1 + rnd()) * COIN)); tx(); });
  net.at(12 * 60, tx);
  await net.run(end);
  net.regossip(); await net.run(end + 300);
  return report(net, `normal · ${nodes} nós`, { 'carteiras': wallets });
}

export async function carga({ nodes = 100, minutes = 20, miners = 20, wallets = 120, txPerMin = 240 } = {}) {
  const net = await new Network({ nodes }).init();
  const ms = attachMiners(net, miners);
  const ws = await makeWallets(net, wallets, ms);
  for (const m of ms) { const w = ws.find((x) => x.home === m); m.wallet = w.w; }
  const warm = 15 * 60, end = warm + minutes * 60;
  scheduleMining(net, ms, { until: end });
  // aquecimento: mineradores espalham moedas para as carteiras
  net.at(12 * 60, async () => { for (const m of ms) for (let k = 0; k < 6; k++) await pay(net, ws.find((x) => x.w === m.wallet), pick(ws), 6 * COIN); });
  const tx = () => net.at(exp(60 / txPerMin), async () => { if (net.now > end) return; const a = pick(ws), b = pick(ws); if (a !== b) await pay(net, a, b, Math.round((0.05 + rnd() * 0.3) * COIN)); tx(); });
  net.at(warm, tx);
  await net.run(end); net.regossip(); await net.run(end + 600);
  const best = net.bestNode().chain;
  let maxBlock = 0; for (let h = 1; h <= best.height; h++) maxBlock = Math.max(maxBlock, best.entryAt(h).bytes.length);
  const mem = Math.max(...net.nodes.map((n) => n.chain.mempool.size));
  return report(net, `carga · ${nodes} nós, ${txPerMin} pagamentos/min pedidos`, { 'maior bloco (KB)': r1(maxBlock / 1024), 'maior fila em um nó': mem });
}

export async function particao({ nodes = 200, minutes = 30, split = [10, 20] } = {}) {
  const net = await new Network({ nodes }).init();
  const ms = attachMiners(net, 30);
  const ws = await makeWallets(net, 40, ms);
  for (const m of ms) { const w = ws.find((x) => x.home === m); m.wallet = w.w; }
  const end = (12 + minutes) * 60;
  scheduleMining(net, ms, { until: end });
  const tx = () => net.at(exp(15), async () => { if (net.now > end) return; const a = pick(ws), b = pick(ws); if (a !== b) await pay(net, a, b, Math.round(0.5 * COIN)); tx(); });
  net.at(12 * 60, tx);
  const t1 = (12 + split[0]) * 60, t2 = (12 + split[1]) * 60;
  let tipsSplit = null;
  net.at(t1 - net.now, () => { net.partitioned = true; });
  await net.run(t2);
  tipsSplit = net.tips().length;
  const heights = [0, 1].map((g) => Math.max(...net.nodes.filter((n) => n.group === g).map((n) => n.chain.height)));
  net.partitioned = false; net.regossip();
  await net.run(end); net.regossip(); await net.run(end + 300);
  return report(net, `partição · rede dividida ao meio por ${split[1] - split[0]} min`, { 'cadeias durante a divisão': tipsSplit, 'altura de cada metade ao reconectar': heights.join(' × ') });
}

export async function gastoDuplo({ nodes = 200 } = {}) {
  const net = await new Network({ nodes }).init();
  const ms = attachMiners(net, 20);
  const ws = await makeWallets(net, 20, ms);
  for (const m of ms) { const w = ws.find((x) => x.home === m); m.wallet = w.w; }
  scheduleMining(net, ms, { until: 40 * 60 });
  await net.run(13 * 60);
  // atacante: carteira com saldo; um clone com as mesmas palavras gasta as mesmas moedas
  const att = ws.find((x) => x.w.balance(x.home.chain).spendable >= 5 * COIN);
  const clone = new KeyWallet(memoryKeyStore()); await clone.restore(att.w.phrase, att.home.chain);
  const merchant = ws.find((x) => x !== att), sink = ws.find((x) => x !== att && x !== merchant);
  const all = att.w.balance(att.home.chain).spendable - 10_000;
  const t1 = await att.w.pay(att.home.chain, merchant.addr, all, 10_000);
  const t2 = await clone.pay(att.home.chain, sink.addr, all, 10_000);
  const far = net.nodes.reduce((a, b) => (Math.abs(b.id - att.home.id) > Math.abs(a.id - att.home.id) ? b : a));
  net.txSeen.set(t1.txidHex, { sent: net.now }); net.txSeen.set(t2.txidHex, { sent: net.now });
  await net.deliverTx(att.home, t1.bytes, t1.txidHex, null);
  await net.deliverTx(far, t2.bytes, t2.txidHex, null);
  await net.run(40 * 60); net.regossip(); await net.run(45 * 60);
  const best = net.bestNode().chain;
  const in1 = best.txLoc.has(t1.txidHex), in2 = best.txLoc.has(t2.txidHex);
  const sawBoth = net.nodes.filter((n) => n.chain.mempool.has(t1.txidHex) && n.chain.mempool.has(t2.txidHex)).length;
  return report(net, 'gasto duplo · mesmas moedas para 2 destinos ao mesmo tempo', {
    'pagamento ao lojista entrou': in1, 'pagamento ao atacante entrou': in2, 'os dois entraram': in1 && in2,
    'nós que aceitaram os dois na fila': sawBoth,
  });
}

export async function ataque51({ nodes = 150, attackerShare = 0.6, waitConf = 3 } = {}) {
  const net = await new Network({ nodes }).init();
  const ms = attachMiners(net, 20);
  const ws = await makeWallets(net, 21, ms);
  for (const m of ms) { const w = ws.find((x) => x.home === m); m.wallet = w.w; }
  // o atacante: um nó minerador isolado com `attackerShare` da força total
  const A = ms[0]; const honest = ms.slice(1);
  const honestHash = honest.reduce((s, m) => s + m.hash, 0); A.hash = (honestHash * attackerShare) / (1 - attackerShare);
  scheduleMining(net, ms, { until: 14 * 60 });
  await net.run(14 * 60);
  const att = ws.find((x) => x.home === A), merchant = ws.find((x) => x.home !== A);
  const clone = new KeyWallet(memoryKeyStore()); await clone.restore(att.w.phrase, A.chain);
  const all = att.w.balance(A.chain).spendable - 10_000;
  // isola o atacante e paga o lojista em público
  A.online = false;
  const t1 = await att.w.pay(A.chain, merchant.addr, all, 10_000);
  const pocket = new KeyWallet(memoryKeyStore()); await pocket.createNew();
  const t2 = await clone.pay(A.chain, await pocket.newAddress(), all, 10_000);   // na cadeia secreta: paga outra carteira dele
  for (const n of net.nodes) if (n !== A) { n.seenT.delete(t1.txidHex); }
  const entry = net.nodes.find((n) => n !== A);
  A.online = true; await net.deliverTx(entry, t1.bytes, t1.txidHex, null); A.online = false;
  A.seenT.add(t1.txidHex); await A.chain.addTx(t2.bytes);
  const start = net.now, forkHeight = A.chain.height;
  scheduleMining(net, honest, { until: start + 120 * 60, mean: (NET.blockTime * (honestHash + A.hash)) / honestHash });
  scheduleMining(net, [A], { until: start + 120 * 60, mean: (NET.blockTime * (honestHash + A.hash)) / A.hash });
  // o lojista entrega quando vê `waitConf` confirmações na cadeia pública
  let delivered = null, released = null;
  while (net.now < start + 120 * 60) {
    await net.run(net.now + 30);
    const mc = merchant.home.chain, h = mc.txLoc.get(t1.txidHex);
    if (delivered == null && h !== undefined && mc.height - h + 1 >= waitConf) delivered = net.now - start;
    if (delivered != null && A.chain.tip.work > merchant.home.chain.tip.work) { released = net.now - start; break; }
  }
  if (released != null) { A.online = true; net.regossip(200); await net.run(net.now + 300); }
  const mc = merchant.home.chain;
  return report(net, `ataque 51% · atacante com ${Math.round(attackerShare * 100)}% da força, lojista espera ${waitConf} confirmações`, {
    'lojista entregou após (min)': delivered == null ? 'não chegou a entregar' : r1(delivered / 60),
    'atacante divulgou cadeia mais forte após (min)': released == null ? 'não conseguiu' : r1(released / 60),
    'pagamento ao lojista sumiu': released != null && !mc.txLoc.has(t1.txidHex),
    'blocos desfeitos': released != null ? Math.max(0, mc.height - forkHeight) : 0,
  });
}

export async function inundacao({ junkBlocks = 5000, junkTxs = 200 } = {}) {
  const net = await new Network({ nodes: 2 }).init();
  const [v] = net.nodes;
  const g = await v.chain.genesisBlock();
  let t = performance.now(), invalid = 0;
  for (let i = 0; i < junkBlocks; i++) { const f = g.slice(); crypto.getRandomValues(f.subarray(1, 33)); if ((await v.chain.addBlock(f, { save: false })).status === 'inválido') invalid++; }
  const blockMs = (performance.now() - t) / junkBlocks;
  // pagamentos com assinatura falsa: cada um custa a conferência inteira (sem reaproveitar)
  const w = new KeyWallet(memoryKeyStore()); await w.createNew(); v.wallet = w;
  for (let k = 0; k < 12; k++) { net.now += NET.blockTime; await net.mine(v); }
  const bal = w.balance(v.chain).spendable;
  const other = new KeyWallet(memoryKeyStore()); await other.createNew();
  const { bytes } = await w.pay(v.chain, await other.newAddress(), Math.round(bal / 2), 10_000);
  t = performance.now(); let rej = 0;
  for (let i = 0; i < junkTxs; i++) {
    const f = bytes.slice(); f[2 + 33 + 40 + (i % 900)] ^= 0xff;  // mexe numa assinatura
    memo.clear();
    const r = await v.chain.addTx(f, { quiet: true }); if (r.status !== 'aceita' && r.status !== 'pendente') rej++;
  }
  const txMs = (performance.now() - t) / junkTxs;
  return {
    cenário: 'inundação · lixo enviado a um nó',
    'blocos falsos enviados': junkBlocks, 'recusados': invalid, 'órfãos guardados': v.chain.orphans.size,
    'custo por bloco falso (ms)': r1(blockMs),
    'pagamentos com assinatura falsa': junkTxs, 'recusados ': rej,
    'custo por pagamento falso neste servidor (ms)': r1(txMs),
    'pagamentos falsos por segundo que travam um celular': r1(1000 / VERIFY_MS.celular),
  };
}

// ---------- linha de comando ----------
const SCEN = { normal, carga, particao, 'gasto-duplo': gastoDuplo, ataque51, inundacao };
if (import.meta.url === `file://${process.argv[1]}`) {
  const which = process.argv[2] || 'tudo';
  const args = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, Number(v)]));
  const list = which === 'tudo' ? Object.keys(SCEN) : [which];
  const all = [];
  for (const name of list) {
    const t = performance.now();
    const res = await SCEN[name](args);
    res['tempo de execução (s)'] = r1((performance.now() - t) / 1000);
    all.push(res);
    console.log(JSON.stringify(res, null, 1));
  }
  writeFileSync(new URL(`./resultado-${which}.json`, import.meta.url), JSON.stringify({ verifyStats, resultados: all }, null, 1));
}
