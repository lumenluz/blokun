// Ponta a ponta do modo placa de vídeo: relay próprio local (conferindo o Argon2id das partes) + minerador
// real com --gpu e um motor falso. 1) motor honesto: partes aceitas e blocos achados pela pool;
// 2) motor mentiroso: todo resultado é recusado pelo minerador antes de sair da máquina.
// Uso: node sim/teste-minerador-gpu.mjs   (Linux/macOS; usa a pasta miner/ e devolve o que havia nela)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addressFromText, addressToText } from '../src/core/address.js';
import { toHex } from '../src/core/bytes.js';

const raiz = fileURLToPath(new URL('../', import.meta.url));
const miner = join(raiz, 'miner');
const tmp = mkdtempSync(join(tmpdir(), 'minerador-gpu-'));
const GENESE = Math.floor(Date.now() / 1000) - 120; // a mesma nas duas rodadas (o relay guarda os blocos)
const PORT = 7900 + Math.floor(Math.random() * 90);
const guardar = ['enderecos.txt', 'dados'].filter((f) => existsSync(join(miner, f)));
for (const f of guardar) renameSync(join(miner, f), join(tmp, f));

const motor = join(tmp, 'blokun-gpu');
writeFileSync(motor, `#!/bin/sh\nexec "${process.execPath}" "${join(raiz, 'sim/motor-gpu-falso.mjs')}" "$@"\n`);
chmodSync(motor, 0o755);

const relay = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { cwd: raiz,
  env: { ...process.env, PORT: String(PORT), DB: join(tmp, 'relay.db'), UPSTREAM: '', POOL: '1', POW_VERIFY: '1' }, stdio: 'ignore' });

async function rodar(modo, ateQue, limiteMs, estadoInicial) {
  rmSync(join(miner, 'dados'), { recursive: true, force: true });
  if (estadoInicial) {
    mkdirSync(join(miner, 'dados'));
    writeFileSync(join(miner, 'dados', 'estado.json'), JSON.stringify(estadoInicial));
  }
  const m = spawn(process.execPath, ['--no-warnings', 'iniciar.mjs', '--gpu'], { cwd: miner, env: { ...process.env, MODO: modo,
    BLOKUN_TEST_GENESIS: String(GENESE), BLOKUN_TEST_RELAYS: `ws://127.0.0.1:${PORT}`, BLOKUN_TEST_MOTOR: motor } });
  let out = '';
  m.stdout.on('data', (d) => { out += d; }); m.stderr.on('data', (d) => { out += d; });
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim && !ateQue(out) && m.exitCode === null) await new Promise((r) => setTimeout(r, 1000));
  m.kill(); await new Promise((r) => (m.exitCode !== null ? r() : m.once('exit', r)));
  const conta = (re) => (out.match(re) || []).length;
  return { out, partes: conta(/Parte validada/g), recusadas: conta(/Parte recusada/g), ignoradas: conta(/Resultado da placa ignorado/g), blocos: conta(/Bloco encontrado pela pool/g) };
}

try {
  await new Promise((r) => setTimeout(r, 2500));
  const lista = [];
  for (let i = 0; i < 100; i++) lista.push(await addressToText(new Uint8Array(createHash('sha256').update('teste-gpu' + i).digest())));
  // com o Endereço Raiz desligado, as linhas de raiz são lidas e não mudam nada
  for (const n of ['a', 'b']) lista.unshift('# raiz ' + await addressToText(new Uint8Array(createHash('sha256').update('raiz ' + n).digest()), 5));
  writeFileSync(join(miner, 'enderecos.txt'), lista.join('\n') + '\n');

  const honesto = await rodar('honesto', (o) => (o.match(/Bloco encontrado pela pool/g) || []).length >= 2, 240_000);
  assert.ok(honesto.blocos >= 2, 'motor honesto achou blocos pela pool\n' + honesto.out);
  assert.equal(honesto.recusadas, 0, 'nenhuma parte recusada pelo relay');
  assert.equal(honesto.ignoradas, 0, 'nenhum resultado honesto descartado');
  console.log(`✓ motor honesto: ${honesto.partes} partes aceitas (Argon2id conferido no relay), ${honesto.blocos} blocos achados`);

  const mentiroso = await rodar('mentiroso', (o) => (o.match(/Resultado da placa ignorado/g) || []).length >= 5, 60_000);
  assert.ok(mentiroso.ignoradas >= 5, 'resultados falsos foram barrados\n' + mentiroso.out);
  assert.equal(mentiroso.partes, 0, 'nenhum resultado falso virou parte');
  console.log(`✓ motor mentiroso: ${mentiroso.ignoradas} resultados falsos barrados no minerador, 0 enviados`);

  const reserved = await Promise.all(lista.filter((l) => !l.startsWith('#')).map(async addr => toHex(await addressFromText(addr))));
  const esgotado = await rodar('honesto', o => /pool pausada/i.test(o) && /\b0 H\/s/.test(o), 40_000, { reserved });
  assert.match(esgotado.out, /Endereços restantes: 0/);
  assert.match(esgotado.out, /\[ ATENÇÃO \] Pool pausada/);
  assert.match(esgotado.out, /\b0 H\/s/);
  assert.equal(esgotado.partes + esgotado.recusadas + esgotado.blocos, 0);
  console.log('✓ arquivo esgotado: minerador permanece parado, com aviso e zero partes enviadas');
} finally {
  relay.kill();
  rmSync(join(miner, 'enderecos.txt'), { force: true });
  rmSync(join(miner, 'dados'), { recursive: true, force: true });
  for (const f of guardar) renameSync(join(tmp, f), join(miner, f));
}
