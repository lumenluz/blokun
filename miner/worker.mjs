import { parentPort } from 'node:worker_threads';
import argon2 from 'argon2';

const SALT = Buffer.from('blokun/pow/v1');
let jobId = 0;

function le(a, b) {
  for (let i = 0; i < 32; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return true;
}

parentPort.on('message', (m) => {
  if (m.cmd === 'stop') {
    jobId++;
    return;
  }
  if (m.cmd !== 'start') return;

  const myJob = ++jobId;
  const roundId = m.roundId;
  const base = Buffer.from(m.header);
  const target = Buffer.from(m.target);
  const hi = m.hi >>> 0;
  base[73] = (hi >>> 24) & 255;
  base[74] = (hi >>> 16) & 255;
  base[75] = (hi >>> 8) & 255;
  base[76] = hi & 255;

  const opts = {
    raw: true,
    salt: SALT,
    type: argon2.argon2id,
    memoryCost: m.pow?.memoryKiB || 4096,
    timeCost: m.pow?.time || 1,
    parallelism: m.pow?.parallelism || 1,
    hashLength: 32,
  };

  void (async () => {
    let lo = 0;
    let count = 0;
    let last = performance.now();
    const buf = Buffer.from(base);

    while (jobId === myJob) {
      const n = lo >>> 0;
      buf[77] = (n >>> 24) & 255;
      buf[78] = (n >>> 16) & 255;
      buf[79] = (n >>> 8) & 255;
      buf[80] = n & 255;

      const hash = await argon2.hash(buf, opts);
      if (jobId !== myJob) return;

      count++;
      if (le(hash, target)) {
        jobId++;
        parentPort.postMessage({
          type: 'found',
          roundId,
          header: new Uint8Array(buf),
          hash: new Uint8Array(hash),
        });
        return;
      }

      lo = (lo + 1) >>> 0;
      const now = performance.now();
      if (now - last >= 1000) {
        parentPort.postMessage({ type: 'rate', roundId, hashes: count, ms: now - last });
        count = 0;
        last = now;
      }
      if (lo === 0) {
        parentPort.postMessage({ type: 'exhausted', roundId });
        return;
      }
    }
  })().catch((err) => {
    if (jobId === myJob) parentPort.postMessage({ type: 'error', roundId, message: err.message });
  });
});
