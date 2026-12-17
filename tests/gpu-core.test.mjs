// Motor de placa de vídeo (miner/gpu): a referência de CPU do motor, a mesma usada para conferir as placas
// (blokun-gpu --test), tem de dar o mesmo hash que o Argon2id oficial da rede, em blocos reais e aleatórios.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { readBlockRecords } from '../miner/chain-bootstrap.mjs';
import { decodeBlock, powHash, hashMeetsTarget, compactToTarget, HEADER_BYTES } from '../src/core/block.js';
import { NET } from '../src/core/params.js';

const dir = mkdtempSync(join(tmpdir(), 'blokun-gpu-'));
const exe = join(dir, 'teste-cpu');
const g = spawnSync('g++', ['-O2', '-std=c++17', '-Iminer/gpu', 'miner/gpu/teste-cpu.cpp', '-o', exe], { stdio: 'inherit' });
assert.equal(g.status, 0, 'compilar miner/gpu/teste-cpu.cpp (precisa de g++)');

const { records } = readBlockRecords(readFileSync('miner/cadeia-inicial.bin'), NET.maxBlockBytes);
const reais = records.filter((r) => r.height > 0).sort((a, b) => a.height - b.height);
const escolhidos = [reais[0], reais[1], reais[Math.floor(reais.length / 2)], reais.at(-2), reais.at(-1)];
const cabecalhos = escolhidos.map((r) => r.bytes.subarray(0, HEADER_BYTES));
for (let i = 0; i < 4; i++) cabecalhos.push(randomBytes(HEADER_BYTES));
const saida = execFileSync(exe, { input: cabecalhos.map((c) => Buffer.from(c).toString('hex')).join('\n') + '\n' }).toString().trim().split('\n');
assert.equal(saida.length, cabecalhos.length);
for (let i = 0; i < cabecalhos.length; i++) {
  const oficial = Buffer.from(await powHash(new Uint8Array(cabecalhos[i]), NET)).toString('hex');
  assert.equal(saida[i], oficial, `hash do cabeçalho ${i}`);
  if (i < escolhidos.length) {
    const b = decodeBlock(escolhidos[i].bytes);
    assert.ok(hashMeetsTarget(Buffer.from(saida[i], 'hex'), compactToTarget(b.header.bits)), `bloco real #${escolhidos[i].height} atinge o alvo`);
  }
}
console.log(`✓ Motor de placa: referência de CPU igual ao Argon2id oficial em ${escolhidos.length} blocos reais (até #${escolhidos.at(-1).height}) e ${cabecalhos.length - escolhidos.length} aleatórios`);
