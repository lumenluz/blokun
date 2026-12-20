import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { networkParams } from '../lib/networks.mjs';
import { readProjectBatch, PROJECT_BATCH_SIZE } from '../lib/project-addresses.mjs';
import { startNode } from './harness.mjs';

const dir = mkdtempSync(join(tmpdir(), 'blokun-projeto-'));
const signerDir = join(dir, 'signer');
const restoredDir = join(dir, 'restored');
const env = { ...process.env, BLOKUN_SIGNER_PASSPHRASE: 'disposable regression test passphrase' };
const signerPath = new URL('../blokun-signer.mjs', import.meta.url).pathname;
const invoke = (wallet, cmd, ...args) => spawnSync(process.execPath, ['--no-warnings', signerPath, cmd,
  `-dir=${wallet}`, '-network=regtest', ...args], { env, encoding: 'utf8' });
const run = (...args) => {
  const result = invoke(...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const net = networkParams('regtest', { genesisTime: 1 });
const taxa = join(dir, 'taxa.txt');
const doacao = join(dir, 'doacao.txt');
const troco = join(dir, 'troco.txt');

let watcher;
try {
  run(signerDir, 'init');
  const args = ['export-project', '-purpose=pool-fee', '-batch=taxa-001'];
  const failed = invoke(signerDir, ...args, `-out=${join(dir, 'missing', 'taxa.txt')}`);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /ENOENT/);
  run(signerDir, ...args, `-out=${taxa}`);
  run(signerDir, 'export-project', '-purpose=donations', '-batch=doacao-001', `-out=${doacao}`);
  run(signerDir, 'export-project', '-purpose=change', '-batch=troco-001', `-out=${troco}`);

  const a = readProjectBatch(net, taxa);
  const b = readProjectBatch(net, doacao);
  const c = readProjectBatch(net, troco);
  assert.equal(a.batch.from, 0, 'retry after a write failure uses the original reservation');
  assert.equal(b.batch.from, PROJECT_BATCH_SIZE);
  assert.equal(c.batch.from, 2 * PROJECT_BATCH_SIZE);
  assert.equal(new Set([...a.lines, ...b.lines, ...c.lines]).size, 2 * PROJECT_BATCH_SIZE + c.lines.length);
  assert.notEqual(invoke(signerDir, ...args, `-out=${taxa}`).status, 0, 'keeps the original file');
  assert.match(invoke(signerDir, 'export-project', '-purpose=donations', '-batch=taxa-001',
    `-out=${join(dir, 'wrong-purpose.txt')}`).stderr, /another purpose/);
  assert.throws(() => readProjectBatch(networkParams('mainnet'), taxa), /wrong network/);

  const phraseFile = join(dir, 'restore.txt');
  writeFileSync(phraseFile, run(signerDir, 'phrase').trim(), { mode: 0o600 });
  run(restoredDir, 'init', `-restorephrasefile=${phraseFile}`);
  assert.match(invoke(restoredDir, ...args, `-out=${join(dir, 'premature.txt')}`).stderr, /recover all/);
  const mixed = join(dir, 'wrong-owner.txt');
  writeFileSync(mixed, readFileSync(taxa, 'utf8').replace(a.lines[0], b.lines[0]));
  assert.match(invoke(restoredDir, 'recover-project', `-in=${mixed}`).stderr, /does not belong/);
  run(restoredDir, 'recover-project', `-in=${taxa}`);
  run(restoredDir, 'recover-project', `-in=${doacao}`);
  run(restoredDir, 'recover-project', `-in=${troco}`);
  const next = JSON.parse(run(restoredDir, 'export', '-count=2'));
  assert.equal(next[0].index, c.batch.to, 'keeps published and private indexes reserved');

  const watchOptions = { datadir: join(dir, 'watcher'), args: ['-watchonly', '-spendminconf=1'] };
  watcher = await startNode(watchOptions);
  const keys = b.lines.map((address, i) => ({ address, index: b.batch.from + i }));
  assert.equal((await watcher.rpc('blokun_importprojectkeys', keys)).imported, PROJECT_BATCH_SIZE);
  assert.equal((await watcher.rpc('blokun_importprojectkeys', keys.slice(0, 1))).imported, 0);
  await watcher.stop();
  watcher = await startNode(watchOptions);
  await assert.rejects(watcher.rpc('getnewaddress'), /No fresh signer address/);
  assert.equal((await watcher.rpc('blokun_importsignerkeys', [{ address: c.lines[0], index: c.batch.from }])).imported, 1);
  await watcher.rpc('generatetoaddress', 1, keys.at(-1).address);
  await watcher.rpc('generatetoaddress', 11, next[0].address);
  assert.equal((await watcher.rpc('getbalances')).watchonly.trusted, '50.00000000');
  const pkg = await watcher.rpc('blokun_createunsigned', { [next[1].address]: '5' }, 'lote-recuperado');
  assert.equal(pkg.inputs[0].index, b.batch.to - 1);
  const reservations = join(dir, 'reservations.json');
  const unsigned = join(dir, 'unsigned.json');
  const signed = join(dir, 'signed.json');
  writeFileSync(reservations, JSON.stringify(await watcher.rpc('blokun_signerreservations')));
  writeFileSync(unsigned, JSON.stringify(pkg));
  assert.match(invoke(restoredDir, 'sign', `-in=${unsigned}`, `-out=${signed}`, '-yes').stderr, /was restored/);
  run(restoredDir, 'reconcile', `-in=${reservations}`);
  run(restoredDir, 'sign', `-in=${unsigned}`, `-out=${signed}`, '-yes');
  const { txid, hex } = JSON.parse(readFileSync(signed, 'utf8'));
  await watcher.rpc('blokun_submitsigned', txid, hex);
  assert.ok((await watcher.rpc('getrawmempool')).includes(txid));
  console.log('✓ dois lotes de 5.001 endereços, falha de gravação, recuperação e gasto em regtest');
} finally {
  await watcher?.stop();
  rmSync(dir, { recursive: true, force: true });
}
