// O relay publicado (relay/dist/worker.js) guarda para sempre a prova de quem achou cada bloco da pool, numa tabela
// própria. As partes comuns continuam saindo do histórico como antes. Rode com: node tests/relay-achadores.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { encodeTx } from '../src/core/tx.js';
import { encodeBlock, decodeHeader, encodeHeader, targetToCompact } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { fromBase64, toHex, toBase64 } from '../src/core/bytes.js';
import { decodeMeta, encodeParte, extraDaParte, hashMeta } from '../src/pool/parte.js';
import { makeEvent } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const publicado = new URL('../relay/dist/worker.js', import.meta.url), guardado = readFileSync(publicado, 'utf8');
execFileSync(process.execPath, ['build.mjs'], { cwd: new URL('../relay/', import.meta.url) });
assert.equal(guardado, readFileSync(publicado, 'utf8'), 'relay/dist/worker.js está desatualizado: rode node relay/build.mjs');
const { Relay } = await import('../relay/dist/worker.js');
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const REDE = 'blokun-1', bits = targetToCompact(1n << 250n), SK = h32('sk'), KIND = 4752;
let ok = 0; const t = async (nome, fn) => { await fn(); ok++; console.log('  ✓ ' + nome); };

function abrir(db = new DatabaseSync(':memory:'), env = { POOL: '1' }) {
  const sql = { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const relay = new Relay({ storage: { sql }, acceptWebSocket() {}, getWebSockets: () => [] }, env);
  relay.verificarParte = null; // a prova de trabalho das partes tem o teste dela (relay-worker-pool)
  let att = { ip: '1.2.3.4', subs: {} }, saida = [], n = 0;
  const ws = { send: (m) => saida.push(JSON.parse(m)), serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att };
  relay.rate.limit = 1e9; relay.rate.take = () => true;
  const falar = async (m) => { saida = []; await relay.webSocketMessage(ws, JSON.stringify(m)); return saida; };
  return { db, sql, relay, pedir: async (f) => { const id = 'q' + n++, s = await falar(['REQ', id, f]); await relay.webSocketMessage(ws, JSON.stringify(['CLOSE', id])); assert.equal(s.at(-1)[0], 'EOSE'); return s.filter((x) => x[0] === 'EVENT').map((x) => x[2]); },
    enviar: async (kind, x, h, bytes) => (await falar(['EVENT', await makeEvent(SK, kind, [['t', REDE], ['x', x], ['h', String(h)]], toBase64(bytes))])).find((m) => m[0] === 'OK') };
}
/** Uma parte que também é bloco. extraTx: transações além da coinbase, para o ramo de Merkle não ser vazio. */
async function achado(n, minerador = 'ana', { sinal = false } = {}) {
  const meta = { anterior: h32('ant' + n), altura: n, raiz: h32(minerador), bits, tios: n % 3 ? [h32('tio' + n)] : [] };
  const coinbase = encodeTx({ coinbase: { height: n, extra: await extraDaParte(meta, sinal) }, outputs: [{ value: 5_000_000_000n, type: sinal ? 5 : 1, addr: h32('x' + n) }] });
  const cab = encodeHeader({ prev: h32('p' + n), merkle: await sha256(coinbase), time: 1_790_000_000 + n, bits, nonce: h32('n' + n).slice(0, 8) });
  return { n, meta, x: toHex(await sha256(cab)), cab, coinbase, parte: encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }), bloco: encodeBlock(decodeHeader(cab), [coinbase]) };
}
const conferir = async (evs, a) => {
  assert.equal(evs.length, 1, 'prova do bloco ' + a.n); const e = evs[0], b = fromBase64(e.content);
  assert.equal(e.tags.find((g) => g[0] === 'x')[1], a.x); assert.equal(e.tags.find((g) => g[0] === 'h')[1], String(a.n));
  assert.equal(toHex(await sha256(b)), toHex(await hashMeta(a.meta))); assert.equal(toHex(decodeMeta(b).raiz), toHex(a.meta.raiz));
};
const prova = (r, x) => r.pedir({ kinds: [KIND], '#t': [REDE], '#x': [x] });

await t('guarda a prova chegando a parte antes do bloco, ou o bloco antes da parte, com e sem o sinal da Raiz', async () => {
  const r = abrir();
  for (const [n, sinal] of [[1, false], [2, false], [3, true], [4, true]]) {
    const a = await achado(n, 'ana', { sinal }), passos = [() => r.enviar(4749, a.x, n, a.parte), () => r.enviar(4747, a.x, n, a.bloco)];
    if (n % 2) passos.reverse();
    for (const p of passos) { const m = await p(); assert.equal(m[2], true, m[3]); }
    await conferir(await prova(r, a.x), a);
  }
});
await t('a prova fica depois que a parte sai do histórico, e as partes comuns saem como antes', async () => {
  const r = abrir(), a = await achado(10);
  await r.enviar(4749, a.x, 10, a.parte); await r.enviar(4747, a.x, 10, a.bloco);
  for (let n = 11; n < 31; n++) { const p = await achado(n); await r.enviar(4749, p.x, n, p.parte); }
  r.sql.exec('UPDATE events SET created_at = 1 WHERE x = ?', a.x); r.relay.trimKind(4749, 5);
  assert.equal((await r.pedir({ kinds: [4749], '#t': [REDE] })).length, 5); assert.equal((await r.pedir({ kinds: [4749], '#x': [a.x] })).length, 0);
  await conferir(await prova(r, a.x), a);
});
await t('parte que não virou bloco não ocupa a gaveta', async () => {
  const r = abrir(), a = await achado(40); await r.enviar(4749, a.x, 40, a.parte); assert.equal((await prova(r, a.x)).length, 0);
});
await t('parte falsa com o cabeçalho do bloco não toma a peça, nem impede a verdadeira de provar', async () => {
  for (const blocoAntes of [true, false]) {
    const r = abrir(), a = await achado(50), roubo = { ...a.meta, raiz: h32('ladrão') };
    const falsas = [encodeParte({ cabecalho: a.cab, coinbase: a.coinbase, ramo: [], meta: roubo }),
      encodeParte({ cabecalho: a.cab, coinbase: encodeTx({ coinbase: { height: 50, extra: await extraDaParte(roubo) }, outputs: [{ value: 1n, type: 1, addr: h32('l') }] }), ramo: [], meta: roubo })];
    if (blocoAntes) await r.enviar(4747, a.x, 50, a.bloco);
    for (const f of falsas) await r.enviar(4749, a.x, 50, f);
    assert.equal((await prova(r, a.x)).length, 0);
    await r.enviar(4749, a.x, 50, a.parte); // a verdadeira chega depois, como "já guardado"
    if (!blocoAntes) await r.enviar(4747, a.x, 50, a.bloco);
    await conferir(await prova(r, a.x), a);
  }
});
await t('na atualização, recolhe as provas que ainda estão no histórico, sem perder nenhuma e uma vez só', async () => {
  const db = new DatabaseSync(':memory:'), v = abrir(db), blocos = [];
  for (let n = 100; n < 260; n++) { const a = await achado(n, 'm' + n % 7); await v.enviar(4749, a.x, n, a.parte); if (n % 2) { await v.enviar(4747, a.x, n, a.bloco); blocos.push(a); } }
  db.exec('DROP TABLE achadores'); db.exec("DELETE FROM meta WHERE k LIKE 'achadores%'"); // banco da versão de hoje
  const r = abrir(db), fora = await achado(300); await r.enviar(4749, fora.x, 300, fora.parte);
  for (const a of blocos) await conferir(await prova(r, a.x), a);
  assert.equal(r.sql.exec('SELECT COUNT(*) n FROM achadores').toArray()[0].n, blocos.length);
  assert.equal(r.sql.exec("SELECT COUNT(*) n FROM meta WHERE k = 'achadores-v1'").toArray()[0].n, 1);
});
await t('lê a lista inteira em páginas, por altura, e só a rede pedida', async () => {
  const r = abrir(), alturas = [];
  for (let n = 1; n <= 30; n++) { const a = await achado(n); await r.enviar(4749, a.x, n, a.parte); await r.enviar(4747, a.x, n, a.bloco); }
  for (let d = 0; ;) { const e = await r.pedir({ kinds: [KIND], '#t': [REDE], '#d': [String(d)], limit: 7 }); if (!e.length) break; assert.ok(e.length <= 7); for (const x of e) alturas.push(d = Number(x.tags.find((g) => g[0] === 'h')[1])); }
  assert.deepEqual(alturas, Array.from({ length: 30 }, (_, i) => i + 1));
  assert.equal((await r.pedir({ kinds: [KIND], '#t': ['blokun-outra'] })).length, 0); assert.equal((await r.pedir({ kinds: [KIND] })).length, 0);
  for (const f of [{ '#x': [null, 7] }, { '#d': ['-1'] }, { '#d': ['x'] }, { limit: -5 }]) await r.pedir({ kinds: [KIND], '#t': [REDE], ...f });
});
await t('ninguém publica no tipo 4752, e o relay sem pool não responde por ele', async () => {
  const r = abrir(), a = await achado(60); assert.equal((await r.enviar(KIND, a.x, 60, a.parte))[2], false);
  assert.equal((await abrir(undefined, {}).pedir({ kinds: [KIND], '#t': [REDE] })).length, 0);
});
await t('clientes de hoje recebem o mesmo de antes: nenhum evento novo sem pedir o tipo 4752', async () => {
  const r = abrir(), a = await achado(70); await r.enviar(4749, a.x, 70, a.parte); await r.enviar(4747, a.x, 70, a.bloco);
  assert.deepEqual((await r.pedir({ '#t': [REDE] })).map((e) => e.kind).sort(), [4747, 4749]);
});
console.log(`relay-achadores: ${ok} testes ok`);
