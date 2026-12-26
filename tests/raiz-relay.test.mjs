// Endereço Raiz · parte 6: o relay. Aceita pagamentos, blocos e listas com raiz só quando a rede conhece a proposta;
// hoje recusa tudo, como sempre. Guarda as assinaturas de raiz dos ramos que saíram da cadeia, e a carteira busca.
// Rode com: node tests/raiz-relay.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { powHash, headerHash } from '../src/core/block.js';
import { fromHex, toBase64, toHex, concatBytes } from '../src/core/bytes.js';
import { NETWORKS } from '../src/core/params.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { criarRaiz, marcasDaRaiz, resumirRaiz } from '../src/core/raiz.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { encodeLista, encodeListaRaizes, encodeParte, extraDaParte } from '../src/pool/parte.js';
import { ALTURA_REGRA_3 } from '../src/pool/regra.js';
import { makeEvent, NostrSync } from '../src/transport/nostr.js';
import { BlockIndex } from '../relay/block-index.js';
import { criarVerificadorDeParte, POOL_REGRA_3 } from '../relay/pool-verify.js';
import { leitorRaiz } from '../relay/raiz.js';
import { Relay } from '../relay/relay.js';
import { ATIVA_EM, bloco, chave, COIN, minerar, moedaSimples, NET, nova, pagar, saidaRaiz, vazios, devolver, gastarRaiz, segundoDeposito } from './raiz-util.mjs';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
let ok = 0;
const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };

/** Relay em memória, com índice de blocos de verdade e conexões que falam com o NostrSync. */
function relayLocal({ raiz = true, relogio = () => 2_100_000_000, redes = [[NET.id, raiz ? NET : { ...NET, raiz: null }]] } = {}) {
  const db = new DatabaseSync(':memory:'), socks = new Set();
  const sql = { exec: (q, ...a) => { const st = db.prepare(q), rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const relay = new Relay({ storage: { sql }, getWebSockets: () => [...socks] }, { POOL: '1', leitorRaiz: leitorRaiz(redes.map(([, n]) => n)) });
  relay.rate.take = relay.writeBudget.take = relay.readBudget.take = () => true;
  relay.blockIndex = new BlockIndex(sql, powHash, { networks: redes, clock: relogio });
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
const guarda = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const ate = async (f, ms = 15_000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise((r) => setTimeout(r, 10)); } return true; };
const cliente = (c, r) => { const s = new NostrSync(c, { relays: ['wss://teste'], WebSocketImpl: r.WS, store: guarda() }); s.start(); return s; };
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const txid = async (b) => toHex(await txidOf(decodeTx(b, 0, { raiz: true }).tx));
const alvo = (r) => ({ tipo: r.tipo, endereco: fromHex(r.addr) });

let w, base, moedaA, gastoA, r;
await t('pagamentos com raiz: aceitos com a proposta nos parâmetros; na rede de hoje, recusados como sempre', async () => {
  base = await nova(); await vazios(base, ATIVA_EM - 1); w = new KeyWallet(memoryKeyStore()); await w.createNew(); r = await w.garantirRaiz(base);
  moedaA = await moedaSimples(base, 1); await vazios(base, 3);
  const deposito = await pagar([moedaA], [saidaRaiz(alvo(r), 30 * COIN), saidaRaiz(alvo(r), 20 * COIN)]);
  aceito(await minerar(base, { txs: [deposito.bytes] })); await vazios(base, 12);
  gastoA = (await w.pay(base, (await chave(2)).addr, 1 * COIN, 1000)).bytes; assert.equal(gastoA[0], 2);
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

await t('blocos com raiz passam pelo relay e chegam a um aparelho novo, que valida tudo e vê o mesmo saldo', async () => {
  const c = base; aceito(await minerar(c, { txs: [gastoA], taxas: 1000 }));
  const sim = relayLocal(), hoje = relayLocal({ raiz: false });
  let parou = null;
  for (let h = 1; h <= c.height; h++) { assert.equal((await sim.enviarBloco(c.entryAt(h).bytes, h)).stored, true); if (!parou) { const n = await hoje.enviarBloco(c.entryAt(h).bytes, h); if (!n.stored) parou = [h, n.message]; } }
  assert.deepEqual(parou, [c.entryAt(c.height).height - 13, 'invalid: formato do bloco'], 'o relay antigo para no primeiro bloco com raiz: precisa atualizar antes de todos');
  const novo = await nova(), s = cliente(novo, sim); assert.ok(await ate(() => novo.tipHex === c.tipHex)); s.destroy();
  const outro = new KeyWallet(memoryKeyStore()); await outro.restore(w.phrase); await outro.recuperarRaizes(novo);
  assert.equal(outro.balance(novo).spendable, w.balance(c).spendable);
  // pagamento novo pelo relay, do aparelho antigo ao novo
  const s1 = cliente(c, sim), s2 = cliente(novo, sim); await ate(() => s1.synced && s2.synced);
  await vazios(c, 1); const p = await w.pay(c, (await chave(5)).addr, 25 * COIN, 1000); assert.equal(p.bytes[0], 2, 'gasta uma moeda de raiz'); assert.equal((await c.addTx(p.bytes)).status, 'aceita');
  assert.ok(await ate(() => novo.mempool.size === 1), 'o pagamento com raiz chegou pelo relay'); s1.destroy(); s2.destroy();
});

await t('assinaturas que saíram da cadeia: o relay guarda ao apagar o ramo, e a carteira que voltou depois de dias não reassina', async () => {
  // ramo A: o aparelho 1 gasta a chave 0. ramo B (vence): os depósitos trocam de ordem, e 40 BLUN caem na chave 0.
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const w1 = new KeyWallet(memoryKeyStore()); await w1.createNew(); const rz = await w1.garantirRaiz(c), m1 = await moedaSimples(c, 11), m2 = await moedaSimples(c, 12); await vazios(c, 3);
  const troncoAte = c.height, d1 = await pagar([m1], [saidaRaiz(alvo(rz), 1 * COIN), { value: 49 * COIN, addr: (await chave(20)).addr }]), d2 = await pagar([m2], [saidaRaiz(alvo(rz), 40 * COIN), saidaRaiz(alvo(rz), 5 * COIN), { value: 5 * COIN, addr: (await chave(21)).addr }]);
  const A = await nova(), B = await nova(); for (let h = 1; h <= troncoAte; h++) for (const q of [A, B]) await q.addBlock(c.entryAt(h).bytes);
  aceito(await minerar(A, { txs: [d1.bytes, d2.bytes] })); await vazios(A, 12);
  const g = (await w1.pay(A, (await chave(22)).addr, COIN / 2, 1000)).bytes, tx = decodeTx(g, 0, { raiz: true }).tx; assert.deepEqual(tx.inputs.map((i) => i.chave), [0]); aceito(await minerar(A, { txs: [g], taxas: 1000 }));
  aceito(await minerar(B, { txs: [d2.bytes, d1.bytes] })); await vazios(B, 12);
  const naPrincipal = await w1.pay(B, (await chave(23)).addr, 2 * COIN, 1000); assert.equal(naPrincipal.bytes[0], 2); aceito(await minerar(B, { txs: [naPrincipal.bytes], taxas: 1000 })); await vazios(B, 330);
  const rel = relayLocal(); for (const q of [A, B]) for (let h = 1; h <= q.height; h++) assert.equal((await rel.enviarBloco(q.entryAt(h).bytes, h)).accepted, true);
  assert.equal(rel.sql.exec('SELECT COUNT(*) AS n FROM events WHERE x = ?', A.tipHex).toArray()[0].n, 0, 'o ramo A foi apagado'); assert.equal(rel.sql.exec('SELECT COUNT(*) AS n FROM raiz_orfas').toArray()[0].n, 1, 'só o que saiu da cadeia vai para o arquivo');
  // aparelho 2: só as 17 palavras e o relay
  const cadeia = await nova(), s = cliente(cadeia, rel); assert.ok(await ate(() => cadeia.tipHex === B.tipHex, 60_000)); assert.equal(cadeia.entries.has(A.tipHex), false);
  const w2 = new KeyWallet(memoryKeyStore()); await w2.restore(w1.phrase); await w2.recuperarRaizes(cadeia);
  await w2.sincronizarRaizes(cadeia); assert.equal(w2.balance(cadeia).travado, 0, 'sem o arquivo do relay, a carteira não sabe do perigo');
  w2.buscarOrfas = (p) => s.buscarOrfas(p); await w2.sincronizarRaizes(cadeia);
  assert.equal(w2.balance(cadeia).travado, 40 * COIN, 'a moeda da chave já usada sai do saldo'); assert.equal(w2.balance(cadeia).spendable, 4 * COIN - 1000);
  const [v3] = await w2.destravarPresas(cadeia); assert.equal((await cadeia.addTx(v3)).status, 'aceita'); assert.equal((await rel.enviar(4748, v3, await txid(v3))).accepted, true, 'o destravamento passa pelo relay');
  aceito(await minerar(cadeia, { txs: [v3], taxas: 40 * COIN / 10_000 })); await vazios(cadeia, 12); assert.equal(w2.balance(cadeia).spendable, 44 * COIN - 1000 - 40 * COIN / 10_000);
  s.destroy();
});

await t('pagamento perdido numa reorganização: a carteira acha o original no relay e reenvia, em vez de sumir com a moeda', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const w1 = new KeyWallet(memoryKeyStore()); await w1.createNew(); const rz = await w1.garantirRaiz(c), m = await moedaSimples(c, 41); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(alvo(rz), 50 * COIN)])).bytes] })); await vazios(c, 12);
  const A = await nova(), B = await nova(); for (let h = 1; h <= c.height; h++) for (const q of [A, B]) await q.addBlock(c.entryAt(h).bytes);
  const g = (await w1.pay(A, (await chave(42)).addr, 10 * COIN, 1000)).bytes; aceito(await minerar(A, { txs: [g], taxas: 1000 })); await vazios(B, 330);
  const rel = relayLocal(); for (const q of [A, B]) for (let h = 1; h <= q.height; h++) await rel.enviarBloco(q.entryAt(h).bytes, h);
  const s = cliente(B, rel); await ate(() => s.synced); const w2 = new KeyWallet(memoryKeyStore()); await w2.restore(w1.phrase); await w2.recuperarRaizes(B); w2.buscarOrfas = (p) => s.buscarOrfas(p);
  await w2.sincronizarRaizes(B); assert.deepEqual([...B.mempool.values()].map((x) => x.bytes), [g], 'o original voltou para a fila, com os mesmos bytes');
  aceito(await minerar(B, { txs: [g], taxas: 1000 })); await w2.sincronizarRaizes(B); assert.equal(w2.balance(B).spendable, 40 * COIN - 1000); s.destroy();
});

await t('relay mentiroso ou calado: nada falso entra na carteira, e a falta de resposta avisa antes de enviar', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const v = new KeyWallet(memoryKeyStore()); await v.createNew(); const rz = await v.garantirRaiz(c), m = await moedaSimples(c, 31); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(alvo(rz), 50 * COIN)])).bytes] })); await vazios(c, 12);
  const falso = encodeTx({ version: 2, coinbase: null, inputs: [{ prevTxid: h32('y'), prevIndex: 0, chave: 0, nos: Array.from({ length: 10 }, () => h32('n')), sigs: [new Uint8Array(1120).fill(7)] }], outputs: [{ value: 5, type: 1, addr: h32('z') }], grupos: [] });
  v.buscarOrfas = async (p) => { assert.deepEqual(p, [{ marcas: await marcasDaRaiz(rz), chaves: [0] }]); return { transacoes: [falso, new Uint8Array([2, 1])], desde: 0 }; };
  await v.sincronizarRaizes(c); assert.equal(v.balance(c).spendable, 50 * COIN); assert.equal(v.state.chavesDeRaiz, undefined);
  const u = new KeyWallet(memoryKeyStore()); await u.restore(v.phrase); await u.recuperarRaizes(c); u.buscarOrfas = async () => { throw new Error('sem internet'); };
  await assert.rejects(u.pay(c, (await chave(33)).addr, COIN, 1000), /histórico/); assert.equal((await u.pay(c, (await chave(33)).addr, COIN, 1000, { semHistorico: true })).bytes[0], 2);
  const mudo = { relays: ['wss://mudo'], WebSocketImpl: class { constructor() { setTimeout(() => this.onopen?.(), 0); } send() {} close() {} }, store: guarda() }, s = new NostrSync(c, mudo); s.start(); await new Promise((q) => setTimeout(q, 20));
  const t0 = Date.now(); assert.deepEqual(await s.buscarOrfas([{ marcas: ['00'.repeat(32)], chaves: [0] }], 200), null, 'ninguém respondeu é diferente de nada achado'); assert.ok(Date.now() - t0 < 2000); s.destroy();
});

await t('arquivo de órfãs: ninguém publica direto nele, a consulta é limitada, e repetida não duplica', async () => {
  const q = relayLocal(), ev = await makeEvent(h32('sk'), 4751, [['t', NET.id], ['x', '0'.repeat(64)]], 'AA=='); assert.equal((await q.relay.store(ev, null)).accepted, false);
  const linha = (i) => q.relay.blockIndex.guardarOrfas(NET.id, { inputs: [{ chave: 5, nos: [h32('meio'), h32('topo')] }, { sigs: [] }], grupos: [] }, toHex(h32('tx' + i)), Uint8Array.of(i >> 8, i & 255));
  for (let i = 0; i < 700; i++) linha(i); linha(1);
  assert.equal(q.sql.exec('SELECT COUNT(*) AS n FROM raiz_orfas').toArray()[0].n, 700);
  const pedir = (f) => { const m = []; q.relay.onReq({ send: (x) => m.push(JSON.parse(x)), serializeAttachment() {}, deserializeAttachment: () => ({ ip: 'x', subs: {} }) }, 'o', [f]); return m; };
  const topo = toHex(h32('topo')), cheio = pedir({ kinds: [4751], '#t': [NET.id], '#m': [topo], '#k': ['5'] });
  assert.equal(cheio.filter((x) => x[0] === 'EVENT').length, 25); assert.equal(cheio.at(-1)[0], 'EOSE');
  // quem pagar um bloco para encher o arquivo de lixo não esconde a assinatura verdadeira: o aparelho lê todas as páginas
  const c = await nova(), s = cliente(c, q); await ate(() => s.connected); const { transacoes: todas } = await s.buscarOrfas([{ marcas: [topo], chaves: [5] }]); assert.equal(todas.length, 700); s.destroy();
  for (const f of [{ kinds: [4751], '#t': [NET.id] }, { kinds: [4751], '#t': [NET.id], '#m': [topo] }, { kinds: [4751], '#t': [NET.id], '#m': [topo], '#k': ['6'] }, { kinds: [4751], '#t': [NET.id], '#m': ["' OR 1=1"], '#k': ['5'] }]) assert.equal(pedir(f).filter((x) => x[0] === 'EVENT').length, 0);
});

await t('histórico conferido só com quem o guarda: calado, sem suporte, incompleto e queda no meio não contam', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const v = new KeyWallet(memoryKeyStore()); await v.createNew(); const rz = await v.garantirRaiz(c), m = await moedaSimples(c, 51); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(alvo(rz), 50 * COIN)])).bytes] })); await vazios(c, 12);
  const pedido = [{ marcas: await marcasDaRaiz(rz), chaves: [0] }], ativa = c.estadoRaiz().ativaEm;
  // relay que acompanhou a rede ao vivo desde antes da ativação; o que só copiou os blocos antigos; o de terceiros; o que cai na segunda página
  const relogio = { agora: 0 }, vivo = relayLocal({ relogio: () => relogio.agora }), copia = relayLocal(), terceiro = relayLocal({ raiz: false }), cai = relayLocal();
  for (let h = 1; h <= c.height; h++) { const e = c.entryAt(h); relogio.agora = e.header.time + 5; for (const q of [vivo, copia]) assert.equal((await q.enviarBloco(e.bytes, h)).accepted, true); }
  const linha = (q, i) => q.relay.blockIndex.guardarOrfas(NET.id, { inputs: [{ chave: 0, nos: [fromHex(pedido[0].marcas[0])] }], grupos: [] }, toHex(h32('lixo' + i)), Uint8Array.of(9, i));
  for (let i = 0; i < 30; i++) linha(cai, i);
  let paginas = 0; const req = cai.relay.onReq.bind(cai.relay); cai.relay.onReq = (ws, id, f) => { if (f[0]?.kinds?.[0] === 4751 && ++paginas % 2 === 0) return; req(ws, id, f); };
  const perguntar = async (...rs) => { const s = new NostrSync(c, { relays: rs.map((_, i) => 'wss://r' + i), WebSocketImpl: class { constructor(u) { return new rs[Number(u.match(/r(\d)/)[1])].WS(); } }, store: guarda() }); s.start(); assert.ok(await ate(() => [...s.conns.values()].filter((x) => x.state === 'conectado').length === rs.length)); const x = await s.buscarOrfas(pedido, 300); s.destroy(); return x; };
  assert.equal((await perguntar(vivo)).desde <= ativa, true); assert.equal((await perguntar(copia)).desde, null, 'copiou os blocos, mas não viu os ramos que saíram'); assert.equal((await perguntar(terceiro)).desde, null); assert.equal(await perguntar(cai), null);
  assert.equal((await perguntar(terceiro, cai, vivo)).desde <= ativa, true, 'basta um que guarde');
  // na carteira: sem quem guarde, a busca continua pendente e é refeita; o pagamento com ela pergunta antes
  const u = new KeyWallet(memoryKeyStore()); await u.restore(v.phrase); await u.recuperarRaizes(c); let n = 0, resposta = { transacoes: [], desde: null }; u.buscarOrfas = async () => { n++; return resposta; };
  await u.sincronizarRaizes(c); assert.equal(u.conferindoHistorico, true); await u.sincronizarRaizes(c); assert.equal(n, 1, 'não repete a cada bloco: espera um pouco'); await u.sincronizarRaizes(c, { agora: true }); assert.equal(n, 2);
  for (const r of [null, { transacoes: [], desde: ativa + 1 }]) { resposta = r; await u.sincronizarRaizes(c, { agora: true }); assert.equal(u.conferindoHistorico, true); }
  resposta = { transacoes: [], desde: ativa }; await u.sincronizarRaizes(c, { agora: true }); assert.equal(u.conferindoHistorico, false); await u.sincronizarRaizes(c, { agora: true }); assert.equal(n, 5, 'conferida: não pergunta de novo');
  const outra = new KeyWallet(memoryKeyStore()); await outra.restore(v.phrase); await outra.recuperarRaizes(c); outra.buscarOrfas = async () => null; await outra.sincronizarRaizes(c); assert.equal(outra.balance(c).spendable, 50 * COIN); await assert.rejects(outra.pay(c, (await chave(53)).addr, COIN, 1000), /histórico/);
  assert.deepEqual([outra.balance(c).spendable, outra.state.paymentIntents ?? [], outra.state.chavesDeRaiz ?? {}], [50 * COIN, [], {}], 'nada foi assinado nem reservado');
  await assert.rejects(outra.pay(c, (await chave(53)).addr, 60 * COIN, 1000, { semHistorico: true }), /insuficiente/); await assert.rejects(outra.pay(c, (await chave(53)).addr, 60 * COIN, 1000), /insuficiente/, 'falta de saldo continua sendo falta de saldo');
  assert.equal((await outra.pay(c, (await chave(53)).addr, COIN, 1000, { semHistorico: true })).bytes[0], 2, 'enviar mesmo assim');
  // quem respondeu guarda o histórico: paga sem perguntar. E moeda de uso único nunca espera.
  const calma = new KeyWallet(memoryKeyStore()); await calma.restore(v.phrase); await calma.recuperarRaizes(c); calma.buscarOrfas = async () => ({ transacoes: [], desde: ativa }); assert.equal((await calma.pay(c, (await chave(54)).addr, COIN, 1000)).bytes[0], 2);
  const mista = new KeyWallet(memoryKeyStore()); await mista.restore(v.phrase); await mista.recuperarRaizes(c); mista.buscarOrfas = async () => null; const d2 = await nova(); for (let h = 1; h <= c.height; h++) await d2.addBlock(c.entryAt(h).bytes);
  aceito(await minerar(d2, { cb: [{ value: 50 * COIN, addr: await mista.minerAddress() }] })); await vazios(d2, 13); const soUso = await mista.pay(d2, (await chave(55)).addr, 45 * COIN, 1000); assert.ok(decodeTx(soUso.bytes, 0, { raiz: true }).tx.inputs.every((e) => e.chave === undefined)); await d2.addTx(soUso.bytes); await assert.rejects(mista.pay(d2, (await chave(56)).addr, 45 * COIN, 1000), /histórico/);
  // relay parado mais de um dia pode ter perdido ramos: volta a declarar só dali em diante. O limite do arquivo também conta.
  const antes = (await perguntar(vivo)).desde; await vazios(c, 1); relogio.agora = c.tip.header.time + 5; vivo.relay.blockIndex.sql.exec("UPDATE meta SET v = ? WHERE k = ?", String(relogio.agora - 90_000), 'orfas-visto:' + NET.id);
  assert.equal((await vivo.enviarBloco(c.entryAt(c.height).bytes, c.height)).accepted, true); assert.equal((await perguntar(vivo)).desde, c.height); assert.ok(antes < c.height);
});

await t('regra 3 no relay: mesmo número do programa e da contagem; recusa quem não sinaliza só dali em diante', async () => {
  assert.equal(POOL_REGRA_3['blokun-1'], ALTURA_REGRA_3); assert.equal(NETWORKS.principal.raiz.inicio, ALTURA_REGRA_3);
  const sql = { exec: (q) => ({ toArray: () => (/kind = 4749 AND x/.test(q) ? [1] : []) }) }, parte = async (altura, sinal) => { const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('l'), bits: 0x207fffff, tios: [] }; return encodeParte({ cabecalho: concatBytes(new Uint8Array(69), Uint8Array.of(0x20, 0x7f, 0xff, 0xff), new Uint8Array(8)), coinbase: encodeTx({ coinbase: { height: altura, extra: await extraDaParte(meta, sinal) }, outputs: [{ value: 5, type: 5, addr: h32('r') }] }), ramo: [], meta }); };
  const v = criarVerificadorDeParte({ sql, netTag: 'x', hash: null, alturaRegra3: 10 }), sem = criarVerificadorDeParte({ sql, netTag: 'blokun-1', hash: null });
  assert.equal(await v(await parte(9, false), 3), null); assert.equal(await v(await parte(10, true), 0), null); assert.match(await v(await parte(10, false), 3), /atualize em blokun\.org/); assert.equal(await sem(await parte(3199, false), 2), null); assert.equal(await sem(await parte(3200, true), 3), null); assert.match(await sem(await parte(3200, false), 2), /atualize/);
});

console.log(`\n${ok} testes do Endereço Raiz (parte 6, relay) passaram`);
