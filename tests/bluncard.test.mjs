// Bluncard: cartas saídas dos blocos, sorteio sem lado, duelo a dois em rede ruim, trapaça, canal assinado e isolamento da carteira.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { marca } from '../scripts/bluncard-montar.mjs';
import { cartas } from '../scripts/bluncard-cartas.mjs';
import { acaso, julga, sorteia } from '../src/bluncard/sorte.js';
import { baralha, codigoNovo, Mesa2, valida } from '../src/bluncard/mesa2.js';
import { BLUN, degrau, le, texto } from '../src/bluncard/valor.js';
import { limpaBluncard } from '../src/ui/bluncard-moldura.js';
vm.runInThisContext(readFileSync('src/vendor/noble-schnorr.js', 'utf8'));
const { abreCanal, assina, confere, KIND_JOGO } = await import('../src/bluncard/canal.js');

assert.ok(readFileSync('src/bluncard/pronto.js', 'utf8').startsWith('// fontes ' + marca()), 'pronto.js está velho: rode node scripts/bluncard-montar.mjs');
const LISTA = JSON.parse(readFileSync('src/bluncard/cartas.json', 'utf8')); assert.deepEqual(LISTA, JSON.parse(JSON.stringify(cartas()))); assert.equal(LISTA.length, 72);
for (const p of ['holo', 'retrato']) assert.deepEqual(readdirSync('src/bluncard/' + p).map((f) => parseInt(f)).sort((a, b) => a - b), LISTA.map((c) => c[0]));
const C = LISTA.map(([h, f, m, a, d]) => ({ h, f, m, a, d })); console.log('  ✓ 72 cartas iguais às que os blocos geram, e o programa pronto é o destas fontes');

for (let n = 1; n <= 5; n++) {
  const N = 20000, v = [0, 0, 0], vezes = {}; let ataque = 0; for (let i = 0; i < N; i++) { const l = sorteia(C, n); assert.equal(new Set(l.flat().map((c) => c.h)).size, 2 * n); for (const c of l.flat()) { ataque += c.p === 0; vezes[c.h] = (vezes[c.h] ?? 0) + 1; } v[julga(l).vence + 1]++; }
  assert.ok(Math.abs(v[1] - v[2]) / Math.sqrt(N) < 5, `lado favorecido com ${n}`); assert.ok(Math.abs(ataque / (2 * n * N) - .5) < .02); const e = 2 * n * N / 72; assert.ok(Object.values(vezes).every((q) => Math.abs(q - e) < 7 * Math.sqrt(e)));
}
for (let i = 0; i < 200; i++) assert.ok([0, 1, 2].includes(acaso(3)));
{ const c = (a, d, p) => ({ a, d, p }), r = julga([[c(2000, 1, 0), c(1000, 1, 0)], [c(1000, 1, 0), c(1, 1100, 1)]]); assert.deepEqual([r.placar, r.vence, r.desempate], [[1, 1], 0, true]); assert.equal(julga([[c(5, 1, 0)], [c(1, 5, 1)]]).vence, -1); }
console.log('  ✓ 100.000 sorteios: os dois lados com a mesma chance, sem carta repetida');

let q = 7;
const R = () => (q = q * 48271 % 2147483647) / 2147483647;
const espera = () => new Promise((r) => setImmediate(r));
class Rede {
  fila = [];
  no = [];
  log = [];
  perda = 0;
  constructor(p) {
    this.perda = p;
  }
  manda(de, m) {
    const s = JSON.stringify(m);
    this.log.push(m);
    for (const x of this.no) if (x !== de) {
      if (R() < this.perda) continue;
      this.fila.push([x, s]);
      if (R() < 0.15) this.fila.push([x, s]);
    }
  }
  async passo() {
    while (this.fila.length) {
      const i = Math.floor(R() * Math.min(4, this.fila.length)), [x, s] = this.fila.splice(i, 1)[0];
      await x.recebe(JSON.parse(s));
    }
  }
}
function par(perda, sa = 1e10, sb = 1e10, n = 3) {
  const net = new Rede(perda), fim = [[], []];
  const cria = (papel, k, saldo) => {
    const m = new Mesa2({ papel, codigo: "ABC234", n, saldo: () => saldo + fim[k].reduce((t, f) => t + f.ganho, 0), manda: (e) => net.manda(m, e), fim: (f) => fim[k].push({ ...f, ganho: 0 }) });
    net.no.push(m);
    return m;
  };
  return { net, fim, a: cria("a", 0, sa), b: cria("b", 1, sb) };
}
let rodadas = 0, vit = [0, 0, 0];
for (let t = 0; t < 120; t++) {
  const { net, fim, a, b } = par([0, 0.2, 0.5, 0.8][t % 4], 1e10, 1e10, 1 + t % 5);
  for (let k = 1; k <= 6; k++) {
    let g = 0;
    while (fim[0].length < k || fim[1].length < k) {
      assert(g++ < 4e3, "parou");
      a.pulsa();
      b.pulsa();
      await net.passo();
      if (R() < 0.1 && !a.c && fim[0].length < k) a.propoe(Math.floor(R() * 1e9));
      if (R() < 0.1 && !b.c && fim[1].length < k) b.propoe(Math.floor(R() * 1e9));
      if (a.par && fim[0].length < k && !a.c && R() < 0.5) await a.aceita();
      if (b.par && fim[1].length < k && !b.c && R() < 0.5) await b.aceita();
      if (R() < 0.02) a.desiste();
      await espera();
    }
    const x = fim[0][k - 1], y = fim[1][k - 1];
    assert.equal(x.semente, y.semente);
    assert.equal(x.valor, y.valor);
    assert.equal(x.n, y.n);
    assert.equal(x.r, y.r);
    const la = await baralha(C, x.n, x.semente, "a"), lb = await baralha(C, y.n, y.semente, "b");
    assert.deepEqual(la.map((l) => l.map((c) => [c.h, c.p])), lb.slice().reverse().map((l) => l.map((c) => [c.h, c.p])));
    const ja = julga(la), jb = julga(lb);
    assert(ja.vence === -1 ? jb.vence === -1 : ja.vence === 1 - jb.vence);
    vit[ja.vence + 1]++;
    rodadas++;
  }
  const visto = {};
  for (const m of net.log) {
    if (m.s) assert(visto[(m.papel === "a" ? "b" : "a") + m.r + ":" + m.ver], "abriu antes do lacre");
    if (m.c) visto[m.papel + m.r + ":" + m.ver] = 1;
  }
}
console.log(rodadas, "duelos a dois iguais nos dois lados, com até 80% das mensagens perdidas");
{
  const { net, a, b } = par(0);
  let pego = "";
  a.erro = (e) => pego = e;
  for (let i = 0; i < 4; i++) {
    a.pulsa();
    b.pulsa();
    await net.passo();
  }
  await a.aceita();
  await b.aceita();
  const m = b.manda;
  b.manda = (e) => m(e.s ? { ...e, s: "0".repeat(64) } : e);
  for (let i = 0; i < 6; i++) {
    a.pulsa();
    b.pulsa();
    await net.passo();
    await espera();
  }
  assert.equal(pego, "trapaca");
}
{
  const { net, a, b } = par(0, 1e10, 5e8);
  for (let i = 0; i < 4; i++) {
    a.pulsa();
    b.pulsa();
    await net.passo();
  }
  a.propoe(9e9);
  assert.equal(a.valor, 5e8);
  const c = new Mesa2({ papel: "b", codigo: "ABC234", n: 3, saldo: () => 1, manda: (e) => net.manda(c, e), fim() {
  } });
  let cheia = "";
  c.erro = (e) => cheia = e;
  net.no.push(c);
  for (let i = 0; i < 4; i++) {
    c.pulsa();
    a.pulsa();
    b.pulsa();
    await net.passo();
  }
  assert.equal(cheia, "cheia");
  assert.equal(a.par, b.de);
  for (const x of [null, 1, "x", [], {}, { v: 1 }, { ...a.estado(), valor: -5 }, { ...a.estado(), valor: 1.5 }, { ...a.estado(), n: 9 }, { ...a.estado(), s: "<img>" }, { ...a.estado(), de: {} }]) {
    assert.equal(valida(x), false);
    await b.recebe(x);
  }
}
assert(/^[A-HJ-NP-Z2-9]{6}$/.test(codigoNovo()));
{
  const v = [0, 0, 0], N = 6e3;
  for (let i = 0; i < N; i++) {
    const b = new Uint8Array(32);
    crypto.getRandomValues(b);
    v[julga(await baralha(C, 3, Buffer.from(b).toString("hex"), "a")).vence + 1]++;
  }
  assert(Math.abs(v[1] - v[2]) / Math.sqrt(N) < 4);
  console.log("lado a", (100 * v[1] / N).toFixed(1) + "%, lado b", (100 * v[2] / N).toFixed(1) + "%");
}
assert.equal(le("1,5", "blun"), 1.5 * BLUN);
assert.equal(le("0.00000001", "blun"), 1);
assert.equal(le("0,1", "blun"), 1e7);
assert.equal(le("1.000,25", "blun"), 1000.25 * BLUN);
assert.equal(le("0,000000001", "blun"), null);
assert.equal(le("-1", "blun"), null);
assert.equal(le("abc", "blun"), null);
assert.equal(le("", "blun"), null);
assert.equal(le("1.500", "kostab"), 1500);
assert.equal(le("0,29", "blun"), 29e6);
assert.equal(degrau(BLUN, true, "blun", 1e12), 2 * BLUN);
assert.equal(degrau(BLUN, true, "blun", 1.5 * BLUN), 1.5 * BLUN);
assert.equal(degrau(1, false, "kostab", 1e9), 0);
assert.equal(texto(500, "pt-BR"), "500 Kostab");
assert.equal(texto(-BLUN, "pt-BR"), "-1 BLUN");
console.log("valores ok");

{ // canal: assinatura, código da mesa e lixo
  const sk = new Uint8Array(32).fill(7), outro = new Uint8Array(32).fill(9), e = await assina(sk, 'sala', { de: '', v: 1 }), de = e.pubkey.slice(0, 16), bom = await assina(sk, 'sala', { de, v: 1 });
  assert.deepEqual(await confere(bom, 'sala'), { de, v: 1 }); assert.equal(await confere(e, 'sala'), null, 'remetente sem nome'); assert.equal(await confere(await assina(outro, 'sala', { de, v: 1 }), 'sala'), null, 'outra chave se passando pelo rival');
  for (const x of [null, {}, { ...bom, content: bom.content.replace('1', '2') }, { ...bom, kind: 1 }, { ...bom, sig: '0'.repeat(128) }, { ...bom, tags: [['t', 'x']] }, { ...bom, content: 'x'.repeat(2000) }]) assert.equal(await confere(x, 'sala'), null); assert.equal(await confere(bom, 'outra'), null);
  assert.ok(KIND_JOGO >= 20000 && KIND_JOGO < 30000, 'mensagem passageira: o relay não guarda');
  // Três relays de mentira: um mudo, um que cai e volta, um que repete tudo e joga lixo.
  const casas = {}; class WS { constructor(u) { this.u = u; if (u === 'mudo') return; (casas[u] ??= new Set()).add(this); setTimeout(() => this.onopen?.(), 2); } send(m) { const d = JSON.parse(m); if (d[0] === 'REQ') { this.f = d[2]; assert.deepEqual(d[2].kinds, [KIND_JOGO]); assert.ok(!m.includes('ABC234'), 'o relay não vê o código'); return; } for (const w of casas[this.u]) for (let i = 0; i < (this.u === 'eco' ? 2 : 1); i++) { w.onmessage?.({ data: JSON.stringify(['EVENT', 'mesa', d[1]]) }); if (this.u === 'eco') w.onmessage?.({ data: '{lixo' }); } } close() { casas[this.u]?.delete(this); } }
  const fim = [[], []], ms = ['a', 'b'].map((papel, i) => new Mesa2({ papel, codigo: 'ABC234', n: 3, valor: 5e8, saldo: () => 1e10, manda: (x) => cs[i]?.manda(x), fim: (f) => fim[i].push(f) })), cs = []; for (const m of ms) { const c = await abreCanal('ABC234', (x) => m.recebe(x), { relays: ['mudo', 'cai', 'eco'], WS, prazo: 500 }); m.de = c.de; cs.push(c); }
  for (let k = 0; k < 40 && !(fim[0].length && fim[1].length); k++) { ms.forEach((m) => { m.pulsa(); if (m.par) m.aceita(); }); if (k === 1) for (const w of [...casas.cai]) w.onclose?.(); await new Promise((r) => setTimeout(r, 30)); }
  assert.equal(fim[0][0].semente, fim[1][0].semente); assert.equal(fim[0][0].valor, 5e8); cs.forEach((c) => c.fecha()); assert.equal(await abreCanal('ABC234', () => {}, { relays: ['mudo'], WS, prazo: 20 }), null, 'sem relay, avisa'); console.log('  ✓ canal assinado: mensagem falsa não entra, e basta um relay vivo');
}
{ // a página de fora só aceita os quatro campos do treino
  assert.deepEqual(limpaBluncard({ saldo: 5, aposta: 1e8, tam: 3, un: 'kostab' }), { saldo: 5, aposta: 1e8, tam: 3, un: 'kostab' }); for (const x of [null, 1, 'a', [], { saldo: -1, tam: 9, un: 'x', aposta: 1.5, 'blokun.wallet': 1 }, { saldo: '<b>' }, { __proto__: { saldo: 1 }, tam: '3' }]) assert.deepEqual(Object.keys(limpaBluncard(x)).filter((k) => k !== 'saldo'), []);
  execFileSync(process.execPath, ['scripts/build-standalone.mjs'], { stdio: 'pipe' });
  for (const p of ['pt', 'en']) {
    const fora = readFileSync(`dist/${p}/bluncard/index.html`, 'utf8'), jogo = readFileSync(`dist/${p}/bluncard/jogo.html`, 'utf8'); assert.match(fora, /<iframe id="jogo"[^>]* sandbox="allow-scripts"/); assert.ok(!/allow-same-origin/.test(fora)); assert.match(fora, /default-src 'none'/);
    const csp = jogo.match(/Content-Security-Policy" content="([^"]+)"/)[1]; assert.match(csp, /default-src 'none'/); assert.ok(!/script-src[^;]*unsafe/.test(csp)); assert.ok(!csp.includes('relay.blokun.org'), 'o jogo não usa o relay da moeda'); assert.equal((jogo.match(/<script/g) || []).length, 2);
    assert.ok(!/localStorage|indexedDB/.test(readFileSync('src/bluncard/pronto.js', 'utf8')), 'o jogo não mexe em armazenamento'); for (const t of ['De verdade', 'Aposta de verdade', 'Real stakes']) assert.ok(!jogo.includes(t) && !fora.includes(t));
  }
  assert.ok(!readFileSync('dist/sw.js', 'utf8').includes('bluncard'), 'a carteira instalada não guarda o jogo'); console.log('  ✓ jogo numa moldura isolada, sem acesso à carteira nem ao relay da moeda');
}
