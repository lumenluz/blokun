// Atualiza a cópia dos blocos usada pela prévia da exposição (src/monolito/blocos.bin). Só leitura da rede:
//   node scripts/monolitos-dados.mjs
// Cada bloco ocupa 86 bytes: raiz de Merkle 32 | hora 4 | alvo 4 | nonce 8 | força da prova float32 | origem 1 | tipo 1 | endereço 32.
// O hash do bloco anterior não vai no arquivo: a página refaz a cadeia de hashes desde o início. Origem: 0 solo, 1 pool, 2 pool sem prova guardada.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { bytesEqual, bytesToBig, fromBase64, toHex } from '../src/core/bytes.js';
import { compactToTarget, decodeBlock, decodeHeader, powHash } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { NETWORKS } from '../src/core/params.js';
import { decodeLista, decodeParte, encodeMeta } from '../src/pool/parte.js';

const NET = Object.values(NETWORKS).find((n) => n.id === 'blokun-1'), ARQ = new URL('../src/monolito/blocos.bin', import.meta.url), TAM = 86;
if (!isMainThread) {
  const o = [];
  for (const c of workerData) { const h = decodeHeader(c), alvo = compactToTarget(h.bits), p = bytesToBig(await powHash(c, NET)); if (p > alvo) throw new Error('prova de trabalho'); o.push(Number(alvo * 100000n / p) / 100000); }
  parentPort.postMessage(o);
} else {
  const WS = createRequire(new URL('../package.json', import.meta.url))('ws'), w = new WS('wss://relay.blokun.org'), tag = (e, k) => e.tags.find((t) => t[0] === k)?.[1];
  await new Promise((ok, nao) => { w.onopen = ok; w.onerror = () => nao(new Error('sem conexão com o relay')); });
  let n = 0;
  const pedir = (f) => new Promise((ok) => { const id = 'd' + n++, e = [], ouvir = (m) => { const d = JSON.parse(m.data); if (d[1] !== id) return; if (d[0] === 'EVENT') e.push(d[2]); else { w.removeEventListener('message', ouvir); w.send(JSON.stringify(['CLOSE', id])); ok(e); } }; w.addEventListener('message', ouvir); w.send(JSON.stringify(['REQ', id, f])); });
  const porHash = new Map(); let ate;
  for (;;) { const e = await pedir({ kinds: [4747], '#t': [NET.id], limit: 200, ...(ate ? { until: ate } : {}) }), a = porHash.size; for (const x of e) porHash.set(tag(x, 'x'), x); if (e.length < 200) break; const m = Math.min(...e.map((x) => x.created_at)); ate = porHash.size === a ? m - 1 : m; }
  // cadeia principal: da ponta para trás
  const cadeia = []; let x = [...porHash.values()].sort((a, b) => tag(b, 'h') - tag(a, 'h'))[0];
  while (x) { const bytes = fromBase64(x.content); cadeia.unshift({ x: tag(x, 'x'), bytes, cab: bytes.slice(0, 81), h: +tag(x, 'h') }); x = porHash.get(toHex(bytes.slice(1, 33))); }
  if (cadeia[0].h !== 1) throw new Error('faltam blocos antes do #' + cadeia[0].h);
  const antes = existsSync(ARQ) ? readFileSync(ARQ).subarray(32) : null, partes = new Map(), listas = new Map();
  for (let i = 0; i < cadeia.length; i += 50) for (const e of await pedir({ kinds: [4749], '#t': [NET.id], '#x': cadeia.slice(i, i + 50).map((b) => b.x), limit: 50 })) partes.set(tag(e, 'x'), decodeParte(fromBase64(e.content)));
  const raizes = [...new Set([...partes.values()].map((p) => toHex(p.meta.raiz)))];
  for (let i = 0; i < raizes.length; i += 50) for (const e of await pedir({ kinds: [4750], '#x': raizes.slice(i, i + 50), limit: 50 })) listas.set(tag(e, 'x'), fromBase64(e.content));
  w.close();
  const N = os.cpus().length, lotes = Array.from({ length: N }, (_, i) => cadeia.filter((_, k) => k % N === i));
  const forcas = await Promise.all(lotes.map((l) => new Promise((ok, nao) => { const t = new Worker(new URL(import.meta.url), { workerData: l.map((b) => b.cab) }); t.on('message', ok); t.on('error', nao); })));
  lotes.forEach((l, i) => l.forEach((b, k) => { b.forca = forcas[i][k]; }));
  const saida = new Uint8Array(32 + cadeia.length * TAM), conta = [0, 0, 0]; saida.set(cadeia[0].cab.slice(1, 33));
  for (const [i, b] of cadeia.entries()) {
    const { coinbase, outputs } = decodeBlock(b.bytes, { raiz: true }).txs[0].tx, o = saida.subarray(32 + i * TAM, 32 + (i + 1) * TAM), ex = coinbase.extra;
    o.set(b.cab.slice(33, 81)); new DataView(o.buffer, o.byteOffset).setFloat32(48, b.forca);
    let origem = 0, dono = { tipo: outputs[0].type, addr: outputs[0].addr };
    if (ex.length >= 36 && Buffer.from(ex.slice(0, 4)).toString() === 'BKP1') {
      origem = 2; dono = null; const p = partes.get(b.x), l = p && listas.get(toHex(p.meta.raiz));
      if (l && bytesEqual(await sha256(encodeMeta(p.meta)), ex.slice(4, 36)) && bytesEqual(await sha256(l), p.meta.raiz)) { origem = 1; dono = decodeLista(l, { raiz: true })[0]; }
      const v = antes?.subarray(i * TAM, (i + 1) * TAM); // prova que o relay já apagou, mas a cópia anterior conferiu
      if (origem === 2 && v?.length === TAM && v[52] === 1 && bytesEqual(v.subarray(0, 48), o.subarray(0, 48))) { origem = 1; dono = { tipo: v[53], addr: v.subarray(54, 86) }; }
    }
    o[52] = origem; conta[origem]++; if (dono) { o[53] = dono.tipo; o.set(dono.addr, 54); }
  }
  writeFileSync(ARQ, saida); console.log(`✓ ${cadeia.length} blocos · solo ${conta[0]} · pool com prova ${conta[1]} · pool sem prova ${conta[2]} · ${saida.length} bytes`);
}
