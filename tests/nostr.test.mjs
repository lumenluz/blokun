// Testes da sincronização opcional por relays Nostr, com um relay simulado em memória
// (o comportamento segue o NIP-01: EVENT, REQ com filtros kinds/#t/#x/limit, EOSE, assinaturas).
// Rode com: node tests/nostr.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { NETWORKS, COIN } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { NostrSync, makeEvent, KIND_BLOCK, KIND_TX } from '../src/transport/nostr.js';
import { sha256 } from '../src/core/hash.js';
import { toHex, fromHex, textEncoder } from '../src/core/bytes.js';
import { freshTipMatches, INTERNET_EVIDENCE_MS, RADIO_EVIDENCE_MS } from '../src/transport/sync-evidence.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Relay em memória, como um relay Nostr real: guarda eventos e repassa para assinaturas abertas. */
class FakeRelay {
  constructor() { this.events = []; this.clients = new Set(); this.online = true; }
  match(f, ev) {
    if (f.kinds && !f.kinds.includes(ev.kind)) return false;
    if (Number.isSafeInteger(f.since) && ev.created_at < f.since) return false;
    if (Number.isSafeInteger(f.until) && ev.created_at > f.until) return false;
    for (const [k, vals] of Object.entries(f)) {
      if (!k.startsWith('#')) continue;
      const first = ev.tags.find((t) => t[0] === k.slice(1));
      if (!first || !vals.includes(first[1])) return false;
    }
    return true;
  }
  async handle(ws, msg) {
    if (msg[0] === 'CLOSE') ws.subs.delete(msg[1]);
    if (msg[0] === 'EVENT') {
      const ev = msg[1];
      const id = toHex(await sha256(textEncoder.encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
      const ok = id === ev.id && globalThis.nobleSchnorr.schnorr.verify(fromHex(ev.sig), fromHex(ev.id), fromHex(ev.pubkey));
      ws._recv(['OK', ev.id, ok, ok ? '' : 'invalid: assinatura']);
      if (!ok) return;
      this.events.push(ev);
      for (const c of this.clients) for (const [sid, filters] of c.subs) {
        if (filters.some(filter => this.match(filter, ev))) c._recv(['EVENT', sid, ev]);
      }
    }
    if (msg[0] === 'REQ') {
      const [, sid, ...filters] = msg;
      ws.subs.set(sid, filters);
      const found = new Map();
      for (const filter of filters) {
        for (const event of this.events.filter(e => this.match(filter, e)).reverse().slice(0, filter.limit ?? 1e9)) found.set(event.id, event);
      }
      for (const e of found.values()) ws._recv(['EVENT', sid, e]);
      ws._recv(['EOSE', sid]);
    }
  }
}

function fakeWebSocket(relay) {
  return class {
    constructor(url) {
      this.url = url; this.subs = new Map();
      setTimeout(() => { if (!relay.online) { this.onerror?.(); this.onclose?.(); return; } relay.clients.add(this); this.onopen?.(); }, 1);
    }
    send(s) { setTimeout(() => relay.handle(this, JSON.parse(s)), 1); }
    _recv(m) { setTimeout(() => this.onmessage?.({ data: JSON.stringify(m) }), 1); }
    close() { relay.clients.delete(this); this.onclose?.(); }
  };
}

function kv() { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; }

async function device(name, relay, offset = 0) {
  const d = { name, now: NET.genesisTime + 60 + offset };
  d.chain = await new Chain(memoryChainStore(), { net: NET, clock: () => d.now }).init();
  d.wallet = new KeyWallet(memoryKeyStore());
  await d.wallet.createNew();
  d.sync = new NostrSync(d.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(relay), store: kv(), gapMs: 2 });
  return d;
}

async function mine(d, n = 1) {
  for (let k = 0; k < n; k++) {
    d.now += 60;
    const tpl = await d.chain.template(await d.wallet.minerAddress());
    const hb = tpl.headerBytes.slice();
    for (let nonce = 0; ; nonce++) {
      hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), tpl.target)) {
        const r = await d.chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs));
        assert.equal(r.status, 'aceito');
        break;
      }
    }
  }
}

/** Espera uma condição (máquinas lentas levam mais tempo; nunca um tempo fixo). */
async function waitFor(cond, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return true; await tick(50); }
  return cond();
}

async function settle(devs, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await tick(50);
    if (devs.every((d) => d.chain.tipHex === devs[0].chain.tipHex) && devs.every((d) => !d.sync.queue.length)) { await tick(100); return; }
  }
}

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }

console.log('LUMEN — testes da sincronização por relays Nostr (relay simulado)');

await test('evento assinado conforme NIP-01 / BIP-340 e aceito pelo relay', async () => {
  const sk = new Uint8Array(32); sk[31] = 3;
  const ev = await makeEvent(sk, KIND_BLOCK, [['t', 'x']], 'abc', 1700000000);
  assert.equal(ev.pubkey, 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9');
  assert.ok(globalThis.nobleSchnorr.schnorr.verify(fromHex(ev.sig), fromHex(ev.id), fromHex(ev.pubkey)));
});

await test('estado de sincronização exige evidência recente da ponta exata e cai ao desligar', async () => {
  const relay = new FakeRelay();
  const d = await device('evidência', relay);
  const tip = d.chain.tip;
  const signedAt = Math.floor(Date.now() / 1000);
  const expires = signedAt * 1000 + INTERNET_EVIDENCE_MS;
  const bytes = Buffer.from(tip.bytes).toString('base64');
  const tags = [['t', d.sync.tag], ['x', tip.hex]];
  const peer = new Uint8Array(32).fill(7);
  for (const limit of [RADIO_EVIDENCE_MS, INTERNET_EVIDENCE_MS]) {
    const evidence = { hex: tip.hex, height: tip.height, expires: signedAt * 1000 + limit };
    assert.ok(freshTipMatches(d.chain, evidence, evidence.expires - 1));
    assert.equal(freshTipMatches(d.chain, evidence, evidence.expires), false);
    assert.equal(freshTipMatches(d.chain, { ...evidence, height: tip.height + 1 }, evidence.expires - 1), false);
    assert.equal(freshTipMatches(d.chain, { ...evidence, hex: 'f'.repeat(64) }, evidence.expires - 1), false);
  }
  d.sync.start();
  try {
    assert.ok(await waitFor(() => d.sync.synced)); // EOSE sozinho não comprova sincronização.
    assert.equal(d.sync.hasSyncedRelay, false);
    assert.equal(d.sync.verifiedTip, null);
    const conn = [...d.sync.conns.values()][0];
    const deliver = event => d.sync._onMessage(conn, JSON.stringify(['EVENT', 'blokun', event]));
    const signed = await makeEvent(peer, KIND_BLOCK, tags, bytes, signedAt);
    const stale = await makeEvent(peer, KIND_BLOCK, tags, bytes, signedAt - INTERNET_EVIDENCE_MS / 1000 - 1);
    const own = await makeEvent(d.sync.sk, KIND_BLOCK, tags, bytes, signedAt);
    const otherBytes = await makeEvent(peer, KIND_BLOCK, tags, 'AA==', signedAt);
    for (const ignored of [stale, own, otherBytes, { ...signed, sig: '0'.repeat(128) }]) await deliver(ignored);
    assert.equal(d.sync.verifiedTip, null);
    await deliver(signed);
    assert.deepEqual(d.sync.verifiedTip, { hex: tip.hex, height: tip.height, expires });
    assert.equal(d.sync.hasSyncedRelay, true);
    await d.sync._onMessage(conn, JSON.stringify(['CLOSED', 'blokun', 'assinatura de histórico encerrada']));
    assert.equal(d.sync.hasSyncedRelay, false);
    d.sync.stop();
    await deliver(signed);
    assert.equal(relay.clients.size, 0);
    assert.equal(d.sync.connected, 0);
    assert.equal(d.sync.verifiedTip, null);
  } finally { d.sync.destroy(); }
});

const relay = new FakeRelay();
const A = await device('A', relay), B = await device('B', relay, 5), C = await device('C', relay, 9);

await test('blocos minerados se espalham pela internet automaticamente', async () => {
  for (const d of [A, B, C]) d.sync.start();
  await tick(20);
  await mine(A, 5);
  await waitFor(() => B.chain.tipHex === A.chain.tipHex && C.chain.tipHex === A.chain.tipHex);
  assert.equal(B.chain.height, 5); assert.equal(C.chain.tipHex, A.chain.tipHex);
});

await test('pagamento publicado chega à mempool dos outros', async () => {
  const [to] = await B.wallet.receiveAddresses(B.chain, 1);
  const { bytes, txidHex } = await A.wallet.pay(A.chain, to, 10 * COIN, 1000);
  await A.chain.addTx(bytes);
  assert.ok(await waitFor(() => B.chain.mempool.has(txidHex) && C.chain.mempool.has(txidHex)));
  await mine(C, 1);
  assert.ok(await waitFor(() => B.chain.txLoc.has(txidHex)), 'confirmado no bloco minerado por C');
});

await test('um pagamento passa à frente dos blocos e conta o aceite de um segundo relay', async () => {
  const refusal = new FakeRelay();
  const acceptance = new FakeRelay();
  const kinds = [];
  const ro = refusal.handle.bind(refusal), ao = acceptance.handle.bind(acceptance);
  let refused = false;
  refusal.handle = (ws, msg) => {
    if (msg[0] === 'EVENT' && msg[1].kind === KIND_TX) {
      refused = true;
      ws._recv(['OK', msg[1].id, false, 'blocked: política do relay']);
      return;
    }
    return ro(ws, msg);
  };
  acceptance.handle = async (ws, msg) => {
    if (msg[0] === 'EVENT') {
      kinds.push(msg[1].kind);
      if (msg[1].kind === KIND_TX) await tick(40);
    }
    return ao(ws, msg);
  };
  const d = await device('priority', acceptance);
  await mine(d, 10);
  const { bytes, txidHex } = await d.wallet.pay(d.chain, await B.wallet.newAddress(), COIN);
  d.sync.destroy();
  const relays = ['wss://refusa', 'wss://aceita'];
  const sockets = new Map([[relays[0], fakeWebSocket(refusal)], [relays[1], fakeWebSocket(acceptance)]]);
  const socket = function (url) { const Socket = sockets.get(url); return new Socket(url); };
  d.sync = new NostrSync(d.chain, { relays, WebSocketImpl: socket, store: kv(), gapMs: 80 });
  d.sync.start();
  try {
    assert.ok(await waitFor(() => d.sync.queue.length > 5));
    assert.equal((await d.chain.addTx(bytes)).status, 'aceita');
    assert.ok(await waitFor(() => d.sync.published.has(txidHex), 2500));
    assert.ok(refused);
    assert.ok(kinds.indexOf(KIND_TX) >= 0 && kinds.indexOf(KIND_TX) < 4);
  } finally { d.sync.destroy(); }
});

// Achado de 27/12/2026: servidor novo reenviava 200 blocos públicos, e o bloco recém-minerado saiu mais de 2 min depois.
await test('bloco recém-minerado sai na frente da fila, em ordem, e antes de pagamentos', async () => {
  const relay = new FakeRelay(), d = await device('frente', relay); await mine(d, 40); d.sync.destroy();
  const { bytes, txidHex } = await d.wallet.pay(d.chain, await B.wallet.newAddress(), COIN), ordem = [], h0 = relay.handle.bind(relay);
  relay.handle = (ws, m) => { if (m[0] === 'EVENT') ordem.push(m[1].tags.find((t) => t[0] === 'x')[1]); return h0(ws, m); };
  d.sync = new NostrSync(d.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(relay), store: kv(), gapMs: 60 }); d.sync.start();
  try {
    assert.ok(await waitFor(() => ordem.length >= 2)); assert.ok(d.sync.queue.length > 20, 'fila cheia de blocos antigos');
    // conta desde que o bloco nasce: minerar demora mais em computador lento, e nesse tempo a fila antiga continua andando
    await mine(d, 1); const nasceu = ordem.length, n1 = d.chain.best[41]; await mine(d, 1); const nasceu2 = ordem.length, n2 = d.chain.best[42]; assert.equal((await d.chain.addTx(bytes)).status, 'aceita');
    assert.ok(await waitFor(() => ordem.includes(txidHex) && ordem.includes(n2)));
    assert.ok(ordem.indexOf(n1) <= nasceu + 2, `saiu na posição ${ordem.indexOf(n1)}, nasceu na ${nasceu}`); assert.ok(ordem.indexOf(n2) > ordem.indexOf(n1) && ordem.indexOf(n2) <= nasceu2 + 2, `o segundo saiu na posição ${ordem.indexOf(n2)}, nasceu na ${nasceu2}`); assert.ok(ordem.indexOf(txidHex) > ordem.indexOf(n2));
    assert.ok(await waitFor(() => new Set(ordem).size === 43, 20_000), 'os antigos também chegam'); assert.equal(ordem.length, 43, 'nenhum repetido');
  } finally { d.sync.destroy(); }
});

await test('bloco novo recusado por limite de taxa é o primeiro a tentar de novo', async () => {
  const relay = new FakeRelay(), d = await device('limite', relay); await mine(d, 30); d.sync.destroy(); let alvo = null, vezes = 0; const depois = [], h0 = relay.handle.bind(relay);
  relay.handle = (ws, m) => { if (m[0] === 'EVENT') { const x = m[1].tags.find((t) => t[0] === 'x')[1]; if (x === alvo) { if (!vezes++) { ws._recv(['OK', m[1].id, false, 'rate-limited: devagar']); return; } } if (vezes === 1 && x !== alvo) depois.push(x); } return h0(ws, m); };
  d.sync = new NostrSync(d.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(relay), store: kv(), gapMs: 500 }); d.sync.start();
  try {
    d.now += 60; const tip = d.chain.tipHex; const off = d.chain.onChange((e) => { if (e.type === 'block' && e.hex !== tip) alvo ??= e.hex; }); await mine(d, 1); off?.();
    assert.ok(await waitFor(() => d.sync.published.has(alvo), 25_000)); assert.ok(d.sync.queue.length > 0, 'passou na frente dos que ainda esperam'); assert.ok(depois.length < 29);
  } finally { d.sync.destroy(); }
});

await test('blocos da cópia pública não são reenviados; só o que é novo sai', async () => {
  const relay = new FakeRelay(), d = await device('copia', relay); await mine(d, 25); d.sync.destroy(); const ordem = [], h0 = relay.handle.bind(relay);
  relay.handle = (ws, m) => { if (m[0] === 'EVENT') ordem.push(m[1].tags.find((t) => t[0] === 'x')[1]); return h0(ws, m); };
  d.sync = new NostrSync(d.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(relay), store: kv(), gapMs: 5 }); d.sync.jaPublicos(d.chain.best.slice(1, 24)); d.sync.start();
  try { await mine(d, 1); assert.ok(await waitFor(() => ordem.length >= 3)); await tick(300); assert.deepEqual(new Set(ordem), new Set(d.chain.best.slice(24, 27))); assert.equal(ordem.length, 3); } finally { d.sync.destroy(); }
});

await test('aparelho que ficou offline minera sozinho e reconcilia ao voltar', async () => {
  C.sync.stop();
  await mine(C, 4); await mine(A, 2);
  await waitFor(() => B.chain.tipHex === A.chain.tipHex && !A.sync.queue.length);
  assert.notEqual(C.chain.tipHex, A.chain.tipHex);
  C.sync.start();
  await waitFor(() => A.chain.tipHex === C.chain.tipHex && B.chain.tipHex === C.chain.tipHex);
  assert.equal(A.chain.tipHex, C.chain.tipHex);
  assert.equal(B.chain.tipHex, C.chain.tipHex);
  console.log(`      convergiram na altura ${A.chain.height} (galho de C, mais pesado)`);
});

await test('aparelho novo recupera blocos por altura ou pelo hash do pai com uma consulta temporária', async () => {
  const orig = relay.handle.bind(relay);
  for (const heightLookup of [true, false]) {
    const D = await device('D', relay, 3);
    let closed = 0, byHeight = 0, byHash = 0, paymentKinds;
    relay.handle = (ws, msg) => {
      if (msg[0] === 'REQ') {
        if (msg[1] === 'blokun') { msg[2].limit = 2; paymentKinds = msg[3]?.kinds; }
        else if (ws.subs.size >= 2 && !ws.subs.has(msg[1])) {
          ws._recv(['CLOSED', msg[1], 'rate-limited: número de consultas']);
          return;
        }
        if (msg[2]['#h']) {
          byHeight++;
          if (!heightLookup) msg[2]['#h'] = ['999999'];
        }
        if (msg[2]['#x']) byHash++;
      }
      if (msg[0] === 'CLOSE' && ws.subs.has(msg[1])) closed++;
      return orig(ws, msg);
    };
    try {
      D.sync.start();
      assert.ok(await waitFor(() => D.chain.tipHex === A.chain.tipHex, 5000));
      assert.ok(await waitFor(() => closed > 0));
      assert.deepEqual(paymentKinds, [KIND_TX]);
      assert.ok(byHeight > 0);
      if (!heightLookup) assert.ok(byHash > 0);
    } finally { relay.handle = orig; D.sync.destroy(); }
  }
});

await test('uma resposta vazia por altura é repetida sem esperar pelo reparo periódico', async () => {
  const D = await device('retry-height', relay);
  D.sync.heightRetryDelay = 40;
  const orig = relay.handle.bind(relay);
  let attempts = 0;
  relay.handle = (ws, msg) => {
    if (msg[0] === 'REQ') {
      const filter = msg[2];
      if (msg[1] === 'blokun') filter.limit = 1;
      if (filter['#x']) filter['#x'] = ['indisponível no relay'];
      if (filter['#h'] && ++attempts === 1) filter['#h'] = ['999999'];
    }
    return orig(ws, msg);
  };
  try {
    D.sync.start();
    assert.ok(await waitFor(() => D.chain.tipHex === A.chain.tipHex, 3000));
    assert.ok(attempts >= 2);
  } finally { relay.handle = orig; D.sync.destroy(); }
});

await test('relay mentiroso não engana: bloco adulterado é recusado', async () => {
  const E = await device('E', relay, 1);
  const tip = A.chain.tip;
  const bad = tip.bytes.slice(); bad[bad.length - 1] ^= 1; // muda o último byte (saída da coinbase)
  const ev = await makeEvent(new Uint8Array(32).fill(7), KIND_BLOCK, [['t', E.sync.tag], ['x', 'f'.repeat(64)]], Buffer.from(bad).toString('base64'));
  relay.events.push(ev);
  E.sync.start();
  await waitFor(() => E.chain.tipHex === A.chain.tipHex);
  assert.equal(E.chain.tipHex, A.chain.tipHex, 'ignorou o falso e ficou com a cadeia verdadeira');
});

await test('relay com limite de taxa recusa blocos: o app reenvia e ninguém fica travado', async () => {
  const r2 = new FakeRelay();
  let n = 0;
  const orig = r2.handle.bind(r2);
  r2.handle = (ws, msg) => {
    if (msg[0] === 'EVENT' && ++n % 3 === 0) { ws._recv(['OK', msg[1].id, false, 'rate-limited: devagar']); return; }
    return orig(ws, msg);
  };
  const M = await device('M', r2);
  M.sync = new NostrSync(M.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(r2), store: kv(), gapMs: 2, repairMs: 200, okTimeoutMs: 300 });
  M.sync.start(); await tick(20);
  await mine(M, 9); // 3 dos 9 blocos são recusados na primeira tentativa
  const N = await device('N', r2, 2);
  N.sync = new NostrSync(N.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(r2), store: kv(), gapMs: 2, repairMs: 200, okTimeoutMs: 300 });
  N.sync.start();
  assert.ok(await waitFor(() => N.chain.tipHex === M.chain.tipHex, 60000), `N parou na altura ${N.chain.height} de ${M.chain.height}`);
  // Receiving a block and processing the publisher's OK are separate async events.
  // Keep the exact count assertion, but wait for the actual acknowledgement state.
  assert.ok(await waitFor(() => M.sync.stats.published >= 9, 30000), `relay confirmou apenas ${M.sync.stats.published} de 9 publicações`);
  assert.equal(M.sync.stats.published, 9, 'só conta como publicado o que o relay confirmou');
  for (const hex of M.chain.best.slice(1)) {
    assert.ok(M.sync.published.has(hex), 'cada bloco precisa de confirmação de publicação');
  }
  M.sync.destroy(); N.sync.destroy();
});

await test('reconexão de quem já tem cadeia pede só a janela recente (cota do relay) e mesmo assim alcança a ponta', async () => {
  const now = Math.floor(Date.now() / 1000);
  const NET2 = { ...NET, genesisTime: now - 3 * 86400 };
  const P = { now: NET2.genesisTime + 60 };
  P.chain = await new Chain(memoryChainStore(), { net: NET2, clock: () => P.now }).init();
  P.wallet = new KeyWallet(memoryKeyStore()); await P.wallet.createNew();
  const r = new FakeRelay();
  const sk = new Uint8Array(32); sk[31] = 9;
  for (let k = 0; k < 80; k++) {
    P.now += 1800;
    const tpl = await P.chain.template(await P.wallet.minerAddress());
    const hb = tpl.headerBytes.slice();
    for (let nonce = 0; ; nonce++) {
      hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), tpl.target)) {
        const bytes = encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs);
        assert.equal((await P.chain.addBlock(bytes)).status, 'aceito');
        const { toBase64 } = await import('../src/core/bytes.js');
        // publicado na hora do bloco, como na rede de verdade
        r.events.push(await makeEvent(sk, KIND_BLOCK, [['t', P.chain.net.id ? 'blokun-' + P.chain.net.id : 'x'], ['x', P.chain.tipHex], ['h', String(P.chain.height)]], toBase64(bytes), tpl.header.time));
        break;
      }
    }
  }
  // a etiqueta 't' que o NostrSync usa
  const probe = new NostrSync(P.chain, { relays: [], WebSocketImpl: fakeWebSocket(r), store: kv() });
  for (const ev of r.events) ev.tags[0][1] = probe.tag;
  const { toBase64 } = await import('../src/core/bytes.js');
  r.events = await Promise.all(r.events.map((ev) => makeEvent(sk, ev.kind, ev.tags, ev.content, ev.created_at)));
  // Só os eventos originais contam na medição: Q também republica os blocos que tem no mesmo relay falso
  // (com horário atual), e contar esses eventos tornava o teste instável.
  const originais = [...r.events];
  // Q já tem os 40 primeiros blocos e reconecta
  const Q = { now: P.now };
  Q.chain = await new Chain(memoryChainStore(), { net: NET2, clock: () => Q.now }).init();
  for (let h = 1; h <= 40; h++) assert.equal((await Q.chain.addBlock(P.chain.entryAt(h).bytes)).status, 'aceito');
  const reqs = [];
  const orig = r.handle.bind(r);
  let enviados = 0;
  r.handle = (ws, msg) => { if (msg[0] === 'REQ' && msg[1] === 'blokun') reqs.push(msg[2]); return orig(ws, msg); };
  const origRecv = fakeWebSocket(r);
  Q.sync = new NostrSync(Q.chain, { relays: ['wss://falso'], WebSocketImpl: origRecv, store: kv(), gapMs: 2 });
  Q.sync.start();
  assert.ok(await waitFor(() => Q.chain.tipHex === P.chain.tipHex, 30000), `Q parou na altura ${Q.chain.height} de ${P.chain.height}`);
  assert.ok(reqs.length >= 1 && Number.isSafeInteger(reqs[0].since), 'a primeira assinatura de quem já tem cadeia leva since');
  assert.equal(reqs[0].since, Q.chain.entryAt(40).header.time - 6 * 3600);
  const lidos = originais.filter((ev) => r.match(reqs[0], ev)).length;
  assert.ok(lidos < 80, `leu ${lidos} de 80 blocos`);
  // aparelho novo (sem cadeia) continua pedindo tudo
  const Z = { now: P.now };
  Z.chain = await new Chain(memoryChainStore(), { net: NET2, clock: () => Z.now }).init();
  reqs.length = 0;
  Z.sync = new NostrSync(Z.chain, { relays: ['wss://falso'], WebSocketImpl: fakeWebSocket(r), store: kv(), gapMs: 2 });
  Z.sync.start();
  assert.ok(await waitFor(() => Z.chain.tipHex === P.chain.tipHex, 30000), `Z parou na altura ${Z.chain.height}`);
  assert.equal(reqs[0].since, undefined, 'aparelho sem cadeia pede o histórico recente completo');
  Q.sync.destroy(); Z.sync.destroy(); void enviados;
});

for (const d of [A, B, C]) d.sync.destroy();
console.log(`\n${passed} testes passaram.`);
process.exit(0);
