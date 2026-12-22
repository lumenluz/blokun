// Medição local do impacto de verificação em tarefas de leitura do relay.
// Compara a mesma carga Argon2id no processo de leitura e em um Worker dedicado.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { setImmediate } from 'node:timers/promises';
import { powHash } from '../src/core/block.js';
import { NETWORKS } from '../src/core/params.js';
import { readBlockRecords } from '../miner/chain-bootstrap.mjs';

const net = NETWORKS.principal;
const data = readFileSync(new URL('../miner/cadeia-inicial.bin', import.meta.url));
const { records } = readBlockRecords(data, net.maxBlockBytes);
const checks = 64;
const probesPerRound = 120;

async function workload() {
  for (const { bytes } of records.slice(0, checks)) {
    await powHash(bytes.subarray(0, 81), net);
    await setImmediate();
  }
}

if (!isMainThread) {
  parentPort.once('message', async () => {
    await workload();
    parentPort.postMessage('done');
  });
  parentPort.postMessage('ready');
} else {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE events (kind INTEGER, height INTEGER, body BLOB)');
  const put = db.prepare('INSERT INTO events VALUES (?, ?, ?)');
  for (const record of records) put.run(4747, record.height, record.bytes);
  for (let n = 0; n < 64; n++) put.run(4748, n, records[n].bytes);
  const query = db.prepare('SELECT body FROM events WHERE kind = ? ORDER BY height DESC LIMIT 32');

  async function measure(isolate) {
    let worker;
    if (isolate) {
      worker = new Worker(new URL(import.meta.url));
      await new Promise((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
      });
    }
    const probes = [];
    const start = performance.now();
    for (let i = 1; i <= probesPerRound; i++) {
      const requested = start + i * 5;
      probes.push(new Promise(resolve => setTimeout(() => {
        const kind = i % 2 ? 4747 : 4748;
        query.all(kind);
        resolve({ kind, ms: Math.max(0, performance.now() - requested) });
      }, Math.max(1, requested - performance.now()))));
    }
    const pool = worker
      ? new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); worker.postMessage('start'); })
      : workload();
    const [times] = await Promise.all([Promise.all(probes), pool]);
    if (worker) await worker.terminate();
    return times;
  }

  const before = [], after = [];
  for (let n = 0; n < 3; n++) {
    before.push(...await measure(false));
    after.push(...await measure(true));
  }
  const p95 = (values, kind) => {
    const sorted = values.filter(x => x.kind === kind).map(x => x.ms).sort((a, b) => a - b);
    return Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2));
  };
  console.log(JSON.stringify({
    environment: 'Node local, SQLite em memória, sem rede',
    rounds: 3, workPerRound: checks, readsPerRound: probesPerRound,
    p95Ms: {
      blocks: { shared: p95(before, 4747), isolated: p95(after, 4747) },
      payments: { shared: p95(before, 4748), isolated: p95(after, 4748) },
    },
  }, null, 2));
  db.close();
}
