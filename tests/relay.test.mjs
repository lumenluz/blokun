// Blokun · relay: guarda bloco válido, recusa lixo, responde REQ por #t / #h / #x.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet } from '../src/core/keys.js';
import { NET } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { makeEvent } from '../src/transport/nostr.js';
import { toBase64, toHex } from '../src/core/bytes.js';
import { encodeTx, txidOf } from '../src/core/tx.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const dir = mkdtempSync(join(tmpdir(), 'relay-'));
const file = join(dir, 'relay.mjs');
writeFileSync(file, readFileSync(new URL('../relay/relay.js', import.meta.url), 'utf8').replace(/nobleSchnorr\./g, 'globalThis.nobleSchnorr.'));
const { Relay } = await import(file);

const db = new DatabaseSync(':memory:');
const sql = { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
const sockets = [];
const ctx = { storage: { sql }, acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets };
const relay = new Relay(ctx, {});
const ws = () => { let att = null; const out = []; const s = { out, send: (m) => out.push(JSON.parse(m)), serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att }; sockets.push(s); return s; };

const mem = () => { let d = null; return { load: () => d, save: (x) => { d = x; } }; };
const chain = await new Chain(memoryChainStore(), { clock: () => NET.genesisTime + 120 }).init();
const wallet = new KeyWallet(mem()); await wallet.createNew();
const tpl = await chain.template(await wallet.minerAddress());
const hb = tpl.headerBytes.slice();
let block;
for (let n = 0; ; n++) {
  hb[77] = n >>> 24; hb[78] = (n >>> 16) & 255; hb[79] = (n >>> 8) & 255; hb[80] = n & 255;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', hb));
  if (hashMeetsTarget(h, tpl.target)) { block = { bytes: encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs), hex: toHex(h) }; break; }
}
const sk = crypto.getRandomValues(new Uint8Array(32));
const good = await makeEvent(sk, 4747, [['t', NET.id], ['x', block.hex], ['h', '1']], toBase64(block.bytes));
const a = ws(), b = ws();
await relay.webSocketMessage(b, JSON.stringify(['REQ', 'live', { kinds: [4747], '#t': [NET.id] }]));
await relay.webSocketMessage(a, JSON.stringify(['EVENT', good]));
assert.deepEqual(a.out.at(-1).slice(0, 3), ['OK', good.id, true]);
assert.ok(b.out.some((m) => m[0] === 'EVENT' && m[2].id === good.id), 'quem está assinando recebe ao vivo');

const tampered = { ...good, content: good.content.slice(0, -4) + 'AAAA' };
await relay.webSocketMessage(a, JSON.stringify(['EVENT', tampered]));
assert.equal(a.out.at(-1)[2], false);
const noPow = await makeEvent(sk, 4747, [['t', NET.id], ['x', '0'.repeat(64)]], toBase64(new Uint8Array(120)));
await relay.webSocketMessage(a, JSON.stringify(['EVENT', noPow]));
assert.equal(a.out.at(-1)[2], false);
const other = await makeEvent(sk, 1, [['t', NET.id]], 'oi');
await relay.webSocketMessage(a, JSON.stringify(['EVENT', other]));
assert.equal(a.out.at(-1)[2], false);

// o mesmo bloco republicado por outro aparelho (outra chave) não vira segunda linha nem é repassado de novo
const sk2 = crypto.getRandomValues(new Uint8Array(32));
const again = await makeEvent(sk2, 4747, [['t', NET.id], ['x', block.hex], ['h', '1']], toBase64(block.bytes));
const before = b.out.length;
await relay.webSocketMessage(a, JSON.stringify(['EVENT', again]));
assert.deepEqual(a.out.at(-1).slice(0, 4), ['OK', again.id, true, 'duplicate: já guardado']);
assert.equal(b.out.length, before, 'cópia não é repassada');
for (const f of [{ kinds: [4747], '#t': [NET.id] }, { kinds: [4747], '#h': ['1'] }, { kinds: [4747], '#x': [block.hex] }]) {
  const c = ws();
  await relay.webSocketMessage(c, JSON.stringify(['REQ', 's', f]));
  assert.equal(c.out.filter((m) => m[0] === 'EVENT').length, 1, JSON.stringify(f));
  assert.equal(c.out.at(-1)[0], 'EOSE');
}
// pagamento: formato e id conferidos; limite por IP
const tx = { coinbase: null, inputs: [{ prevTxid: crypto.getRandomValues(new Uint8Array(32)), prevIndex: 0, sig: crypto.getRandomValues(new Uint8Array(1120)) }], outputs: [{ value: 5, addr: new Uint8Array(32) }] };
const txid = toHex(await txidOf(tx));
const goodTx = await makeEvent(sk, 4748, [['t', NET.id], ['x', txid]], toBase64(encodeTx(tx)));
await relay.webSocketMessage(a, JSON.stringify(['EVENT', goodTx]));
assert.deepEqual(a.out.at(-1).slice(0, 3), ['OK', goodTx.id, true], JSON.stringify(a.out.at(-1)));
const wrongId = await makeEvent(sk, 4748, [['t', NET.id], ['x', '1'.repeat(64)]], toBase64(encodeTx(tx)));
await relay.webSocketMessage(a, JSON.stringify(['EVENT', wrongId]));
assert.equal(a.out.at(-1)[2], false);
const spam = ws(); spam.serializeAttachment({ subs: {}, ip: '9.9.9.9' });
let limited = 0;
for (let i = 0; i < 70; i++) { await relay.webSocketMessage(spam, JSON.stringify(['EVENT', { ...wrongId, kind: 4748 }])); if (String(spam.out.at(-1)[3]).startsWith('rate-limited')) limited++; }
assert.ok(limited >= 9, `limite por IP: ${limited}`);
console.log('✓ relay: guarda bloco válido (uma cópia por bloco), recusa adulterado/id falso/outro tipo, responde por #t, #h e #x e repassa ao vivo; confere formato e id de pagamento; limita por IP');

// partes da pool (kind 4749): recusadas no relay da Cloudflare, aceitas só no relay próprio (POOL=1)
{
  const parteBytes = new Uint8Array(200); parteBytes[0] = 1; parteBytes.set(crypto.getRandomValues(new Uint8Array(81)), 1);
  const xParte = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', parteBytes.subarray(1, 82))));
  const evParte = await makeEvent(sk, 4749, [['t', NET.id], ['x', xParte], ['h', '7']], toBase64(parteBytes));
  const c1 = ws(); c1.serializeAttachment({ subs: {}, ip: '1.1.1.1' });
  await relay.webSocketMessage(c1, JSON.stringify(['EVENT', evParte]));
  assert.equal(c1.out.at(-1)[2], false, 'relay comum recusa parte da pool');
  const relayPool = new Relay(ctx, { POOL: '1' });
  const c2 = ws(); c2.serializeAttachment({ subs: {}, ip: '2.2.2.2' });
  const sub = ws(); sub.serializeAttachment({ subs: {}, ip: '3.3.3.3' });
  await relayPool.webSocketMessage(sub, JSON.stringify(['REQ', 'pool', { kinds: [4749], '#t': [NET.id] }]));
  await relayPool.webSocketMessage(c2, JSON.stringify(['EVENT', evParte]));
  assert.deepEqual(c2.out.at(-1).slice(0, 3), ['OK', evParte.id, true]);
  assert.ok(sub.out.some((m) => m[0] === 'EVENT' && m[2].id === evParte.id), 'parte repassada ao vivo');
  const falsa = await makeEvent(sk, 4749, [['t', NET.id], ['x', '2'.repeat(64)], ['h', '7']], toBase64(parteBytes));
  await relayPool.webSocketMessage(c2, JSON.stringify(['EVENT', falsa]));
  assert.equal(c2.out.at(-1)[2], false, 'hash da parte conferido');
  console.log('✓ relay: partes da pool só no relay próprio, com hash conferido e repasse ao vivo');
}
{
  const lista = new Uint8Array(2 + 33 * 2); lista[0] = 1; lista[1] = 2; lista[2] = 1; lista[35] = 1; lista.set(crypto.getRandomValues(new Uint8Array(32)), 3); lista.set(crypto.getRandomValues(new Uint8Array(32)), 36);
  const raiz = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', lista)));
  const ev = await makeEvent(sk, 4750, [['t', NET.id], ['x', raiz]], toBase64(lista));
  const relayPool = new Relay(ctx, { POOL: '1' });
  const c = ws(); c.serializeAttachment({ subs: {}, ip: '4.4.4.4' });
  await relayPool.webSocketMessage(c, JSON.stringify(['EVENT', ev]));
  assert.deepEqual(c.out.at(-1).slice(0, 3), ['OK', ev.id, true]);
  const c2 = ws(); c2.serializeAttachment({ subs: {}, ip: '5.5.5.5' });
  await relay.webSocketMessage(c2, JSON.stringify(['EVENT', ev]));
  assert.equal(c2.out.at(-1)[2], false, 'relay comum recusa lista da pool');
  // tipo de endereço que a rede não conhece: ninguém consegue montar um bloco que pague essa lista
  for (const tipo of [0, 3, 77, 255]) for (const pos of [2, 35]) {
    const ruim = lista.slice(); ruim[pos] = tipo;
    const er = await makeEvent(sk, 4750, [['t', NET.id], ['x', toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', ruim)))]], toBase64(ruim));
    const cr = ws(); cr.serializeAttachment({ subs: {}, ip: `6.6.${tipo}.${pos}` });
    await relayPool.webSocketMessage(cr, JSON.stringify(['EVENT', er]));
    assert.deepEqual(cr.out.at(-1), ['OK', er.id, false, 'invalid: tipo de endereço'], `tipo ${tipo} na posição ${pos}`);
  }
  console.log('✓ relay: listas de endereços da pool só no relay próprio, raiz conferida');
}
