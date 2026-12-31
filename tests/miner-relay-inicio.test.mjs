import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as esperar } from 'node:timers/promises';
import { test } from 'node:test';
import { conferirCachePublico } from '../miner/relay-history.mjs';
import { KIND_BLOCK, KIND_TX, NostrSync } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8') + '; return nobleSchnorr;')();

test('a cota de blocos de um relay não interrompe a publicação nos demais', async t => {
  const primario = 'ws://principal', espelho = 'ws://espelho';
  const entradas = new Map();
  const corrente = { net: { id: 'blokun-teste' }, height: 4, best: [], entries: entradas, mempool: new Map(), onChange() {} };
  const sync = new NostrSync(corrente, { relays: [primario, espelho], gapMs: 30, blockCooldownMs: 60_000 });
  sync._status = () => {};
  sync.running = true;
  t.after(() => sync.destroy());
  const envios = [];
  for (const url of sync.relays) {
    const con = { url, state: 'conectado', ws: { readyState: 1, send(raw) {
      const [tipo, ev] = JSON.parse(raw);
      if (tipo !== 'EVENT') return;
      envios.push([url, ev.kind]);
      queueMicrotask(() => sync._onOk(con, ev.id, url === espelho || ev.kind === KIND_TX, url === primario && ev.kind === KIND_BLOCK ? 'rate-limited: devagar' : ''));
    } } };
    sync.conns.set(url, con);
  }
  for (const n of [1, 2, 3]) {
    const id = n.toString(16).repeat(64);
    entradas.set(id, { height: n }); corrente.best[n] = id;
    sync._proprio(id, KIND_BLOCK, [['x', id]], new Uint8Array([n]));
  }
  const tx = 'a'.repeat(64);
  corrente.mempool.set(tx, {});
  sync._proprio(tx, KIND_TX, [['x', tx]], new Uint8Array([4]));
  const limite = Date.now() + 5000;
  while (sync.published.size < 4 && Date.now() < limite) await esperar(20);
  assert.equal(sync.published.size, 4);
  assert.equal(envios.filter(([url, kind]) => url === primario && kind === KIND_BLOCK).length, 1);
  assert.equal(envios.filter(([url, kind]) => url === espelho && kind === KIND_BLOCK).length, 3);
  assert.ok(envios.some(([url, kind]) => url === primario && kind === KIND_TX));
});

test('bloco recém-achado sai na hora, mesmo com o relay em pausa para os antigos', async t => {
  const entradas = new Map(), corrente = { net: { id: 'blokun-teste' }, height: 2, best: [], entries: entradas, mempool: new Map(), onChange() {} };
  const sync = new NostrSync(corrente, { relays: ['ws://principal'], gapMs: 30, blockCooldownMs: 60_000, retryMs: 300 }); sync._status = () => {}; sync.running = true; t.after(() => sync.destroy());
  let livre = false; const con = { url: 'ws://principal', state: 'conectado', ws: { readyState: 1, send(raw) { const [tipo, ev] = JSON.parse(raw); if (tipo === 'EVENT') queueMicrotask(() => sync._onOk(con, ev.id, livre, livre ? '' : 'rate-limited: devagar')); } } }; sync.conns.set(con.url, con);
  const nasce = (n, novo) => { const id = String(n).repeat(64); entradas.set(id, { height: n }); corrente.best[n] = id; sync._proprio(id, KIND_BLOCK, [['x', id]], new Uint8Array([n]), novo); return id; };
  const antigo = nasce(1, false); await esperar(400); livre = true; const novo = nasce(2, true); await esperar(700);
  assert.ok(sync.published.has(novo), 'o bloco novo já está no relay'); assert.ok(!sync.published.has(antigo), 'o antigo continua esperando a cota');
});

test('o cache só pula a publicação de blocos que o relay devolveu com os bytes corretos', async () => {
  const hashes = ['a', 'b', 'c', 'd'].map(c => c.repeat(64));
  const entries = new Map(hashes.map((hash, i) => [hash, { status: 'valid', bytes: Uint8Array.of(i) }]));
  const chain = { net: { id: 'blokun-teste', maxBlockBytes: 256 }, entries };
  const evento = (hash, byte, rede = chain.net.id) => ({
    kind: KIND_BLOCK, tags: [['t', rede], ['x', hash]], content: Buffer.of(byte).toString('base64'),
  });
  const vistos = await conferirCachePublico(chain, 'ws://principal', hashes, async (url, rede, desde, xs) => {
    assert.deepEqual([url, rede, desde, xs], ['ws://principal', chain.net.id, undefined, hashes]);
    return [evento(hashes[0], 0), evento(hashes[1], 8), evento(hashes[2], 2, 'blk-outra'), evento(hashes[0], 0)];
  });
  assert.deepEqual(vistos, [hashes[0]]);
});
