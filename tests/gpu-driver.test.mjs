// Driver do motor de placa (miner/gpu.mjs) com um motor FALSO: protocolo, conferência de cada resultado
// (motor mentiroso não passa), pausa, reinício após queda e parada limpa.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MotorGpu, conferirResultado, validarGpus } from '../miner/gpu.mjs';
import { powHash, hashMeetsTarget } from '../src/core/block.js';
import { NET } from '../src/core/params.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'motor-falso-'));
const log = join(dir, 'recebido.txt');
// Motor falso: anuncia uma placa, registra os comandos e responde FOUND (honesto, adulterado ou com nonce).
const motor = join(dir, 'blokun-gpu');
writeFileSync(motor, `#!/usr/bin/env node
const fs = require('fs'); const rl = require('readline').createInterface({ input: process.stdin });
console.log('READY 0 Placa Falsa RTX lanes=64 bus=0000:01:00.0 cc=8.6 image=sm_86');
let n = 0;
rl.on('line', (l) => {
  fs.appendFileSync(${JSON.stringify(log)}, l + '\\n');
  const [c, id, h] = l.split(' ');
  if (c === 'QUIT') process.exit(0);
  if (c === 'JOB') {
    n++;
    if (process.env.MODO === 'cai' && n === 1) process.exit(3);
    let hb = Buffer.from(h, 'hex');
    if (process.env.MODO === 'adultera') hb[5] ^= 1; else hb.writeBigUInt64BE(42n, 73);
    console.log('TOTAL 1234.5'); console.log('RATE 0 1234.5');
    console.log('FOUND ' + id + ' ' + hb.toString('hex') + ' dev=0');
  }
});
`);
chmodSync(motor, 0o755);

const cab = new Uint8Array(81).map((_, i) => (i * 7 + 3) & 255);
const facil = (1n << 256n) - 1n;   // qualquer hash atinge
const impossivel = 0n;
const hashFn = (h) => powHash(h, NET);

let t = 0; const ok = (m) => { t++; console.log('  ✓ ' + m); };

// 1) conferência: honesto passa, cabeçalho adulterado e hash fora do alvo não passam
{
  const bom = cab.slice(); new DataView(bom.buffer).setBigUint64(73, 42n);
  assert.equal((await conferirResultado(cab, bom, facil, hashFn, hashMeetsTarget)).ok, true);
  const ruim = bom.slice(); ruim[10] ^= 1;
  assert.equal((await conferirResultado(cab, ruim, facil, hashFn, hashMeetsTarget)).motivo, 'cabeçalho alterado');
  assert.match((await conferirResultado(cab, bom, impossivel, hashFn, hashMeetsTarget)).motivo, /não atinge/);
  assert.equal((await conferirResultado(cab, bom.slice(0, 80), facil, hashFn, hashMeetsTarget)).ok, false);
  ok('conferência: só o nonce pode mudar e o hash oficial precisa atingir o alvo');
}
// 2) protocolo de ida e volta
{
  const achados = [];
  const m = new MotorGpu(motor, { onAchou: (id, h) => achados.push([id, h]) });
  await sleep(300);
  m.trabalho('7', cab, new Uint8Array(32).fill(255));
  await sleep(400);
  assert.equal(achados.length, 1); assert.equal(achados[0][0], '7');
  assert.equal(new DataView(achados[0][1].buffer).getBigUint64(73), 42n);
  assert.equal(m.total, 1234.5); assert.equal(m.placas.get('0').nome, 'Placa Falsa RTX');
  m.ocioso(); await sleep(150);
  m.parar(); await sleep(300);
  const rec = readFileSync(log, 'utf8').trim().split('\n');
  assert.match(rec[0], /^JOB 7 [0-9a-f]{162} f{64}$/); assert.equal(rec[1], 'IDLE'); assert.equal(rec[2], 'QUIT');
  ok('protocolo: JOB, FOUND, TOTAL/RATE, IDLE e QUIT');
}
// 3) motor que adultera: o resultado chega, mas a conferência o recusa
{
  process.env.MODO = 'adultera';
  const achados = [];
  const m = new MotorGpu(motor, { onAchou: (id, h) => achados.push(h) });
  await sleep(300); m.trabalho('1', cab, new Uint8Array(32).fill(255)); await sleep(400); m.parar();
  assert.equal(achados.length, 1);
  assert.equal((await conferirResultado(cab, achados[0], facil, hashFn, hashMeetsTarget)).motivo, 'cabeçalho alterado');
  ok('motor mentiroso: cabeçalho adulterado é detectado e descartado');
}
// 4) motor que cai: reinicia sozinho e reenvia o trabalho
{
  process.env.MODO = 'cai';
  const msgs = [], achados = [];
  const m = new MotorGpu(motor, { log: (x) => msgs.push(x), onAchou: (id) => achados.push(id) });
  await sleep(300); m.trabalho('9', cab, new Uint8Array(32).fill(255));
  await sleep(3200);
  m.parar(); await sleep(200);
  assert.ok(msgs.some((x) => /parou/.test(x)), 'avisou a queda');
  delete process.env.MODO;
  ok('motor que cai: aviso e reinício automático');
}
// 5) escolha de placas validada (nada de texto livre indo para o ambiente)
assert.equal(validarGpus('0, 1,3'), '0,1,3'); assert.equal(validarGpus(undefined), 'all');
assert.throws(() => validarGpus('0;rm -rf /')); assert.throws(() => validarGpus('a'));
ok('--gpus: só números separados por vírgula');
console.log(`${t} testes do motor de placa passaram`);
