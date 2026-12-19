// Oferta do BLUN (tools/supply-calc.mjs): casos sintéticos nas bordas das regras e conferência com a
// cadeia principal real (arquivo inicial do repositório, validado pelo blokund).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NETWORKS } from '../src/core/params.js';
import { kostab, blun, emissaoMaxima, tetoEmissao, calcularOferta } from '../tools/supply-calc.mjs';

let n = 0;
const ok = (msg) => { n++; console.log(`  ✓ ${msg}`); };
const P = NETWORKS.principal;

// ---------------------------------------------------------------- quantias e regras de emissão
assert.equal(kostab('12.34500000'), 1_234_500_000n);
assert.equal(kostab('0.00000001'), 1n);
assert.equal(kostab('21000000'), 2_100_000_000_000_000n);
assert.throws(() => kostab('1.123456789'));
assert.throws(() => kostab('1e3'));
assert.equal(blun(1_234_500_000n), '12.345');
assert.equal(blun(500_000_000n), '5');
assert.equal(blun(1n), '0.00000001');
ok('quantias exatas em kostab, sem ponto flutuante');
assert.equal(blun(emissaoMaxima(P)), '20999999.9769');
assert.equal(tetoEmissao(210_000, P), 210_000n * 50n * 100_000_000n);
assert.equal(tetoEmissao(210_001, P) - tetoEmissao(210_000, P), 25n * 100_000_000n);
ok('emissão máxima pelas regras = 20.999.999,9769 BLUN; halving no bloco 210.001');

// ---------------------------------------------------------------- cadeia sintética
const M = 100; // amadurecimento da rede principal
assert.equal(P.coinbaseMaturity, M);
const cb = (h, addr, value) => ({ txid: `cb${h}`, vin: [{ coinbase: 'x' }], vout: [{ n: 0, value, scriptPubKey: { address: addr } }] });
const pay = (id, ins, outs) => ({ txid: id, vin: ins.map(([txid, vout]) => ({ txid, vout })), vout: outs.map(([address, value], i) => ({ n: i, value, scriptPubKey: { address } })) });
function cadeia(altura, extra = {}) {
  const blocos = [];
  for (let h = 0; h <= altura; h++) blocos.push({ height: h, tx: [cb(h, `m${h % 3}`, h === 0 ? '0' : '50'), ...(extra[h] || [])] });
  return blocos;
}
{
  // Altura 150: recompensas 1..150 existem; imaturas são as de altura h com 151 − h < 100 → h ≥ 52 (99 blocos).
  const o = calcularOferta(cadeia(150), P);
  assert.equal(o.existe, 150n * 50n * 100_000_000n);
  assert.equal(o.imatura, 99n * 50n * 100_000_000n);
  assert.equal(o.circulante, 51n * 50n * 100_000_000n);
  assert.equal(o.circulante + o.imatura, o.existe);
  assert.equal(o.emitidoCoinbase, o.existe);
  ok('imaturas = recompensas dos últimos 99 blocos (mesma regra do consenso: altura + 1 − h < 100)');
}
{
  // Borda exata: a recompensa do bloco 1 amadurece quando a ponta chega a 100 (100 + 1 − 1 = 100).
  const a = calcularOferta(cadeia(99), P), b = calcularOferta(cadeia(100), P);
  assert.equal(a.circulante, 0n);
  assert.equal(b.circulante, 50n * 100_000_000n);
  ok('borda do amadurecimento: ponta 99 → nada circulante; ponta 100 → a 1ª recompensa circula');
}
{
  // Gasto de recompensa madura, com taxa recolhida pelo minerador: a oferta não muda; a chave usada é informada.
  const extra = { 120: [pay('t1', [['cb1', 0]], [['u1', '30'], ['m1', '19.9'], ])], 130: [pay('t2', [['t1', 1]], [['u2', '19.8']])] };
  const blocos = cadeia(140, extra);
  blocos[120].tx[0].vout[0].value = '50.1'; // coinbase recolhe a taxa de 0,1
  blocos[130].tx[0].vout[0].value = '50.1';
  const o = calcularOferta(blocos, P);
  // As taxas saem de moedas que já existiam e voltam ao minerador: a oferta é só a soma das recompensas.
  assert.equal(o.existe, 140n * 50n * 100_000_000n);
  assert.equal(o.emitidoCoinbase, o.existe + 20_000_000n);
  // cb1 pagou m1; ao gastá-la, a chave de m1 assinou, e m1 ainda recebe outras recompensas (cb4, cb7…).
  assert.ok(o.chaveUsada > 0n);
  const semGasto = calcularOferta(cadeia(140), P);
  assert.equal(semGasto.chaveUsada, 0n);
  ok('taxas só mudam de dono (oferta = soma das recompensas); saldo em chave de uso único já usada é informado à parte');
}
assert.throws(() => calcularOferta([{ height: 0, tx: [] }, { height: 2, tx: [] }], P), /fora de ordem/);
assert.throws(() => calcularOferta(cadeia(3, { 2: [pay('x', [['nada', 0]], [['a', '1']])] }), P), /entrada desconhecida/);
ok('cadeia fora de ordem ou entrada desconhecida → erro, nunca um número');

// ---------------------------------------------------------------- cadeia principal real
// O blokund valida o arquivo inicial do repositório (PoW Argon2id, assinaturas, UTXO) e entrega os blocos.
// Sem rede: o relay aponta para uma porta local fechada (a rede principal só aceita wss://).
const datadir = mkdtempSync(join(tmpdir(), 'supply-test-'));
const boot = new URL('../miner/cadeia-inicial.bin', import.meta.url).pathname;
const child = spawn(process.execPath, [new URL('../node/blokund.mjs', import.meta.url).pathname, `-datadir=${datadir}`, `-bootstrap=${boot}`, '-rpcport=0', '-relay=wss://127.0.0.1:9', '-disablewallet'], { stdio: ['ignore', 'pipe', 'pipe'], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('BLOKUN_TEST_'))) }); // a rede principal de verdade, sem os atalhos de teste do npm test
let port = null; const logs = [];
const on = (b) => { for (const l of b.toString().split('\n')) { logs.push(l); const m = /RPC listening on [^:]+:(\d+)/.exec(l); if (m) port = Number(m[1]); } };
child.stdout.on('data', on); child.stderr.on('data', on);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 3000 && !port; i++) { await sleep(100); if (child.exitCode !== null) throw new Error(`blokund saiu: ${logs.slice(-5).join(' | ')}`); }
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  const rpc = async (method, ...params) => {
    const txt = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).text();
    const r = JSON.parse(txt.replace(/"value":(-?\d+(?:\.\d+)?)/g, '"value":"$1"'));
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  const altura = await rpc('getblockcount');
  assert.ok(altura >= 700, `arquivo inicial com ${altura} blocos`);
  const blocos = [];
  for (let h = 0; h <= altura; h++) blocos.push(await rpc('getblock', await rpc('getblockhash', h), 2));
  const o = calcularOferta(blocos, P);
  // 1) Nada acima do teto da emissão nem do que as coinbases criaram.
  const genese = blocos[0].tx[0].vout.reduce((x, v) => x + kostab(v.value), 0n);
  assert.ok(o.existe <= tetoEmissao(altura, P) + genese, 'acima do teto da emissão');
  assert.ok(o.existe <= o.emitidoCoinbase);
  // 2) Imatura conferida por outro caminho: recompensas criadas nos blocos que ainda não amadureceram não
  //    podem ter sido gastas, então somam exatamente as saídas dessas coinbases.
  let esperado = 0n;
  for (const b of blocos) if (b.height > 0 && altura + 1 - b.height < M) for (const v of b.tx[0].vout) esperado += kostab(v.value);
  assert.equal(o.imatura, esperado);
  assert.equal(o.circulante + o.imatura, o.existe);
  ok(`cadeia principal real até ${altura}: existe ${blun(o.existe)} · imatura ${blun(o.imatura)} · circulante ${blun(o.circulante)} · ${o.saidas} saídas`);
} finally { child.kill('SIGTERM'); }
console.log(`${n} testes da oferta passaram`);
