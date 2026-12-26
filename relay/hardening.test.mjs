import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { headerHash, powHash } from '../src/core/block.js';
import { toBase64, toHex } from '../src/core/bytes.js';
import { NETWORKS } from '../src/core/params.js';
import { makeEvent } from '../src/transport/nostr.js';
import { readBlockRecords } from '../miner/chain-bootstrap.mjs';
import { BlockIndex } from './block-index.js';
import { Relay, WindowBudget } from './relay.js';
import { isPoolUpstream, peerIp, trustedProxyIps } from './server-policy.mjs';
import { limitHash } from './pow-budget.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(lib + '; return nobleSchnorr;')();
const net = NETWORKS.principal;
const archive = readFileSync(new URL('../miner/cadeia-inicial.bin', import.meta.url));
const records = readBlockRecords(archive, net.maxBlockBytes).records.slice(0, 3);
const sender = new Uint8Array(32).fill(17);

function fresh(options = {}) {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...params) {
      const statement = db.prepare(query);
      const rows = /^\s*SELECT/i.test(query) ? statement.all(...params) : (statement.run(...params), []);
      return { toArray: () => rows };
    },
  };
  const relay = new Relay({ storage: { sql }, getWebSockets: () => [] }, options);
  return { sql, relay, db };
}

async function signedBlock(record) {
  const x = toHex(await headerHash(record.bytes.subarray(0, 81)));
  return makeEvent(sender, 4747, [['t', net.id], ['x', x], ['h', String(record.height)]], toBase64(record.bytes));
}

const count = sql => sql.exec('SELECT count(*) AS n FROM events').toArray()[0].n;

test('o orçamento expira e remove só a entrada menos recente', () => {
  let now = 0;
  const budget = new WindowBudget({ limit: 2, capacity: 2, duration: 100, now: () => now });
  assert.equal(budget.take('a'), true);
  assert.equal(budget.take('b'), true);
  assert.equal(budget.take('a'), true);
  assert.equal(budget.take('c'), true);
  assert.deepEqual([...budget.entries.keys()], ['a', 'c']);
  assert.equal(budget.take('a'), false);
  now = 100;
  assert.equal(budget.take('a'), true);
});

test('só o proxy configurado pode fornecer o IP do cliente', () => {
  const proxies = trustedProxyIps('127.0.0.1,::1');
  assert.equal(peerIp('::ffff:192.0.2.2', '198.51.100.4', proxies), '192.0.2.2');
  assert.equal(peerIp('127.0.0.1', '192.0.2.9, 198.51.100.4', proxies), '198.51.100.4');
  assert.equal(peerIp('127.0.0.1', 'unknown', proxies), '127.0.0.1');
  assert.equal(isPoolUpstream('wss://relay.primal.net'), false);
  assert.equal(isPoolUpstream('wss://relay.blokun.org/'), true);
  assert.equal(isPoolUpstream('ws://127.0.0.1:7777'), true);
});

test('blocos públicos só entram depois do pai, e o arquivo legítimo continua consultável', async () => {
  const { sql, relay, db } = fresh();
  relay.blockIndex = new BlockIndex(sql, powHash);
  const [first, second, third] = await Promise.all(records.map(signedBlock));
  assert.equal(await relay.ingest(second), false);
  assert.equal(count(sql), 0);
  assert.equal(await relay.ingest(first), true);
  assert.equal(await relay.ingest(second), true);
  assert.equal(await relay.ingest(third), true);
  assert.equal(await relay.ingest(third), false);
  assert.equal(relay.blockIndex.best(net.id).h, 3);
  assert.equal(count(sql), 3);

  const messages = [];
  let state = { ip: '192.0.2.10', subs: {} };
  const socket = {
    deserializeAttachment: () => state,
    serializeAttachment: value => { state = value; },
    send: message => messages.push(JSON.parse(message)),
  };
  relay.onReq(socket, 'archive', [{ kinds: [4747], '#t': [net.id], '#h': ['1'], limit: 500 }]);
  assert.equal(messages[0]?.[2]?.id, first.id);
  assert.deepEqual(messages.at(-1), ['EOSE', 'archive']);
  db.close();
});

test('a migração reinspeciona o histórico armazenado e mantém o id Nostr anterior', async () => {
  const { sql, relay, db } = fresh();
  const first = await signedBlock(records[0]);
  assert.equal(await relay.ingest(first), true);
  const cursor = sql.exec('SELECT rowid FROM events WHERE id = ?', first.id).toArray()[0].rowid;
  relay.blockIndex = new BlockIndex(sql, powHash);
  assert.equal(relay.blockIndex.best(net.id), undefined);
  assert.equal(await relay.blockIndex.migrate(relay), false);
  assert.equal(relay.blockIndex.best(net.id).h, 1);
  assert.equal(sql.exec('SELECT rowid FROM events WHERE id = ?', first.id).toArray()[0].rowid, cursor);
  db.close();
});

test('retenção mantém o histórico da ponta e apaga um ramo superado fora da janela', async () => {
  const { sql, db } = fresh();
  const index = new BlockIndex(sql, powHash);
  const network = net.id;
  const add = (x, prev, height) => {
    const eventId = 'evento-' + x;
    sql.exec("INSERT INTO events(id, kind, created_at, t, x, h, json) VALUES (?, 4747, 0, ?, ?, ?, '{}')",
      eventId, network, x, height);
    index.record({ network, x, prev, height, time: height, bits: 1, work: String(height).padStart(80, '0') }, eventId);
  };
  for (let height = 1; height <= 330; height++) add('principal-' + height, 'principal-' + (height - 1), height);
  add('ramo-antigo', 'principal-1', 2);
  add('ramo-recente', 'principal-310', 311);
  sql.exec("INSERT INTO meta(k, v) VALUES (?, 'done')", 'headers-v1:' + network);
  await index.prune(network); // com o Endereço Raiz nos parâmetros, guarda as assinaturas antes de apagar
  assert.equal(count(sql), 331);
  assert.ok(index.row(network, 'principal-1'));
  assert.ok(index.row(network, 'ramo-recente'));
  assert.equal(index.row(network, 'ramo-antigo'), undefined);
  db.close();
});

test('a verificação da pool tem orçamento independente da fila de blocos', async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const pool = limitHash(() => blocked, 1);
  const block = limitHash(() => new Uint8Array(32).fill(9), 1);
  const pending = pool();
  await assert.rejects(pool(), /ocupado/);
  assert.equal((await block())[0], 9);
  release(new Uint8Array(32));
  await pending;
});
