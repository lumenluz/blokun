// Relay e Endereço Raiz: com a proposta desligada, nada muda; com ela ligada (só em teste), os formatos novos passam.
// Rode com: node tests/relay-raiz.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { powHash, headerHash } from '../src/core/block.js';
import { fromHex, toBase64, toHex, concatBytes } from '../src/core/bytes.js';
import { NETWORKS } from '../src/core/params.js';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { encodeLista, encodeListaRaizes, encodeParte, extraDaParte } from '../src/pool/parte.js';
import { ALTURA_REGRA_3 } from '../src/pool/regra.js';
import { makeEvent } from '../src/transport/nostr.js';
import { BlockIndex } from '../relay/block-index.js';
import { criarVerificadorDeParte, POOL_REGRA_3 } from '../relay/pool-verify.js';
import { leitorRaiz } from '../relay/raiz.js';
import { Relay } from '../relay/relay.js';
import { ATIVA_EM, chave, moedasDaRaiz, COIN, minerar, moedaSimples, NET, nova, pagar, saidaRaiz, vazios, devolver, gastarRaiz, segundoDeposito } from './raiz-util.mjs';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
let ok = 0;
const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };

/** Relay em memória, com índice de blocos de verdade e conexões que falam com o NostrSync. */
function relayLocal({ raiz = true, redes = [[NET.id, raiz ? NET : { ...NET, raiz: null }]] } = {}) {
  const db = new DatabaseSync(':memory:'), socks = new Set();
  const sql = { exec: (q, ...a) => { const st = db.prepare(q), rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const relay = new Relay({ storage: { sql }, getWebSockets: () => [...socks] }, { POOL: '1', leitorRaiz: leitorRaiz(redes.map(([, n]) => n)) });
  relay.rate.take = relay.writeBudget.take = relay.readBudget.take = () => true;
  relay.blockIndex = new BlockIndex(sql, powHash, { networks: redes, clock: () => 2_100_000_000 });
  for (const [id] of redes) sql.exec("INSERT INTO meta(k, v) VALUES (?, 'done')", 'headers-v1:' + id);
  class WS {
    constructor() { let att = { ip: '1.1.1.1', subs: {} }; this.lado = { send: (m) => setTimeout(() => this.onmessage?.({ data: m }), 0), serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att }; socks.add(this.lado); setTimeout(() => this.onopen?.(), 0); }
    send(m) { relay.webSocketMessage(this.lado, m); }
    close() { socks.delete(this.lado); this.onclose?.(); }
  }
  const enviar = async (kind, bytes, x, tags = []) => relay.store(await makeEvent(h32('sk'), kind, [['t', NET.id], ['x', x], ...tags], toBase64(bytes)), null);
  const enviarBloco = async (b, h) => enviar(4747, b, toHex(await headerHash(b.subarray(0, 81))), [['h', String(h)]]);
  return { sql, relay, WS, enviar, enviarBloco };
}
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const txid = async (b) => toHex(await txidOf(decodeTx(b, 0, { raiz: true }).tx));

await t('pagamentos com raiz: aceitos com a proposta nos parâmetros; na rede de hoje, recusados como sempre', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const r = await criarRaiz(h32('r'), 3), moedaA = await moedaSimples(c, 1); await vazios(c, 3);
  const deposito = await pagar([moedaA], [saidaRaiz(r, 30 * COIN), saidaRaiz(r, 20 * COIN)]);
  aceito(await minerar(c, { txs: [deposito.bytes] })); await vazios(c, 12);
  const gastoA = (await gastarRaiz([moedasDaRaiz(c, r)[0]], [{ value: COIN, addr: (await chave(2)).addr }], { devolucao: { type: 1, addr: (await chave(9)).addr } })).bytes; assert.equal(gastoA[0], 2);
  const sim = relayLocal(), hoje = relayLocal({ raiz: false });
  for (const b of [deposito.bytes, gastoA]) {
    const x = await txid(b); assert.equal((await sim.enviar(4748, b, x)).stored, true);
    const n = await hoje.enviar(4748, b, x); assert.equal(n.accepted, false); assert.match(n.message, /^invalid: (tipo de endereço|pagamento)$/);
  }
  const morto = await gastarRaiz([moedaA], [{ value: COIN, addr: (await chave(4)).addr }], { devolucao: { type: 1, addr: (await chave(5)).addr } }), volta = await devolver(morto, [moedaA]);
  assert.equal((await sim.enviar(4748, volta.bytes, volta.id)).stored, true, 'a devolução (versão 4) passa pelo relay'); assert.equal((await hoje.enviar(4748, volta.bytes, volta.id)).accepted, false);
  const outra = await segundoDeposito(morto, 0, [{ txid: 'ab'.repeat(32), idx: 0, value: COIN }]); assert.equal((await sim.enviar(4748, outra.bytes, outra.id)).stored, true, 'o segundo depósito (versão 5) passa pelo relay'); assert.equal((await hoje.enviar(4748, outra.bytes, outra.id)).accepted, false);
  // um de hoje entra nos dois; lixo não entra em nenhum
  const comum = await pagar([moedaA], [{ value: COIN, addr: (await chave(3)).addr }]);
  for (const q of [sim, hoje]) assert.equal((await q.enviar(4748, comum.bytes, comum.id)).stored, true);
  const x = await txid(gastoA), sobra = concatBytes(gastoA, Uint8Array.of(0)), torto = gastoA.slice(); torto[torto.length - 1] ^= 1;
  assert.equal((await sim.enviar(4748, sobra, x)).accepted, false); assert.equal((await sim.enviar(4748, gastoA.slice(0, 900), x)).accepted, false);
  assert.equal((await sim.enviar(4748, gastoA, '0'.repeat(64))).message, 'invalid: id do pagamento'); assert.equal((await sim.enviar(4748, Uint8Array.of(4, 1, 2), x)).accepted, false);
  const tipo9 = deposito.bytes.slice(); tipo9[tipo9.length - 41 + 8] = 9; assert.equal((await sim.enviar(4748, tipo9, await txid(deposito.bytes))).message, 'invalid: tipo de endereço');
});

await t('listas da pool com raízes: formato exato, e só com a proposta nos parâmetros', async () => {
  const sim = relayLocal(), hoje = relayLocal({ raiz: false }), raiz = (n) => ({ tipo: 5, addr: h32(n) }), b = encodeListaRaizes(raiz('a'), raiz('b')), x = (u) => toHex(new Uint8Array(createHash('sha256').update(u).digest()));
  assert.equal((await sim.enviar(4750, b, x(b))).stored, true); assert.equal((await hoje.enviar(4750, b, x(b))).message, 'invalid: lista');
  const iguais = b.slice(); iguais.set(b.subarray(3, 35), 36); const tipo3 = b.slice(); tipo3[2] = 3; const longa = concatBytes(b, new Uint8Array(33));
  for (const ruim of [iguais, tipo3, longa, b.slice(0, 67)]) assert.equal((await sim.enviar(4750, ruim, x(ruim))).accepted, false);
  assert.equal((await sim.enviar(4750, b, '0'.repeat(64))).message, 'invalid: raiz da lista');
  const antiga = encodeLista([{ tipo: 1, addr: h32('c') }]); for (const q of [sim, hoje]) assert.equal((await q.enviar(4750, antiga, x(antiga))).stored, true);
  const raizNaAntiga = antiga.slice(); raizNaAntiga[2] = 5; assert.equal((await sim.enviar(4750, raizNaAntiga, x(raizNaAntiga))).message, 'invalid: tipo de endereço');
});

await t('bloco com raiz: entra no relay com a proposta ligada; na rede de hoje, recusado', async () => {
  const c = await nova(), sim = relayLocal(), hoje = relayLocal({ raiz: false }); await vazios(c, ATIVA_EM - 1); const r = await criarRaiz(h32('b'), 3), m = await moedaSimples(c, 21); await vazios(c, 3);
  const antes = c.height; aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(r, 50 * COIN)])).bytes] }));
  for (let h = 1; h <= antes; h++) for (const q of [sim, hoje]) assert.equal((await q.enviarBloco(c.entryAt(h).bytes, h)).stored, true, `bloco ${h}`);
  assert.equal((await sim.enviarBloco(c.tip.bytes, c.height)).stored, true); assert.equal((await hoje.enviarBloco(c.tip.bytes, c.height)).accepted, false);
});

await t('arquivo de órfãs: ninguém publica direto nele, a consulta é limitada, e repetida não duplica', async () => {
  const q = relayLocal(), ev = await makeEvent(h32('sk'), 4751, [['t', NET.id], ['x', '0'.repeat(64)]], 'AA=='); assert.equal((await q.relay.store(ev, null)).accepted, false);
  const linha = (i) => q.relay.blockIndex.guardarOrfas(NET.id, { inputs: [{ chave: 5, nos: [h32('meio'), h32('topo')] }, { sigs: [] }], grupos: [] }, toHex(h32('tx' + i)), Uint8Array.of(i >> 8, i & 255));
  for (let i = 0; i < 700; i++) linha(i); linha(1);
  assert.equal(q.sql.exec('SELECT COUNT(*) AS n FROM raiz_orfas').toArray()[0].n, 700);
  const pedir = (f) => { const m = []; q.relay.onReq({ send: (x) => m.push(JSON.parse(x)), serializeAttachment() {}, deserializeAttachment: () => ({ ip: 'x', subs: {} }) }, 'o', [f]); return m; };
  const topo = toHex(h32('topo')), cheio = pedir({ kinds: [4751], '#t': [NET.id], '#m': [topo], '#k': ['5'] });
  assert.equal(cheio.filter((x) => x[0] === 'EVENT').length, 25); assert.equal(cheio.at(-1)[0], 'EOSE');
  for (const f of [{ kinds: [4751], '#t': [NET.id] }, { kinds: [4751], '#t': [NET.id], '#m': [topo] }, { kinds: [4751], '#t': [NET.id], '#m': [topo], '#k': ['6'] }, { kinds: [4751], '#t': [NET.id], '#m': ["' OR 1=1"], '#k': ['5'] }]) assert.equal(pedir(f).filter((x) => x[0] === 'EVENT').length, 0);
});

await t('regra 3 no relay: mesmo número do programa e da contagem; recusa quem não sinaliza só dali em diante', async () => {
  assert.equal(POOL_REGRA_3['blokun-1'], ALTURA_REGRA_3); assert.equal(NETWORKS.principal.raiz.inicio, ALTURA_REGRA_3);
  const sql = { exec: (q) => ({ toArray: () => (/kind = 4749 AND x/.test(q) ? [1] : []) }) }, parte = async (altura, sinal) => { const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('l'), bits: 0x207fffff, tios: [] }; return encodeParte({ cabecalho: concatBytes(new Uint8Array(69), Uint8Array.of(0x20, 0x7f, 0xff, 0xff), new Uint8Array(8)), coinbase: encodeTx({ coinbase: { height: altura, extra: await extraDaParte(meta, sinal) }, outputs: [{ value: 5, type: 5, addr: h32('r') }] }), ramo: [], meta }); };
  const v = criarVerificadorDeParte({ sql, netTag: 'x', hash: null, alturaRegra3: 10 }), sem = criarVerificadorDeParte({ sql, netTag: 'blokun-1', hash: null });
  assert.equal(await v(await parte(9, false), 3), null); assert.equal(await v(await parte(10, true), 0), null); assert.match(await v(await parte(10, false), 3), /atualize em blokun\.org/); assert.equal(await sem(await parte(3199, false), 2), null); assert.equal(await sem(await parte(3200, true), 3), null); assert.match(await sem(await parte(3200, false), 2), /atualize/);
});

await t('assinaturas antigas: 100 chaves e 3 marcas numa página cabem no limite de 100 valores do banco', () => {
  const { relay, sql } = relayLocal(), exec = sql.exec, maior = []; sql.exec = (q, ...a) => { maior.push(a.length); if (a.length > 100) throw new Error('too many SQL variables'); return exec(q, ...a); };
  const topo = toHex(h32('topo')); exec('INSERT INTO raiz_orfas(t, x, bytes) VALUES (?, ?, ?)', NET.id, 'ab'.repeat(32), 'AA=='); exec('INSERT INTO raiz_orfas_chaves(m, k, n) VALUES (?, ?, 1)', topo, 99);
  const f = { kinds: [4751], '#t': [NET.id], '#m': [topo, toHex(h32('b')), toHex(h32('c'))], '#k': Array.from({ length: 100 }, (_, i) => String(i)) }; assert.equal(relay.blockIndex.orfas(f).length, 1); assert.equal(relay.blockIndex.orfas({ ...f, '#k': ['98'] }).length, 0); assert.ok(maior.length);
});

await t('pedido maior que o espaço da conexão (16 KB): responde uma vez, sem derrubar as inscrições que já estavam', async () => {
  const { relay, enviarBloco, enviar } = relayLocal(), c = await nova(); await vazios(c, 4); for (let h = 1; h <= 3; h++) await enviarBloco(c.entryAt(h).bytes, h);
  let att = { ip: 'x', subs: {} }; const m = [], ws = { send: (x) => m.push(JSON.parse(x)), serializeAttachment(a) { if (JSON.stringify(a).length > 16_384) throw new Error('attachment too large'); att = structuredClone(a); }, deserializeAttachment: () => structuredClone(att) }; relay.ctx.getWebSockets = () => [ws];
  const xs = [...Array.from({ length: 497 }, (_, i) => toHex(h32('n' + i))), ...[1, 2, 3].map((h) => c.entryAt(h).hex)], f = (n) => ({ kinds: [4747], '#t': [NET.id], '#x': xs.slice(-n) });
  relay.onReq(ws, 'vivo', [{ kinds: [4747], '#t': [NET.id] }]); m.length = 0;
  for (const n of [500, 400, 200, 200]) { relay.onReq(ws, 'g' + n, [f(n)]); assert.equal(m.filter((e) => e[0] === 'EVENT' && e[1] === 'g' + n).length, 3, `${n} pedidos`); assert.deepEqual(m.at(-1), ['EOSE', 'g' + n]); m.length = 0; }
  assert.ok(att.subs.vivo); await enviarBloco(c.entryAt(4).bytes, 4); assert.equal(m.filter((e) => e[0] === 'EVENT' && e[1] === 'vivo').length, 1, 'quem já ouvia ao vivo continua ouvindo'); void enviar;
});

await t('consulta com muitos valores: o banco da Cloudflare aceita no máximo 100 por consulta, e o relay responde igual com 500', async () => {
  const { relay, sql, enviarBloco } = relayLocal(), c = await nova(); await vazios(c, 150); for (let h = 1; h <= 150; h++) assert.equal((await enviarBloco(c.entryAt(h).bytes, h)).accepted, true);
  const exec = sql.exec; sql.exec = (q, ...a) => { if (a.length > 100) throw new Error('too many SQL variables'); return exec(q, ...a); };
  const pedir = (f) => { const m = []; relay.onReq({ send: (x) => m.push(JSON.parse(x)), serializeAttachment() {}, deserializeAttachment: () => ({ ip: 'x', subs: {} }) }, 'q', [f]); return m; }, xs = Array.from({ length: 150 }, (_, i) => c.entryAt(i + 1).hex);
  for (const f of [{ '#x': xs }, { '#h': xs.map((_, i) => String(i + 1)) }, { '#x': [...xs, ...xs, ...xs], '#h': xs.map((_, i) => String(i + 1)) }]) { const m = pedir({ kinds: [4747], '#t': [NET.id], limit: 1000, ...f }); assert.equal(m.at(-1)[0], 'EOSE'); assert.equal(m.filter((e) => e[0] === 'EVENT').length, 150); }
  assert.equal(pedir({ kinds: [4747], '#x': xs.slice(3, 5) }).length, 3); assert.equal(pedir({ kinds: [4747], '#x': [] }).length, 1); assert.equal(pedir({ kinds: [4747], '#x': [7, null, "' OR 1=1"] }).length, 1); assert.equal(pedir({ kinds: ['4747'] }).length, 1);
});

console.log(`\n${ok} testes do Endereço Raiz (relay) passaram`);
