// Relay próprio confere a prova de trabalho (Argon2id) das partes antes de guardar (auditoria C3).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, targetToCompact, hashMeetsTarget, powHash } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { toHex, toBase64 } from '../src/core/bytes.js';
import { extraDaParte, encodeParte } from '../src/pool/parte.js';
import { makeEvent } from '../src/transport/nostr.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const POW = { pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 } };
const PORT = 7700 + Math.floor(Math.random() * 80);
const srv = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: { ...process.env, PORT: String(PORT), DB: join(mkdtempSync(join(tmpdir(), 'rp-')), 'r.db'), UPSTREAM: '', NET_TAG: 'blokun-1', POOL: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => { log += d; });
await new Promise((r) => setTimeout(r, 1500));
try {
  assert.match(log, /prova de trabalho conferida/, 'relay carregou o Argon2id');
  const bitsRede = targetToCompact(1n << 236n);
  async function parte(alvo, valida, k) {
    const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('lista'), bits: targetToCompact(alvo), tios: [] };
    const coinbase = encodeTx({ coinbase: { height: 1, extra: await extraDaParte(meta) }, outputs: [{ value: 50n * 100_000_000n, type: 1, addr: h32('a') }] });
    const merkle = await sha256(coinbase);
    for (let n = k; ; n++) {
      const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
      const cab = encodeHeader({ prev: h32('p'), merkle, time: 1_800_000_000, bits: bitsRede, nonce });
      if (hashMeetsTarget(await powHash(cab, POW), alvo) === valida) return { bytes: encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }), x: toHex(await sha256(cab)) };
    }
  }
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  await new Promise((r) => (ws.onopen = r));
  const respostas = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'OK') respostas.set(d[1], d); };
  const enviar = async (p) => {
    const ev = await makeEvent(h32('sk'), 4749, [['t', 'blokun-1'], ['x', p.x], ['h', '0']], toBase64(p.bytes));
    ws.send(JSON.stringify(['EVENT', ev]));
    for (let i = 0; i < 50 && !respostas.has(ev.id); i++) await new Promise((r) => setTimeout(r, 100));
    return respostas.get(ev.id);
  };
  const boa = await enviar(await parte(1n << 252n, true, 0));
  assert.equal(boa[2], true, 'parte com prova válida é guardada: ' + boa[3]);
  const falsa = await enviar(await parte(1n << 252n, false, 1000));
  assert.equal(falsa[2], false); assert.match(falsa[3], /prova de trabalho/);
  const facilima = await enviar(await parte((1n << 236n) * 2_000_000n, true, 2000));
  assert.equal(facilima[2], false); assert.match(facilima[3], /fácil demais/);
  ws.close();
  console.log('✓ relay próprio: guarda parte com Argon2id válido; recusa prova falsa e alvo fácil demais');
} finally { srv.kill(); }
