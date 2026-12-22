// A conexão com o relay cai no instante de entregar uma parte: o trabalho não pode se perder.
// Relay de verdade (relay/server.mjs) que cai e volta com o mesmo banco; A minera, B só acompanha.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { hashMeetsTarget, powHash } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { impressaoLista, chaveEnd } from '../src/pool/rede.js';
import { PAUSA_ENDERECOS } from '../src/pool/enderecos.js';
import { PoolRelay } from '../src/pool/transporte.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const QUEDAS = Number(process.env.QUEDAS || 3);
const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, ms, texto) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) assert.fail(texto); await espera(50); } };
const falhas = [];
const teste = async (nome, f) => { try { await f(); console.log('✓', nome); } catch (e) { falhas.push(nome); console.log('✗', nome, '\n   ', e.message.split('\n')[0]); } };

await teste('queda longa (10 min): a parte espera, vai uma vez só na volta e é confirmada', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_800_000_000_000 });
  const sockets = []; let noAr = false;
  class WS { constructor() { this.readyState = 0; this.enviados = []; sockets.push(this); if (noAr) queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); else queueMicrotask(() => { this.readyState = 3; this.onclose?.(); }); } send(m) { this.enviados.push(JSON.parse(m)); } close() { this.readyState = 3; } }
  const r = new PoolRelay({ cadeia: { nOrfas: 0 }, sk: h32('sk'), tag: NET.id, relays: ['ws://x'], WebSocketImpl: WS });
  try {
    r.start(); await Promise.resolve();
    assert.notEqual(await r.publicarParte(new Uint8Array([1, 2, 3]), 'ab'.repeat(32), 1, () => true), false, 'parte barrada só por falta de conexão');
    const id = [...r.pendentes.keys()][0];
    for (let i = 0; i < 120; i++) { mock.timers.tick(5000); await Promise.resolve(); await Promise.resolve(); }
    assert.ok(r.pendentes.has(id), 'desistiu da parte durante a queda');
    noAr = true;
    for (let i = 0; i < 13; i++) { mock.timers.tick(5000); for (let k = 0; k < 5; k++) await Promise.resolve(); if (sockets.at(-1).readyState === 1) break; }
    const ws = sockets.at(-1); assert.equal(ws.readyState, 1, 'não reconectou');
    assert.equal(ws.enviados.filter((m) => m[0] === 'EVENT' && m[1].id === id).length, 1, 'cópias enviadas na volta');
    await r._mensagem(r.conns.get('ws://x'), JSON.stringify(['OK', id, true, '']));
    assert.equal(r.confirmadas, 1); assert.equal(r.pendentes.size, 0); assert.equal(r.fila.length, 0);
  } finally { r.stop(); mock.timers.reset(); }
});

await teste('endereços inseguros continuam barrando a parte, com ou sem conexão', async () => {
  for (const aberto of [1, 3]) {
    const r = new PoolRelay({ cadeia: { nOrfas: 0 }, sk: h32('sk'), tag: NET.id, relays: [] }); r.conns.set('x', { url: 'x', ws: { readyState: aberto, send() { assert.fail('enviou'); } } });
    assert.equal(await r.publicarParte(new Uint8Array([1]), 'cd'.repeat(32), 1, () => false), false); assert.equal(r.pendentes.size + r.fila.length + r.minhasRecentes.size, 0);
  }
});

const PORT = 7900 + Math.floor(Math.random() * 90), dir = mkdtempSync(join(tmpdir(), 'pool-queda-'));
let srv;
const ligar = async () => { srv = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: { ...process.env, PORT: String(PORT), DB: join(dir, 'r.db'), UPSTREAM: '', NET_TAG: NET.id, POOL: '1', POW_VERIFY: '0' }, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((ok) => { srv.stdout.on('data', ok); setTimeout(ok, 2500); }); };
const desligar = () => new Promise((ok) => { srv.once('exit', ok); srv.kill('SIGKILL'); });
try {
  await ligar();
  const now = { t: NET.genesisTime + 60 };
  const chain = await new Chain(memoryChainStore(), { net: NET, clock: () => now.t }).init();
  const taxaTexto = (await Promise.all(Array.from({ length: 200 }, (_, i) => addressToText(h32('taxa' + i))))).join('\n');
  const { impressao } = await impressaoLista(taxaTexto); let n = 0;
  const sessao = (nome) => { const m = new Map(); return new PoolSessao({ chain, sk: h32('sk' + nome), guarda: { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }, relays: [`ws://127.0.0.1:${PORT}`], taxaTexto, taxaImpressao: impressao, novosEnderecos: async (k) => Array.from({ length: k }, () => ({ tipo: 1, addr: h32(nome + (n++)) })) }).iniciar(); };
  const A = await sessao('A'), B = await sessao('B'); await ate(() => A.pronta && B.pronta, 60_000, 'histórico');
  const achar = async (S = A) => { now.t += 4; const cand = await S.candidato(); const hb = cand.cabecalho.slice(); for (let k = 0; ; k++) { hb[77] = k >>> 24; hb[78] = (k >>> 16) & 255; hb[79] = (k >>> 8) & 255; hb[80] = k & 255; const h = await powHash(hb, NET); if (hashMeetsTarget(h, cand.alvoParte)) return [cand, hb, h]; } };
  let feitas = 0, naQueda = 0;
  await teste(`${QUEDAS} quedas bem na hora da entrega: nenhuma parte se perde, B recebe todas`, async () => {
    for (let q = 0; q < QUEDAS; q++) {
      for (let k = 0; k < 2; k++) { const r = await A.entregar(...await achar()); assert.ok(r.parte, r.motivo); feitas++; }
      const pronta = await achar();
      await desligar(); await ate(() => !A.relay.conectado && !B.relay.conectado, 10_000, 'queda não percebida');
      const r = await A.entregar(...pronta); assert.ok(r.parte, 'parte perdida na queda: ' + r.motivo); feitas++; naQueda++;
      await ligar(); await ate(() => A.pronta && B.pronta, 90_000, 'não voltou');
      await ate(() => B.cadeia.ponta?.hex === A.cadeia.ponta.hex, 60_000, 'B não recebeu a parte feita na queda');
      await ate(() => A.relay.confirmadas === feitas, 60_000, `confirmadas ${A.relay.confirmadas} de ${feitas}`);
    }
    assert.equal(A.relay.pendentes.size, 0); assert.equal(A.relay.recusadas, 0); assert.equal(A.cadeia.partes.size, feitas); assert.equal(B.cadeia.partes.size, feitas);
    const a = await A.candidato(), b = await B.candidato(); assert.equal(toHex(a.meta.anterior), toHex(b.meta.anterior));
    const pagos = new Set(); for (let h = 1; h <= chain.height; h++) for (const o of chain.entryAt(h).txs[0].tx.outputs.slice(1)) { const k = chaveEnd(o.type, o.addr); assert.ok(!pagos.has(k), 'endereço repetido'); pagos.add(k); }
    console.log(`   ${feitas} partes, ${naQueda} entregues sem conexão, ${chain.height} blocos`);
  });
  await teste('só um aparelho cai e os outros seguem: na volta todos concordam e a parte recente ainda conta', async () => {
    for (const seguiram of [0, 1, 2, 12]) {
      const pronta = await achar(); const conectar = A.relay._conectar; A.relay._conectar = () => {}; for (const c of [...A.relay.conns.values()]) A.relay._derrubar(c);
      const antes = new Set(A.cadeia.partes.keys()); const r = await A.entregar(...pronta); assert.ok(r.parte, r.motivo); feitas++; const hex = [...A.cadeia.partes.keys()].find((k) => !antes.has(k));
      for (let k = 0; k < seguiram; k++) { const x = await B.entregar(...await achar(B)); assert.ok(x.parte, x.motivo); }
      A.relay._conectar = conectar; A.relay._conectar(`ws://127.0.0.1:${PORT}`, 0);
      await ate(() => A.pronta && B.cadeia.partes.has(hex) && B.cadeia.ponta.hex === A.cadeia.ponta.hex && A.cadeia.partes.size === B.cadeia.partes.size, 90_000, `não concordaram (${seguiram})`);
      await ate(() => A.relay.pendentes.size === 0, 30_000, 'ficou pendente'); assert.equal(A.relay.recusadas, 0);
      const f = await B.entregar(...await achar(B)); assert.ok(f.parte, f.motivo); await ate(() => A.cadeia.ponta.hex === B.cadeia.ponta.hex, 30_000, 'ponta');
      const w = B.cadeia.ancestrais(B.cadeia.ponta, 40); const conta = w.some((e) => e.hex === hex || e.tiosEntradas.some((t) => t.hex === hex)); console.log(`   os outros fizeram ${seguiram} enquanto isso: a parte ${conta ? 'conta na divisão' : 'chegou tarde e não conta'}`); if (seguiram <= 2) assert.ok(conta);
      const a = await A.candidato(), b = await B.candidato(); assert.equal(toHex(a.meta.anterior), toHex(b.meta.anterior));
    }
  });
  await teste('sem conexão e com a lista no fim: continua recusando, com o motivo certo', async () => {
    const pronta = await achar(); const livres = A.livres; A.livres = () => 0; const r = await A.entregar(...pronta); A.livres = livres; assert.equal(r.parte, false); assert.equal(r.motivo, PAUSA_ENDERECOS);
  });
  A.parar(); B.parar();
} finally { srv?.kill('SIGKILL'); }
if (falhas.length) { console.log(`${falhas.length} falha(s)`); process.exit(1); }
console.log('Pool · quedas do relay: passou.');
process.exit(0);
