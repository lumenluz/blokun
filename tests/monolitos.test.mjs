// Exposição: roda no Node as mesmas contas da página e confere cada peça a partir do bloco real.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ESTREIA, MONOLITOS, RESUMO, pagina } from '../scripts/monolitos.mjs';
import { paginas } from '../scripts/paginas.mjs';
import { compactToTarget, decodeHeader, powHash } from '../src/core/block.js';
import { NETWORKS } from '../src/core/params.js';
import { bytesToBig, toHex } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';

const arq = (f, e) => readFileSync(new URL('../src/monolito/' + f, import.meta.url), e);
const { Monolito, Escultura, Achador } = vm.runInNewContext(`${['semente', 'motor', 'achador'].map((f) => arq(f + '.js', 'utf8')).join('\n')}\n;({ Monolito, Escultura, Achador })`, { crypto, TextEncoder, TextDecoder, Uint8Array, atob, btoa, document: {} });
// os blocos são os da rede oficial: a prova é Argon2id mesmo quando a bateria de testes liga a versão rápida
const net = { ...Object.values(NETWORKS).find((n) => n.id === 'blokun-1'), pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 } }, bin = new Uint8Array(arq('blocos.bin')), P = JSON.parse(arq('provas.json', 'utf8'));

// 1. a cópia é uma cadeia: cada hash depende do anterior, e todo bloco vence o alvo dele
const B = [null]; let prev = bin.slice(0, 32); assert.equal((bin.length - 32) % 86, 0);
for (let i = 32; i < bin.length; i += 86) {
  const o = bin.subarray(i, i + 86), cab = Uint8Array.from([1, ...prev, ...o.subarray(0, 48)]); prev = new Uint8Array(createHash('sha256').update(cab).digest());
  B.push({ h: B.length, cab, x: toHex(prev), sorte: new DataView(o.buffer, o.byteOffset).getFloat32(48), via: o[52], dono: o[52] === 2 ? null : [o[53], o.slice(54)] });
}
const forca = async (b) => { const alvo = compactToTarget(decodeHeader(b.cab).bits), pow = bytesToBig(await powHash(b.cab, net)); assert.ok(pow <= alvo, `#${b.h}: prova de trabalho`); return Number(alvo * 100000n / pow) / 100000; };
const amostra = [...new Set([1, B.length - 1, ...Object.values(RESUMO.melhor), ...Array.from({ length: 150 }, (_, i) => 1 + (i * 7919) % (B.length - 1))])];
for (const h of amostra) { const f = await forca(B[h]); assert.ok(Math.abs(f - B[h].sorte) <= f * 1e-6 + 1e-5, `#${h}: força ${f} e ${B[h].sorte}`); }
console.log(`  ✓ ${B.length - 1} blocos encadeados; prova de trabalho refeita em ${amostra.length}`);

// 2. quem achou: a prova do bloco bate com a cópia, e a de outro bloco é recusada
let recusas = 0; const comProva = Object.keys(P).map(Number);
for (const h of comProva) {
  assert.equal(await Achador.dono(B[h].cab, P[h]), await addressToText(B[h].dono[1], B[h].dono[0]), `#${h}: quem achou`);
  for (const o of comProva) if (o !== h) { await assert.rejects(Achador.dono(B[h].cab, P[h].meta ? { ...P[h], meta: P[o].meta ?? '', lista: P[o].lista ?? '' } : { ...P[h], cb: P[o].cb })); recusas++; }
}
console.log(`  ✓ ${comProva.length} donos provados pelo bloco; ${recusas} trocas de dono recusadas`);

// 3. contagens e chances
assert.equal(ESTREIA, 3488); for (const l of [RESUMO.formas, RESUMO.metais]) assert.equal(l.reduce((s, n) => s + n), RESUMO.total);
assert.equal(Escultura.FORMAS.reduce((s, f) => s + f[1], 0), 10000);
assert.ok(Math.abs(Escultura.CUNHOS.reduce((s, [, , de]) => s + 1 / Escultura.cunho(de).umEm, 0) - 1) < 1e-9, 'as chances dos metais somam 1');
{ const n = 200000, c = Array(12).fill(0); for (let i = 0; i < n; i++) c[Escultura.ler(createHash('sha256').update('t' + i).digest()).familia]++;
  c.forEach((v, f) => { const e = n * Escultura.FORMAS[f][1] / 10000; assert.ok(Math.abs(v - e) < 5 * Math.sqrt(e), `${Escultura.FAMILIAS[f]}: ${v}, esperado ${e}`); }); }
const chaves = (o) => Object.keys(o).sort(); assert.deepEqual(chaves(MONOLITOS.pt.x), chaves(MONOLITOS.en.x)); assert.deepEqual(chaves(MONOLITOS.pt.x.eq), chaves(MONOLITOS.en.x.eq));
console.log('  ✓ 200.000 sorteios seguem a chance escrita de cada forma');

// 4. a página roda um programa só, não toca na carteira e não traz peça pronta
const arquivos = paginas();
for (const cod of ['pt', 'en']) {
  const html = pagina(cod, () => ''), csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1], prog = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(prog.length, 2); assert.ok(csp.includes(`script-src ${prog.map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ')}; worker-src blob:;`));
  assert.ok(csp.includes('connect-src wss://relay.blokun.org;') && !/unsafe-eval|\*/.test(csp)); assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(prog[0][1]), 'nada da carteira');
  assert.ok(!/<img|\.webp|\.png\)/.test(html.slice(html.indexOf('<body'))), 'nenhuma peça é imagem pronta'); for (const [, f] of html.matchAll(/url\(\/([^)]+)\)/g)) assert.ok(arquivos.has(f), f);
  assert.ok(Buffer.byteLength(html) < 600_000, 'página leve');
}
// até a primeira nascer, o site leva só a espera: um programa, sem bloco, dono ou preço de ninguém
for (const cod of ['pt', 'en']) {
  const html = arquivos.get(MONOLITOS[cod].caminho + 'index.html'), csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1], prog = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]; assert.equal(prog.length, 1);
  assert.ok(csp.includes(`script-src 'sha256-${createHash('sha256').update(prog[0][1]).digest('base64')}' 'self' https://blokun.org/arte/galeria.js; worker-src blob:; frame-src 'self' https://blokun.org/arte/;`) && csp.includes('connect-src wss://relay.blokun.org;') && !/unsafe-eval|\*/.test(csp)); assert.ok(prog[0][1].includes('MARCOS=[3200,3488]'));
  assert.ok(!/CADEIA=|blk1|localStorage|sessionStorage|indexedDB|document\.cookie/.test(prog[0][1])); assert.ok(!/webgl/i.test(prog[0][1]), 'a espera não usa a placa de vídeo'); assert.ok(Buffer.byteLength(html) < 60_000);
}
// a galeria dos cards vem à parte, só quando pode haver peça nascida: não toca em nada guardado e não traz peça pronta
{ const g = arquivos.get('arte/galeria.js'), html = arquivos.get('pt/exposicao/index.html'); assert.ok(html.includes(`/arte/galeria.js?v=${createHash('sha256').update(g).digest('hex').slice(0, 12)}`), 'página e galeria da mesma versão');
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie|\beval\(|new Function/.test(g), 'nada da carteira'); assert.ok(Buffer.byteLength(g) < 220_000, 'leve'); assert.ok(!/data:image/.test(g)); }
// as prévias da espera são as únicas prontas: doze pequenas, que juntas pesam menos que uma foto. A peça que nasce continua calculada.
let leves = 0; for (let f = 0; f < 12; f++) { leves += arquivos.get(`previas/${f}.webp`).length; assert.ok(arquivos.get(`previas/${f}-g.webp`).length < 60_000); } assert.ok(leves < 130_000, `${leves} bytes`);
const app = readFileSync(new URL('../src/ui/universe.js', import.meta.url), 'utf8');
assert.ok(app.includes("sandbox:'allow-scripts'") && !app.includes('allow-same-origin'), 'dentro do app, a exposição fica isolada da carteira');
console.log('  ✓ páginas em português e inglês, isoladas da carteira; peça que nasce nunca é imagem pronta');
