// Mede: gerar chave, assinar e conferir W-OTS+ nível 5; projeta um bloco cheio (256 KB ≈ 227 entradas).
import { wotsKeygen, wotsSign, wotsAddressFromSig, SIG_BYTES } from '../../src/core/wots.js';
const now = () => performance.now();
export async function bench(log = console.log) {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const K = 12, out = {};
  let t = now(); const keys = []; for (let i = 0; i < K; i++) keys.push(await wotsKeygen(master, i)); out.keygenMs = (now() - t) / K;
  const sigs = []; t = now();
  for (let i = 0; i < K; i++) { const d = crypto.getRandomValues(new Uint8Array(32)); sigs.push([await wotsSign(master, i, d), d, keys[i].address]); }
  out.signMs = (now() - t) / K;
  const N = 120; t = now(); let ok = 0;
  for (let i = 0; i < N; i++) { const [s, d, a] = sigs[i % K]; const got = await wotsAddressFromSig(s, d); if (got.every((b, j) => b === a[j])) ok++; }
  out.verifyMs = (now() - t) / N; out.verifyOk = ok === N;
  const inputs = Math.floor(262144 / (SIG_BYTES + 33));
  out.fullBlockInputs = inputs; out.fullBlockSec = (inputs * out.verifyMs) / 1000;
  out.fullBlock1MBSec = (Math.floor(1048576 / (SIG_BYTES + 33)) * out.verifyMs) / 1000;
  log(JSON.stringify(out));
  return out;
}

/** Bloco cheio conferido de uma vez (Promise.all), com ou sem os workers. */
export async function benchBlock(log = console.log) {
  const master = crypto.getRandomValues(new Uint8Array(32));
  const sigs = [];
  for (let i = 0; i < 8; i++) { const d = crypto.getRandomValues(new Uint8Array(32)); sigs.push([await wotsSign(master, i, d), d]); }
  const inputs = Math.floor(262144 / (SIG_BYTES + 33));
  const t = now();
  await Promise.all(Array.from({ length: inputs }, (_, i) => wotsAddressFromSig(sigs[i % 8][0], sigs[i % 8][1])));
  const r = { inputs, blockSec: (now() - t) / 1000, workers: globalThis.__blokunVerifyPool?.workers.length || 0 };
  log(JSON.stringify(r));
  return r;
}
