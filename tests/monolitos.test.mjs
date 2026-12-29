// Prévia da exposição Monolitos: roda no Node o mesmo programa da página e confere cada peça a partir do bloco real.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ESTREIA, MONOLITOS } from '../scripts/monolitos.mjs';
import { paginas } from '../scripts/paginas.mjs';
import { compactToTarget, decodeHeader, powHash } from '../src/core/block.js';
import { NETWORKS } from '../src/core/params.js';
import { bytesToBig } from '../src/core/bytes.js';

const ler = (f) => readFileSync(new URL('../src/monolito/' + f, import.meta.url), 'utf8');
const { Monolito, Escultura, Achador } = vm.runInNewContext(`${['semente', 'motor', 'card', 'achador'].map((f) => ler(f + '.js')).join('\n')}\n;({ Monolito, Escultura, Card, Achador })`, { crypto, TextEncoder, TextDecoder, Uint8Array, atob, btoa, document: {} });
const D = JSON.parse(ler('dados.json')), net = Object.values(NETWORKS).find((n) => n.id === 'blokun-1');

for (const b of D.blocos) {
  const cab = Monolito.bytes(b.c), h = decodeHeader(cab);
  assert.equal(createHash('sha256').update(cab).digest('hex'), b.x, `#${b.h}: hash`);
  assert.equal(h.time, b.t); assert.equal(Escultura.ler(await Monolito.seedDe(b.x)).familia, b.f, `#${b.h}: forma`);
  const alvo = compactToTarget(h.bits), pow = bytesToBig(await powHash(cab, net));
  assert.ok(pow <= alvo); assert.equal(Number(alvo * 100000n / pow) / 100000, b.sorte, `#${b.h}: força da prova`);
  assert.equal(await Achador.dono(cab, D.provas[b.h]), b.dono, `#${b.h}: quem achou`);
}
console.log(`  ✓ ${D.blocos.length} peças: forma, metal e quem achou saem do bloco`);

let recusas = 0;
for (const a of D.blocos) for (const o of D.blocos) if (a !== o) {
  const p = D.provas[a.h], q = D.provas[o.h];
  await assert.rejects(Achador.dono(Monolito.bytes(a.c), p.meta ? { ...p, meta: q.meta ?? '', lista: q.lista ?? '' } : { ...p, cb: q.cb }), `#${a.h} com a prova do #${o.h}`); recusas++;
}
console.log(`  ✓ ${recusas} tentativas de trocar quem achou, todas recusadas`);

assert.equal(ESTREIA, 5216); assert.equal(Object.values(D.formas).reduce((s, n) => s + n), D.total); assert.equal(Object.values(D.cunhos).reduce((s, n) => s + n), D.total);
assert.ok(Math.abs(Escultura.CUNHOS.reduce((s, [, , de]) => s + 1 / Escultura.cunho(de).umEm, 0) - 1) < 1e-9, 'as chances dos metais somam 1');
assert.deepEqual(Object.keys(MONOLITOS.pt.x).sort(), Object.keys(MONOLITOS.en.x).sort());

const arquivos = paginas();
for (const cod of ['pt', 'en']) {
  const html = arquivos.get(MONOLITOS[cod].caminho + 'index.html'), csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1], programas = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(programas.length, 1); assert.ok(csp.includes(`script-src 'sha256-${createHash('sha256').update(programas[0][1]).digest('base64')}'`), 'só o programa desta página roda');
  assert.ok(csp.includes("connect-src https://relay.blokun.org;") && !/unsafe-eval|\*/.test(csp));
  assert.ok(!/localStorage|indexedDB|cookie|BLOKUN_WALLET/i.test(programas[0][1]), 'a prévia não toca em nada da carteira');
  assert.ok(!/<img|\.webp|\.png\)/.test(html.slice(html.indexOf('<body'))), 'nenhuma peça é imagem pronta');
  for (const [, f] of html.matchAll(/url\(\/([^)]+)\)/g)) assert.ok(arquivos.has(f), f);
  assert.ok(Buffer.byteLength(html) < 200_000, 'página leve');
}
console.log('  ✓ páginas em português e inglês: um só programa, sem carteira e sem imagem pronta');
