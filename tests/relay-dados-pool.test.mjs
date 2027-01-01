// Dados públicos da pool em https://relay.blokun.org/pool.json, no Worker publicado (relay/dist/worker.js).
// Só leitura: não toca em blocos, partes nem pagamentos, e não mostra endereço de ninguém.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, targetToCompact, compactToTarget, workOf } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { toHex, toBase64, concatBytes, u16be } from '../src/core/bytes.js';
import { extraDaParte, encodeParte } from '../src/pool/parte.js';

const publicado = new URL('../relay/dist/worker.js', import.meta.url), guardado = readFileSync(publicado, 'utf8');
execFileSync(process.execPath, ['build.mjs'], { cwd: new URL('../relay/', import.meta.url) });
assert.equal(guardado, readFileSync(publicado, 'utf8'), 'relay/dist/worker.js está desatualizado: rode node relay/build.mjs');
const { default: worker, Relay } = await import('../relay/dist/worker.js');
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const REDE = 'blokun-1', AGORA = 1_800_000_000;
const bitsRede = targetToCompact(1n << 232n), bitsParte = targetToCompact(1n << 238n);
let relogio = AGORA;
const relogioReal = Date.now;
Date.now = () => relogio * 1000;

function montar(env = { POOL: '1', NET_TAG: REDE, VERIFY_POW: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response(null, { status: 503 }) }) } }) {
  const db = new DatabaseSync(':memory:');
  const conta = { consultas: 0 };
  const sql = { exec: (q, ...a) => { conta.consultas++; const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) && !/DELETE/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const alarme = { getAlarm: async () => 1, setAlarm: async () => {} };
  const relay = new Relay({ storage: { sql, ...alarme }, acceptWebSocket() {}, getWebSockets: () => [] }, env);
  return { relay, sql, conta, env: { ...env, RELAY: { idFromName: (n) => n, get: () => relay } } };
}

let seq = 0;
const guardar = (sql, kind, x, h, criado, bytes) => {
  const id = toHex(h32('ev' + seq++));
  sql.exec('INSERT INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)', id, kind, criado, REDE, x, h, JSON.stringify({ id, kind, created_at: criado, tags: [['t', REDE], ['x', x]], content: toBase64(bytes) }));
  return id;
};
async function parte(sql, minerador, criado) {
  const meta = { anterior: h32('a' + seq), altura: 5, raiz: h32(minerador), bits: bitsParte, tios: [] };
  const coinbase = encodeTx({ coinbase: { height: 10, extra: await extraDaParte(meta) }, outputs: [{ value: 5_000_000_000n, type: 1, addr: h32('x') }] });
  const cab = encodeHeader({ prev: h32('p'), merkle: await sha256(coinbase), time: criado, bits: bitsRede, nonce: h32('n' + seq).slice(0, 8) });
  guardar(sql, 4749, toHex(await sha256(cab)), 5, criado, encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }));
}
async function bloco(sql, anterior, h, tempo, daPool, trabalho, ramo = '') {
  const extra = daPool ? await extraDaParte({ anterior: h32(0), altura: 1, raiz: h32(1), bits: bitsParte, tios: [] }) : new Uint8Array(0);
  const coinbase = encodeTx({ coinbase: { height: h, extra }, outputs: [{ value: 5_000_000_000n, type: 1, addr: h32('b' + h + ramo) }] });
  const cab = encodeHeader({ prev: h32(anterior), merkle: await sha256(coinbase), time: tempo, bits: bitsRede, nonce: new Uint8Array(8) });
  const x = toHex(await sha256(cab)), id = guardar(sql, 4747, x, h, tempo, concatBytes(cab, u16be(1), u16be(coinbase.length), coinbase));
  sql.exec('INSERT INTO relay_block_headers (t, x, parent, h, time, bits, work, event_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', REDE, x, anterior, h, tempo, bitsRede, trabalho.toString(16).padStart(80, '0'), id);
  return x;
}
const pedir = (m, url = 'https://relay.blokun.org/pool.json', init) => worker.fetch(new Request(url, init), m.env);

// 1. Rede com 200 blocos (10 min cada): 144 nas últimas 24 h, um a cada 3 é de fora da pool. E um ramo perdido.
const m = montar(), w = workOf(compactToTarget(bitsRede));
let x = toHex(h32('genese')), dentro = 0, ultimoDaPool = 0;
for (let h = 1; h <= 200; h++) {
  const tempo = AGORA - (200 - h) * 600 - 60, daPool = h % 3 !== 0;
  if (h === 200) await bloco(m.sql, x, h, tempo - 30, true, w * BigInt(h - 1), 'ramo'); // trabalho menor: não é a cadeia
  x = await bloco(m.sql, x, h, tempo, daPool, w * BigInt(h));
  if (daPool && tempo > AGORA - 86_400) { dentro++; ultimoDaPool = tempo; }
}
// 2. Partes: 40 nos últimos 30 min, de 3 mineradores; 25 velhas não contam.
for (let i = 0; i < 40; i++) await parte(m.sql, 'm' + (i % 3), AGORA - 10 - i * 40);
for (let i = 0; i < 25; i++) await parte(m.sql, 'velho' + i, AGORA - 1801 - i);

const r = await pedir(m);
assert.equal(r.status, 200);
assert.match(r.headers.get('content-type'), /^application\/json/);
assert.equal(r.headers.get('access-control-allow-origin'), '*');
assert.match(r.headers.get('cache-control'), /max-age=60/);
const d = await r.json();
const porParte = Number(workOf(compactToTarget(bitsParte)));
assert.equal(d.spec, 'miningboard-pool-v1');
assert.equal(d.coin, 'BLUN');
assert.equal(d.algorithm, 'Argon2id');
assert.equal(d.updated_at, new Date(AGORA * 1000).toISOString());
assert.equal(d.pool.hashrate, Math.round(40 * porParte / 1800), 'mesma conta da Transparência: trabalho ÷ 30 min');
assert.equal(d.pool.miners, 3);
assert.equal(d.pool.blocks_24h, dentro, 'só blocos da pool, só da cadeia válida, só de 24 h');
assert.equal(d.pool.last_block_at, new Date(ultimoDaPool * 1000).toISOString());
assert.deepEqual([d.pool.fee_percent, d.pool.payout_scheme, d.pool.min_payout], [2, 'PPLNS', 0.1]);
assert.equal(d.network.height, 200);
assert.equal(d.network.hashrate, Math.round(Number(w) / 600), 'média dos últimos 144 blocos');
assert.equal(d.network.difficulty, Number(w));
assert.deepEqual([d.network.block_reward, d.network.block_time], [50, 600]);
console.log(`✓ números: ${d.pool.hashrate} H/s, ${d.pool.miners} mineradores, ${d.pool.blocks_24h} blocos em 24 h, altura ${d.network.height}`);

// 3. Nenhum endereço, chave ou aparelho aparece.
assert.ok(!/blk1|[a-f0-9]{32}/.test(JSON.stringify(d)), 'só totais');

// 4. Pedidos repetidos não refazem a conta: a resposta vale 60 s, com qualquer texto depois do "?".
let antes = m.conta.consultas;
for (let i = 0; i < 500; i++) await (await pedir(m, 'https://relay.blokun.org/pool.json?x=' + i)).text();
assert.ok(m.conta.consultas - antes <= 1000, `500 pedidos fizeram ${m.conta.consultas - antes} consultas`);
await parte(m.sql, 'novo', AGORA - 1);
assert.equal((await (await pedir(m)).json()).pool.miners, 3, 'ainda a mesma resposta');
relogio += 61;
assert.equal((await (await pedir(m)).json()).pool.miners, 4, 'depois de 60 s, atualiza');
console.log('✓ 500 pedidos seguidos usam a mesma resposta por 60 s');

// 5. Pool parada mostra zero, nunca o número velho.
relogio += 7200;
const parada = await (await pedir(m)).json();
assert.deepEqual([parada.pool.hashrate, parada.pool.miners], [0, 0]);

assert.equal(parada.network.hashrate, Math.round(Number(w) / 600), 'sem pool, vale a média dos 144 blocos');

// 5b. Entrou máquina nova: a média de um dia ainda não sentiu, mas a rede nunca é menor que a pool que está dentro dela.
// Um bloco em cada três é de fora, então a rede de agora é a pool de agora dividida pela fatia dela nos blocos de 24 h.
const pico = montar();
let y = toHex(h32('genese'));
for (let h = 1; h <= 200; h++) y = await bloco(pico.sql, y, h, relogio - (200 - h) * 600 - 60, h % 3 !== 0, w * BigInt(h));
for (let i = 0; i < 1500; i++) await parte(pico.sql, 'pico' + (i % 5), relogio - 1 - i);
const dp = await (await pedir(pico)).json();
assert.ok(dp.pool.hashrate > Number(w) / 600, 'o teste precisa de uma pool acima da média');
assert.equal(dp.network.hashrate, Math.round(1500 * porParte / 1800 * 144 / 96), 'rede de agora');
// Todos os blocos recentes são de fora: sem fatia conhecida, a rede é pelo menos a pool.
const fora = montar(); y = toHex(h32('genese'));
for (let h = 1; h <= 200; h++) y = await bloco(fora.sql, y, h, relogio - (200 - h) * 600 - 60, false, w * BigInt(h));
for (let i = 0; i < 1500; i++) await parte(fora.sql, 'f', relogio - 1 - i);
const df = await (await pedir(fora)).json();
assert.equal(df.network.hashrate, df.pool.hashrate);
console.log(`✓ pico de força: pool ${dp.pool.hashrate} H/s dentro de uma rede de ${dp.network.hashrate} H/s`);

// 6. Banco vazio, registro ilegível e relay sem pool.
const vazio = montar(), dv = await (await pedir(vazio)).json();
assert.deepEqual([dv.pool.hashrate, dv.pool.blocks_24h, dv.pool.last_block_at, dv.network], [0, 0, undefined, undefined]);
guardar(vazio.sql, 4749, 'zz', 1, relogio, new Uint8Array(90));
vazio.sql.exec("INSERT INTO events (id, kind, created_at, t, x, h, json) VALUES ('ruim', 4749, ?, ?, 'q', 1, '{')", relogio, REDE);
relogio += 61;
assert.equal((await pedir(vazio)).status, 200, 'registro ruim não derruba a resposta');
assert.equal((await pedir(montar({}))).status, 404, 'relay sem pool não inventa dados');

// 7. O resto do relay continua igual.
assert.match(await (await worker.fetch(new Request('https://relay.blokun.org/'), m.env)).text(), /Blokun relay/);
assert.equal((await worker.fetch(new Request('https://relay.blokun.org/', { headers: { Accept: 'application/nostr+json' } }), m.env)).headers.get('content-type'), 'application/nostr+json');
assert.equal((await pedir(m, undefined, { method: 'POST', body: 'x' })).status, 405);
assert.equal((await pedir(m, undefined, { method: 'HEAD' })).status, 200);

// 8. Pior caso: 5.000 partes em 30 min (a pool faz perto de 60). O relay não pode travar por isso.
const cheio = montar();
for (let i = 0; i < 5000; i++) await parte(cheio.sql, 'g' + (i % 900), relogio - 1 - (i % 1700));
const t0 = performance.now(), dc = await (await pedir(cheio)).json(), ms = performance.now() - t0;
assert.equal(dc.pool.miners, 900);
assert.ok(ms < 1500, `5.000 partes em ${ms.toFixed(0)} ms`);
Date.now = relogioReal;
console.log(`✓ pool parada, banco vazio, registro ruim e 5.000 partes (${ms.toFixed(0)} ms)`);
