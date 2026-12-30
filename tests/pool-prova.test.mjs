// Prova de quem achou o bloco da pool: o relay só guarda a verdadeira, nunca apaga, e o aparelho insiste até ele confirmar.
//   node --no-warnings tests/pool-prova.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { powHash, headerHash } from '../src/core/block.js';
import { concatBytes, fromBase64, toBase64, toHex } from '../src/core/bytes.js';
import { encodeLista, encodeListaRaizes, extraDaParte } from '../src/pool/parte.js';
import { donoPelaProva, encodeProva, KIND_PROVA } from '../src/pool/prova.js';
import { PoolRelay } from '../src/pool/transporte.js';
import { makeEvent } from '../src/transport/nostr.js';
import { BlockIndex } from '../relay/block-index.js';
import { leitorRaiz } from '../relay/raiz.js';
import { Relay } from '../relay/relay.js';
import { NET, bloco, nova, minerar } from './raiz-util.mjs';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest()), pausa = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0; const t = async (n, fn) => { await fn(); ok++; console.log('  ✓ ' + n); };
function relayLocal() {
  const db = new DatabaseSync(':memory:'), socks = new Set(), sql = { exec: (q, ...a) => { const st = db.prepare(q), rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const relay = new Relay({ storage: { sql }, getWebSockets: () => [...socks] }, { POOL: '1', leitorRaiz: leitorRaiz([NET]), provasDesde: { [NET.id]: 2 } }), e = { ligado: true };
  relay.blockIndex = new BlockIndex(sql, powHash, { networks: [[NET.id, NET]], clock: () => 2_100_000_000 }); sql.exec("INSERT INTO meta(k, v) VALUES (?, 'done')", 'headers-v1:' + NET.id);
  class WS { constructor() { let att = { ip: '1.1.1.1', subs: {} }; this.readyState = 0; this.lado = { send: (m) => setTimeout(() => this.onmessage?.({ data: m }), 0), serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att }; setTimeout(() => { if (!e.ligado) return this.close(); socks.add(this.lado); this.readyState = 1; this.onopen?.(); }, 0); } send(m) { if (e.ligado) relay.webSocketMessage(this.lado, m); } close() { this.readyState = 3; socks.delete(this.lado); this.onclose?.(); } }
  const enviar = async (kind, bytes, x, tags = []) => relay.store(await makeEvent(h32('sk'), kind, [['t', NET.id], ['x', x], ...tags], toBase64(bytes)), null);
  return Object.assign(e, { relay, WS, enviar, bloco: async (b, h) => enviar(4747, b, toHex(await headerHash(b.subarray(0, 81))), [['h', String(h)]]), provas: () => sql.exec('SELECT x, json FROM events WHERE kind = ?', KIND_PROVA).toArray() });
}
const LISTA = encodeListaRaizes({ tipo: 5, addr: h32('eu') }, { tipo: 5, addr: h32('reserva') }), OUTRA = encodeListaRaizes({ tipo: 5, addr: h32('ladrão') }, { tipo: 5, addr: h32('x') }), COMUM = encodeLista([{ tipo: 1, addr: h32('comum') }]);
const metaDe = (l) => ({ anterior: h32('a'), altura: 7, raiz: new Uint8Array(createHash('sha256').update(l).digest()), bits: 0x207fffff, tios: [h32('t')] });
/** Cadeia de 3 blocos: o 2 é da pool e pertence a quem fez a meta. */
async function cenario(lista = LISTA) {
  const c = await nova(), meta = metaDe(lista), texto = Buffer.from(await extraDaParte(meta, true)).toString('latin1'), blocos = []; blocos.push((await minerar(c)).bytes);
  // o texto da coinbase precisa ser binário: monta e troca os bytes antes de minerar
  const te = TextEncoder.prototype.encode; TextEncoder.prototype.encode = function (s) { return s?.startsWith?.('BKP1') ? Uint8Array.from(texto, (q) => q.charCodeAt(0)) : te.call(this, s); };
  const b = await bloco(c, { texto: 'BKP1' }); TextEncoder.prototype.encode = te; assert.equal((await c.addBlock(b.bytes)).status, 'aceito'); blocos.push(b.bytes); blocos.push((await minerar(c)).bytes);
  return { c, meta, blocos, x: c.entryAt(2).hex, extra: c.entryAt(2).txs[0].tx.coinbase.extra };
}

await t('a prova diz o dono, e não aceita outra lista nem outro bloco', async () => {
  const { meta, extra } = await cenario(); assert.deepEqual(await donoPelaProva(encodeProva(meta, LISTA), extra), { tipo: 5, addr: h32('eu') });
  await assert.rejects(donoPelaProva(encodeProva(meta, OUTRA), extra), /quem achou/); await assert.rejects(donoPelaProva(encodeProva(metaDe(OUTRA), OUTRA), extra), /deste bloco/); await assert.rejects(donoPelaProva(encodeProva(meta, LISTA), new Uint8Array(43)), /deste bloco/);
  const k = await cenario(COMUM); assert.deepEqual(await donoPelaProva(encodeProva(k.meta, COMUM), k.extra), { tipo: 1, addr: h32('comum') });
});
await t('relay: guarda a verdadeira uma vez, recusa a falsa, e espera o bloco chegar', async () => {
  const { meta, blocos, x, c } = await cenario(), r = relayLocal(), p = encodeProva(meta, LISTA);
  assert.match((await r.enviar(KIND_PROVA, p, x)).message, /^rate-limited: o bloco ainda não chegou/); for (const [i, b] of blocos.entries()) assert.equal((await r.bloco(b, i + 1)).accepted, true);
  for (const ruim of [encodeProva(meta, OUTRA), encodeProva(metaDe(OUTRA), OUTRA), p.slice(0, -1), concatBytes(p, Uint8Array.of(0)), new Uint8Array(0), p.slice(0, 5)]) { const q = await r.enviar(KIND_PROVA, ruim, x); assert.equal(q.accepted, false); assert.match(q.message, /^invalid/); }
  assert.match((await r.enviar(KIND_PROVA, p, c.entryAt(3).hex)).message, /^invalid/, 'bloco de quem minera sozinho não tem prova'); assert.match((await r.enviar(KIND_PROVA, p, c.entryAt(1).hex)).message, /^blocked/, 'blocos antigos não entram');
  assert.equal((await r.enviar(KIND_PROVA, p, x)).stored, true); assert.match((await r.enviar(KIND_PROVA, p, x)).message, /^duplicate/); assert.equal(r.provas().length, 1);
  r.relay.trimKind(4749, 0); r.relay.trimKind(4748, 0); assert.equal(r.provas().length, 1, 'a limpeza das partes não toca nas provas');
});
await t('aparelho: relay fora do ar, programa fechado e reaberto, bloco atrasado; a prova chega e só então sai da memória', async () => {
  const { meta, blocos, x } = await cenario(), r = relayLocal(), g = new Map(), guarda = { get: (k) => g.get(k) ?? null, set: (k, v) => g.set(k, structuredClone(v)) }, cadeia = { adicionarLista: async () => ({}), nOrfas: 0, ponta: null, zona: 9 };
  const abre = () => { const p = new PoolRelay({ cadeia, sk: h32('sk'), tag: NET.id, relays: ['ws://x'], WebSocketImpl: r.WS, guarda, insistir: 60 }); p.start(); return p; }, ate = async (f, m) => { for (let i = 0; i < 200; i++) { if (f()) return; await pausa(25); } assert.fail(m); };
  r.ligado = false; let p = abre(); await p.publicarProva(encodeProva(meta, LISTA), x, 2); assert.equal(g.get('pool.provas').length, 1); await pausa(200); p.stop();
  r.ligado = true; p = abre(); await pausa(400); assert.equal(r.provas().length, 0); assert.equal(g.get('pool.provas').length, 1, 'sem o bloco, continua guardada');
  for (const [i, b] of blocos.entries()) await r.bloco(b, i + 1); await ate(() => r.provas().length === 1, 'a prova não chegou'); await ate(() => g.get('pool.provas').length === 0, 'ficou na memória'); p.stop();
  const ev = JSON.parse(r.provas()[0].json); assert.equal(ev.tags.find((q) => q[0] === 'x')[1], x); assert.deepEqual(fromBase64(ev.content), encodeProva(meta, LISTA));
});
console.log(`\n${ok} testes da prova de quem achou passaram`);
