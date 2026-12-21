// Homologação do relay com índice de blocos: migração do arquivo existente sem parar a rede, equivalência com o nó
// em cadeias aleatórias, blocos fora de ordem e volta à versão sem índice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { BLOCK_VERSION, compactToTarget, encodeBlock, encodeHeader, hashMeetsTarget, headerHash, merkleRoot, powHash } from '../src/core/block.js';
import { toBase64, toHex } from '../src/core/bytes.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { encodeTx, txidOf } from '../src/core/tx.js';
import { makeEvent } from '../src/transport/nostr.js';
import { readBlockRecords } from '../miner/chain-bootstrap.mjs';
import { networkParams } from '../node/lib/networks.mjs';
import { BlockIndex } from './block-index.js';
import { Relay } from './relay.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr ??= new Function(lib + '; return nobleSchnorr;')();
const sk = new Uint8Array(32).fill(17);
const main = NETWORKS.principal;
const SEMENTES = Number(process.env.SEMENTES ?? 10);

function banco() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec(q, ...p) { const s = db.prepare(q); const r = /^\s*SELECT/i.test(q) ? s.all(...p) : (s.run(...p), []); return { toArray: () => r }; } };
  return { sql, abrir: () => new Relay({ storage: { sql }, getWebSockets: () => [] }, {}) };
}
const evento = async (net, bytes, height) => makeEvent(sk, 4747,
  [['t', net.id], ['x', toHex(await headerHash(bytes.subarray(0, 81)))], ['h', String(height)]], toBase64(bytes));
function servidos(relay, net, max) {
  let st = { ip: 'x', subs: {} };
  const got = new Set();
  const ws = { deserializeAttachment: () => st, serializeAttachment: (v) => { st = v; }, send: (m) => { const x = JSON.parse(m); if (x[0] === 'EVENT') got.add(x[2].id); } };
  for (let h = 1; h <= max; h += 400) relay.onReq(ws, 'q' + h, [{ kinds: [4747], '#t': [net.id], '#h': Array.from({ length: 400 }, (_, i) => String(h + i)), limit: 1000 }]);
  return got;
}

const reais = readBlockRecords(readFileSync(new URL('../miner/cadeia-inicial.bin', import.meta.url)), main.maxBlockBytes).records.slice(0, 200);
const eventos = await Promise.all(reais.map((r) => evento(main, r.bytes, r.height)));

test('migração da cadeia real: serve tudo desde o início, aceita bloco novo e termina com o índice completo', async () => {
  const { sql, abrir } = banco();
  const antigo = abrir();
  const novos = eventos.slice(-4);
  for (const e of eventos.slice(0, -4)) assert.equal(await antigo.ingest(e), true);
  const antes = servidos(antigo, main, 200);
  assert.equal(antes.size, 196);

  const relay = abrir();
  let provas = 0, durante = null;
  relay.blockIndex = new BlockIndex(sql, async (...a) => { provas++; if (durante) { const f = durante; durante = null; await f(); } return powHash(...a); });
  assert.deepEqual(servidos(relay, main, 200), antes, 'nada some ao publicar');
  // republicar bloco antigo durante a migração não custa prova de trabalho
  assert.equal((await relay.store(eventos[50], null)).message, 'duplicate: já guardado');
  assert.equal(provas, 0);
  // bloco novo entra durante a migração; cabeçalho sem prova de trabalho, não
  assert.equal((await relay.store(novos[0], null)).accepted, true);
  const falso = Uint8Array.from(reais[197].bytes); falso[80] ^= 1;
  assert.match((await relay.store(await evento(main, falso, 198), null)).message, /prova de trabalho/);
  assert.match((await relay.store(novos[2], null)).message, /anterior/, 'pai ausente continua recusado');
  let mais = true, chegou = false;
  while (mais) {
    // um bloco chega enquanto o último lote (menor que 12) é conferido
    const h = sql.exec("SELECT v FROM meta WHERE k = 'headers-v1:blokun-1'").toArray()[0]?.v;
    if (!chegou && Number(h?.split(':')[0]) >= 190) { chegou = true; durante = async () => assert.equal((await relay.store(novos[1], null)).accepted, true); }
    mais = await relay.blockIndex.migrate(relay);
  }
  assert.ok(chegou);
  assert.equal((await relay.store(novos[2], null)).accepted, true);
  assert.equal((await relay.store(novos[3], null)).accepted, true);
  assert.equal(relay.blockIndex.best(main.id).h, 200);
  assert.equal(servidos(relay, main, 200).size, 200);
  assert.equal(sql.exec('SELECT count(*) AS n FROM relay_block_headers').toArray()[0].n, 200, 'nenhum bloco ficou sem índice');
  // volta à versão sem índice sobre o banco migrado
  assert.equal(servidos(abrir(), main, 200).size, 200);
});

test('lixo guardado pelo relay antigo deixa de ser servido depois da migração', async () => {
  const { sql, abrir } = banco();
  const antigo = abrir();
  for (const e of eventos.slice(0, 20)) await antigo.ingest(e);
  const lixo = crypto.getRandomValues(new Uint8Array(300));
  assert.equal(await antigo.ingest(await evento(main, lixo, 999999)), true, 'o relay antigo aceita lixo');
  const relay = abrir();
  relay.blockIndex = new BlockIndex(sql, powHash);
  while (await relay.blockIndex.migrate(relay));
  assert.equal(servidos(relay, main, 400).size, 20);
  let st = { ip: 'x', subs: {} }; const vistos = [];
  relay.onReq({ deserializeAttachment: () => st, serializeAttachment: (v) => { st = v; }, send: (m) => vistos.push(JSON.parse(m)) }, 'tudo', [{ kinds: [4747], '#t': [main.id] }]);
  assert.equal(vistos.filter((m) => m[0] === 'EVENT').length, 20);
});

test('equivalência: o relay nunca recusa um bloco que o nó aceita, em histórias aleatórias com ramos e fora de ordem', async () => {
  const net = networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 2 });
  const clock = () => 2_100_000_000;
  let aceitos = 0, ramos = 0, atrasados = 0, invalidos = 0, bitsDiferentes = new Set(), motivos = {};
  for (let seed = 1; seed <= SEMENTES; seed++) {
    let x = Math.imul(seed, 2654435761) >>> 0 || 1;
    const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const obra = await new Chain(memoryChainStore(), { net, clock }).init();   // onde os blocos são construídos
    const no = await new Chain(memoryChainStore(), { net, clock }).init();     // recebe na mesma ordem do relay
    const { sql, abrir } = banco();
    const relay = abrir();
    relay.blockIndex = new BlockIndex(sql, powHash, { networks: [[net.id, net]], clock });
    sql.exec("INSERT INTO meta(k, v) VALUES (?, 'done')", 'headers-v1:' + net.id);
    const blocos = [], hexes = [obra.genesisHex];
    // ritmos de rede acelerada a lenta: a dificuldade sobe e desce, e o relay tem de chegar aos mesmos bits do nó
    const ritmo = [60, 200, 700, 2000][seed % 4];
    for (let n = 0; n < 110; n++) {
      let paiHex = obra.tipHex;
      if (r() < 0.2) { paiHex = hexes[Math.max(0, hexes.length - 1 - Math.floor(r() * 12))]; ramos++; }
      const pai = obra.entries.get(paiHex), altura = pai.height + 1;
      const cb = { coinbase: { height: altura, extra: new TextEncoder().encode(`${seed}/${n}`) }, inputs: [], outputs: [{ value: blockReward(altura, net), type: 1, addr: crypto.getRandomValues(new Uint8Array(32)) }] };
      const mtp = obra.medianTimePast(pai);
      // tempos variados, inclusive menores que o do pai, para mover a dificuldade (LWMA) e a mediana
      let time = Math.max(mtp + 1, pai.header.time + Math.floor((r() - 0.15) * ritmo));
      let bits = obra.nextBits(pai);
      const defeito = r();
      if (defeito < 0.03) time = mtp; else if (defeito < 0.05) bits = Math.max(1, bits - 1);
      const header = { version: BLOCK_VERSION, prev: pai.hash, merkle: await merkleRoot([await txidOf(cb)]), time, bits, nonce: new Uint8Array(8) };
      const hb = encodeHeader(header);
      const alvo = compactToTarget(bits);
      for (let k = 0; ; k++) { hb[77] = k >>> 24; hb[78] = (k >>> 16) & 255; hb[79] = (k >>> 8) & 255; hb[80] = k & 255; if (hashMeetsTarget(await powHash(hb, net), alvo)) break; }
      const bytes = encodeBlock({ ...header, nonce: hb.slice(73, 81) }, [encodeTx(cb)]);
      bitsDiferentes.add(bits);
      const res = await obra.addBlock(bytes);
      motivos[res.reason ?? res.status] = (motivos[res.reason ?? res.status] ?? 0) + 1;
      if (res.status === 'aceito') hexes.push(res.hex);
      blocos.push({ bytes, altura });
    }
    // entrega com atrasos: o que o nó guarda como órfão, o relay pede de novo ('rate-limited') e o aparelho reenvia
    const fila = [], espera = [];
    for (const b of blocos) { if (r() < 0.12) { espera.push(b); atrasados++; } else fila.push(b); if (espera.length && r() < 0.4) fila.push(espera.shift()); }
    fila.push(...espera);
    let reenviar = [];
    const entregar = async (b) => {
      const doNo = await no.addBlock(b.bytes);
      const doRelay = await relay.store(await evento(net, b.bytes, b.altura), null);
      if (doNo.status === 'aceito') assert.ok(doRelay.accepted || /^rate-limited/.test(doRelay.message), `semente ${seed}: o nó aceitou e o relay recusou: ${doRelay.message}`);
      if (doNo.status === 'inválido') { invalidos++; assert.equal(doRelay.accepted, false, `semente ${seed}: o relay guardou bloco inválido (${doNo.reason})`); }
      if (!doRelay.accepted && /^rate-limited/.test(doRelay.message)) reenviar.push(b);
    };
    for (const b of fila) await entregar(b);
    for (let volta = 0; reenviar.length && volta < 200; volta++) { const lote = reenviar; reenviar = []; for (const b of lote) await entregar(b); if (reenviar.length === lote.length) break; }
    for (const e of no.entries.values()) {
      if (e.height === 0 || e.status !== 'valid') continue;
      assert.ok(relay.blockIndex.row(net.id, e.hex), `semente ${seed}: falta no relay o bloco ${e.height}`);
      aceitos++;
    }
    const melhor = relay.blockIndex.best(net.id);
    assert.equal(relay.blockIndex.row(net.id, melhor.x).work, no.tip.work, `semente ${seed}: mesmo trabalho na ponta`);
  }
  assert.ok(aceitos > 80 * SEMENTES && ramos > 10 * SEMENTES && atrasados > 5 * SEMENTES && invalidos > 2 * SEMENTES && bitsDiferentes.size > 20 * SEMENTES, JSON.stringify({ aceitos, ramos, atrasados, invalidos, bits: bitsDiferentes.size, motivos }));
  console.log(`# ${aceitos} blocos aceitos, ${ramos} ramos, ${atrasados} fora de ordem, ${invalidos} inválidos, ${bitsDiferentes.size} dificuldades`);
});

test('inundação de blocos falsos não expulsa a cadeia real', async () => {
  const { sql, abrir } = banco();
  const relay = abrir();
  relay.blockIndex = new BlockIndex(sql, powHash);
  sql.exec("INSERT INTO meta(k, v) VALUES (?, 'done')", 'headers-v1:' + main.id);
  for (const e of eventos.slice(0, 60)) assert.equal(await relay.ingest(e), true);
  for (let i = 0; i < 600; i++) {
    const b = Uint8Array.from(reais[60].bytes); crypto.getRandomValues(b.subarray(73, 81));
    assert.equal((await relay.store(await evento(main, b, 61), null)).accepted, false);
  }
  assert.equal(servidos(relay, main, 400).size, 60);
  assert.equal((await relay.store(eventos[60], null)).accepted, true);
});
