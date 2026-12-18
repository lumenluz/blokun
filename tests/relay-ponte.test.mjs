// Servidor próprio com POOL=1 repassa as partes recebidas de mineradores para o relay que ele espelha
// (a Cloudflare), e puxa de lá as partes que só chegaram lá.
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

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const POW = { pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 } };
const P1 = 7600 + Math.floor(Math.random() * 80), P2 = P1 + 100;
const dir = mkdtempSync(join(tmpdir(), 'ponte-'));
const env = (port, db, up) => ({ ...process.env, PORT: String(port), DB: join(dir, db), UPSTREAM: up, NET_TAG: 'blokun-1', POOL: '1' });
const nuvem = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: env(P2, 'n.db', ''), stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const proprio = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: env(P1, 'p.db', `ws://127.0.0.1:${P2}`), stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
async function parte(k) {
  const alvo = 1n << 252n;
  const meta = { anterior: new Uint8Array(32), altura: 0, raiz: h32('lista'), bits: targetToCompact(alvo), tios: [] };
  const coinbase = encodeTx({ coinbase: { height: 1, extra: await extraDaParte(meta) }, outputs: [{ value: 50n * 100_000_000n, type: 1, addr: h32('a' + k) }] });
  const merkle = await sha256(coinbase);
  for (let n = 0; ; n++) {
    const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
    const cab = encodeHeader({ prev: h32('p'), merkle, time: 1_800_000_000, bits: targetToCompact(1n << 236n), nonce });
    if (hashMeetsTarget(await powHash(cab, POW), alvo)) return { bytes: encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }), x: toHex(await sha256(cab)) };
  }
}
const abrir = (port) => new Promise((ok) => { const ws = new WebSocket(`ws://127.0.0.1:${port}`); ws.onopen = () => ok(ws); });
const publicar = async (port, p) => {
  const ws = await abrir(port);
  const ev = await makeEvent(h32('sk' + p.x), 4749, [['t', 'blokun-1'], ['x', p.x], ['h', '0']], toBase64(p.bytes));
  const ok = await new Promise((r) => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'OK') r(d[2]); }; ws.send(JSON.stringify(['EVENT', ev])); });
  ws.close(); return { ok, id: ev.id };
};
const tem = async (port, id) => {
  const ws = await abrir(port);
  const r = await new Promise((ok) => { let achou = false; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'EVENT') achou = true; if (d[0] === 'EOSE') ok(achou); }; ws.send(JSON.stringify(['REQ', 's', { ids: [id] }])); });
  ws.close(); return r;
};
try {
  const a = await publicar(P1, await parte(1));
  assert.equal(a.ok, true);
  let chegou = false;
  for (let i = 0; i < 40 && !chegou; i++) { await new Promise((r) => setTimeout(r, 250)); chegou = await tem(P2, a.id); }
  assert.ok(chegou, 'parte recebida pelo servidor próprio chegou à Cloudflare');
  const b = await publicar(P2, await parte(2));
  assert.equal(b.ok, true);
  let voltou = false;
  for (let i = 0; i < 40 && !voltou; i++) { await new Promise((r) => setTimeout(r, 250)); voltou = await tem(P1, b.id); }
  assert.ok(voltou, 'parte que só chegou à Cloudflare foi puxada pelo servidor próprio');
  console.log('✓ ponte da pool: servidor próprio ↔ Cloudflare nos dois sentidos');
} finally { proprio.kill(); nuvem.kill(); }
