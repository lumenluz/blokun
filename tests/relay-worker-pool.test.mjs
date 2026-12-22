// Relay da Cloudflare (relay/dist/worker.js, o arquivo publicado) com POOL=1: confere o Argon2id das
// partes como o servidor próprio. Sem POOL, continua recusando partes (plano gratuito).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, targetToCompact, hashMeetsTarget, powHash } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { toHex, toBase64 } from '../src/core/bytes.js';
import { extraDaParte, encodeParte } from '../src/pool/parte.js';
import { makeEvent } from '../src/transport/nostr.js';
import { readFileSync } from 'node:fs';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const publicado = new URL('../relay/dist/worker.js', import.meta.url), guardado = readFileSync(publicado, 'utf8');
execFileSync(process.execPath, ['build.mjs'], { cwd: new URL('../relay/', import.meta.url) });
assert.equal(guardado, readFileSync(publicado, 'utf8'), 'relay/dist/worker.js está desatualizado: rode node relay/build.mjs e inclua o arquivo no PR');
const { Relay } = await import('../relay/dist/worker.js');
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const POW = { pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 } };
const bitsRede = targetToCompact(1n << 236n);

function relayEmMemoria(env) {
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const relay = new Relay({ storage: { sql }, acceptWebSocket() {}, getWebSockets: () => [] }, env);
  const respostas = new Map();
  let att = { ip: '1.2.3.4', subs: {} };
  const ws = { send: (m) => { const d = JSON.parse(m); if (d[0] === 'OK') respostas.set(d[1], d); }, serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att };
  return { relay, ws, respostas };
}

async function parte(alvo, valida, k) {
  const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('lista'), bits: targetToCompact(alvo), tios: [] };
  const coinbase = encodeTx({ coinbase: { height: 1, extra: await extraDaParte(meta) }, outputs: [{ value: 50n * 100_000_000n, type: 1, addr: h32('a') }] });
  const merkle = await sha256(coinbase);
  for (let n = k; ; n++) {
    const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
    const cab = encodeHeader({ prev: h32('p'), merkle, time: 1_800_000_000, bits: bitsRede, nonce });
    if (hashMeetsTarget(await powHash(cab, POW), alvo) === valida) return { bytes: encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }), x: toHex(await sha256(cab)) };
  }
}

async function enviar(r, p) {
  const ev = await makeEvent(h32('sk'), 4749, [['t', 'blokun-1'], ['x', p.x], ['h', '0']], toBase64(p.bytes));
  await r.relay.webSocketMessage(r.ws, JSON.stringify(['EVENT', ev]));
  return r.respostas.get(ev.id);
}

const comPool = relayEmMemoria({ POOL: '1' });
const boa = await parte(1n << 252n, true, 0);
const t0 = performance.now();
const r1 = await enviar(comPool, boa);
const ms = performance.now() - t0;
assert.equal(r1[2], true, 'parte com prova válida é guardada: ' + r1[3]);
const r2 = await enviar(comPool, await parte(1n << 252n, false, 1000));
assert.equal(r2[2], false); assert.match(r2[3], /prova de trabalho/);
const r3 = await enviar(comPool, await parte((1n << 236n) * 2_000_000n, true, 2000));
assert.equal(r3[2], false); assert.match(r3[3], /fácil demais/);
console.log(`✓ relay da Cloudflare com POOL=1: guarda parte válida (${ms.toFixed(0)} ms com Argon2id em JS); recusa prova falsa e alvo fácil demais`);

const semPool = relayEmMemoria({});
const r4 = await enviar(semPool, boa);
assert.equal(r4[2], false); assert.match(r4[3], /blocked/);
console.log('✓ relay da Cloudflare sem POOL: continua recusando partes');

// O Worker publicado traz a trava da regra 2: o envelope sem selo passa pelo exame e a limpeza roda uma vez na partida
{
  const fazer = async (outputs, selo) => {
    const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('lista'), bits: targetToCompact(1n << 255n), tios: [] };
    const coinbase = encodeTx({ coinbase: { height: 1750, extra: await extraDaParte(meta) }, outputs }), merkle = await sha256(coinbase);
    for (let n = 0; ; n++) {
      const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
      const cab = encodeHeader({ prev: h32('p'), merkle, time: 1_800_000_000, bits: bitsRede, nonce });
      if (!hashMeetsTarget(await powHash(cab, POW), 1n << 255n)) continue;
      const r = relayEmMemoria({ POOL: '1' }), ev = await makeEvent(h32('sk'), 4749, [['t', 'blokun-1'], ['x', toHex(await sha256(cab))], ['h', '0'], ...(selo ? [['r', '2']] : [])], toBase64(encodeParte({ cabecalho: cab, coinbase, ramo: [], meta })));
      await r.relay.webSocketMessage(r.ws, JSON.stringify(['EVENT', ev]));
      return r.respostas.get(ev.id);
    }
  };
  const C = 100_000_000n, velha = [{ value: C, type: 1, addr: h32('taxa') }, { value: 49n * C - 4_893_387n, type: 1, addr: h32('a') }, { value: 4_893_387n, type: 1, addr: new Uint8Array(32) }];
  const nova = [{ value: C + 4_893_387n, type: 1, addr: h32('taxa') }, { value: 49n * C - 4_893_387n, type: 1, addr: h32('a') }];
  const v = await fazer(velha, false); assert.equal(v[2], false); assert.match(v[3], /regra antiga/);
  assert.equal((await fazer(nova, false))[2], true, 'regra 2 sem selo continua aceita'); assert.equal((await fazer(velha, true))[2], true, 'com selo, quem confere são os aparelhos');
  assert.equal(relayEmMemoria({ POOL: '1' }).relay.sql.exec("SELECT v FROM meta WHERE k = 'pool-regra-2'").toArray().length, 1);
  console.log('✓ relay da Cloudflare: recusa a parte da regra antiga, aceita a da regra 2 com ou sem selo');
}
