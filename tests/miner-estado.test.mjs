import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { abrirEstado } from '../miner/estado.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'Blokun Área de teste '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const arquivo = join(dir, 'estado.json');
  const anterior = { 'blokun.nostr.sk': 'a'.repeat(64), reserved: ['endereco-publico'] };
  writeFileSync(arquivo, JSON.stringify(anterior));
  return { arquivo, anterior, ler: () => JSON.parse(readFileSync(arquivo, 'utf8')) };
}

const falha = codigo => Object.assign(new Error('rename bloqueado'), { code: codigo });

test('quatro bloqueios transitórios preservam a cópia antiga e salvam na quinta tentativa', t => {
  const { arquivo, anterior, ler } = fixture(t);
  let chamadas = 0;
  const estado = abrirEstado(arquivo, { pausar() {}, fs: { writeFileSync, renameSync(origem, destino) {
    assert.deepEqual(ler(), anterior);
    if (chamadas++ < 4) throw falha(['EPERM', 'EACCES', 'EBUSY', 'EPERM'][chamadas - 1]);
    renameSync(origem, destino);
  } } });
  estado.set('pool.pool.lista', 'lista');
  assert.equal(chamadas, 5);
  assert.deepEqual(ler(), { ...anterior, 'pool.pool.lista': 'lista' });
});

test('recibos acumulam e uma trava persistente não escapa do callback do relay', t => {
  const { arquivo, anterior, ler } = fixture(t);
  let chamadas = 0, bloqueado = true;
  const agenda = [], avisos = [];
  const estado = abrirEstado(arquivo, {
    pausar() {}, agendar: fn => { agenda.push(fn); return fn; }, cancelar() {},
    avisar: aviso => avisos.push(aviso),
    fs: { writeFileSync, renameSync(origem, destino) {
      chamadas++;
      if (bloqueado) throw falha('EPERM');
      renameSync(origem, destino);
    } },
  });
  for (let i = 0; i < 80; i++) estado.setRecibo('blokun.nostr.ok.teste', String(i));
  assert.equal(chamadas, 0);
  assert.equal(agenda.length, 1);
  agenda.shift()();
  assert.deepEqual(ler(), anterior);
  assert.equal(avisos.length, 1);
  bloqueado = false;
  agenda.shift()();
  assert.deepEqual(ler(), { ...anterior, 'blokun.nostr.ok.teste': '79' });
});

test('erro de disco crítico mantém o arquivo e sinaliza a falha', t => {
  const { arquivo, anterior, ler } = fixture(t);
  const estado = abrirEstado(arquivo, { fs: { writeFileSync, renameSync() { throw falha('ENOSPC'); } } });
  assert.throws(() => estado.set('pool.pool.lista', 'lista'), { code: 'ENOSPC' });
  assert.deepEqual(ler(), anterior);
});

test('Windows real: grava quando outro processo libera o arquivo', { skip: process.platform !== 'win32', timeout: 15_000 }, async t => {
  const { arquivo, anterior, ler } = fixture(t);
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$arquivo = [IO.File]::Open($env:BLOKUN_TEST_ARQUIVO, "Open", "Read", "Read")',
    'try { [Console]::WriteLine("ABERTO"); [void][Console]::ReadLine(); Start-Sleep -Milliseconds 250 } finally { $arquivo.Dispose() }',
  ].join('; ');
  const filho = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, BLOKUN_TEST_ARQUIVO: arquivo }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const encerrado = once(filho, 'exit');
  t.after(() => filho.kill());
  const linhas = createInterface({ input: filho.stdout });
  const [linha] = await Promise.race([once(linhas, 'line'), encerrado]);
  assert.equal(linha, 'ABERTO');
  const temporario = arquivo + '.controle';
  writeFileSync(temporario, '{}');
  assert.throws(() => renameSync(temporario, arquivo), erro => ['EPERM', 'EACCES', 'EBUSY'].includes(erro.code));
  filho.stdin.end('liberar\n');
  abrirEstado(arquivo).set('pool.pool.lista', 'lista');
  assert.deepEqual(ler(), { ...anterior, 'pool.pool.lista': 'lista' });
  const [codigo] = await encerrado;
  assert.equal(codigo, 0);
});
