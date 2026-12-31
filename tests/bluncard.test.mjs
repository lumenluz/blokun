// Bluncard: cartas saídas dos blocos, jogada lacrada, duelo a dois em rede ruim, trapaça, canal assinado e isolamento da carteira.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { marca } from '../scripts/bluncard-montar.mjs';
import { cartas } from '../scripts/bluncard-cartas.mjs';
import { acaso, acerta, julga, robo } from '../src/bluncard/regras.js';
import { codigoNovo, Mesa2, valida } from '../src/bluncard/mesa2.js';
import { BLUN, degrau, le, texto } from '../src/bluncard/valor.js';
import { compara } from '../src/bluncard/compara.js';
import { limpaBluncard } from '../src/ui/bluncard-moldura.js';
vm.runInThisContext(readFileSync('src/vendor/noble-schnorr.js', 'utf8'));
const { abreCanal, assina, confere, KIND_JOGO } = await import('../src/bluncard/canal.js');

assert.ok(readFileSync('src/bluncard/pronto.js', 'utf8').startsWith('// fontes ' + marca()), 'pronto.js está velho: rode node scripts/bluncard-montar.mjs');
const LISTA = JSON.parse(readFileSync('src/bluncard/cartas.json', 'utf8')); assert.deepEqual(LISTA, JSON.parse(JSON.stringify(await cartas()))); assert.equal(LISTA.length, 72);
assert.deepEqual(readdirSync('src/bluncard/moeda'), ['0.webp']); for (const p of ['holo', 'holop', 'retrato']) assert.deepEqual(readdirSync('src/bluncard/' + p).map((f) => parseInt(f)).sort((a, b) => a - b), LISTA.map((c) => c[0]));
const C = LISTA.map(([h, f, m, g]) => ({ h, f, m, g })), existe = (h) => C.some((c) => c.h === h), joga = (n) => robo(C, [], n), poe = (l) => l.map(([h, p]) => ({ ...C.find((c) => c.h === h), p })); console.log('  ✓ 72 cartas iguais às que os blocos geram, e o programa pronto é o destas fontes');

{ // A comparação do verso: cada item aponta para o lado certo, e o que ela promete é o que o combate faz.
  const T = LISTA.map(([h, f, m, g, , , , familia, nivel, chance]) => ({ h, f, m, g, familia, nivel, chance })); let vistos = new Set();
  for (const en of [false, true]) for (const a of T) for (const b of T) for (let p = 0; p < 9; p++) {
    if (a.h === b.h) continue; const cs = [{ ...a, p: p % 3 }, { ...b, p: Math.floor(p / 3) }], c = julga([[cs[0]], [cs[1]]]).colunas[0], l = compara(cs, c, en), [rar, met, pro, jog] = l;
    assert.deepEqual(l.map((x) => x.id), ['raridade', 'metal', 'forca', 'jogada']); vistos.add(c.tipo);
    assert.equal(rar.vence, a.chance === b.chance ? -1 : a.chance < b.chance ? 0 : 1); assert.equal(met.vence, a.m === b.m ? -1 : a.m > b.m ? 0 : 1); assert.equal(pro.vence, a.g === b.g ? -1 : a.g > b.g ? 0 : 1);
    if (met.vence >= 0) assert.equal(met.vence, pro.vence, 'metal melhor é sempre força maior');
    assert.equal(jog.vence, c.perde < 0 ? -1 : 1 - c.perde, 'a última linha é o resultado do combate'); assert.equal(rar.conta, false); assert.ok(l.slice(1).every((x) => x.conta));
    for (const x of l) { assert.ok(x.frase.length > 5 && x.frase.length <= 64, x.frase); assert.ok(!/undefined|NaN|Infinity/.test(x.frase + x.valores), x.frase); }
  }
  assert.deepEqual([...vistos].sort(), ['anula', 'ataque', 'defesas', 'falha', 'fura', 'iguais', 'reverte', 'segura', 'vazio'].filter((x) => vistos.has(x))); assert.ok(vistos.size >= 8); console.log('  ✓ comparação item por item: ' + T.length * (T.length - 1) * 9 * 2 + ' combates, todos com o resultado certo');
}
for (let i = 0; i < 200; i++) assert.ok([0, 1, 2].includes(acaso(3)));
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
    const m = new Mesa2({ papel, codigo: "ABC234", n, existe, saldo: () => saldo + fim[k].reduce((t, f) => t + f.ganho, 0), manda: (e) => net.manda(m, e), fim: (f) => fim[k].push({ ...f, ganho: acerta(julga(f.jogadas.map(poe)), f.tipo, f.valor, f.jogadas.map(poe)).moedas }) });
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
      if (R() < 0.1 && !a.c && fim[0].length < k) a.propoe(Math.floor(R() * 1e9), R() < 0.3 ? 'carta' : 'blun');
      if (R() < 0.1 && !b.c && fim[1].length < k) b.propoe(Math.floor(R() * 1e9));
      if (a.par && fim[0].length < k && !a.c && R() < 0.5) await a.aceita(joga(a.n));
      if (b.par && fim[1].length < k && !b.c && R() < 0.5) await b.aceita(joga(b.n));
      if (R() < 0.02) a.desiste();
      await espera();
    }
    const x = fim[0][k - 1], y = fim[1][k - 1];
    assert.deepEqual(x.jogadas, y.jogadas.slice().reverse(), "cada um vê a mesma jogada, do seu lado");
    for (const c of ["valor", "tipo", "n", "r"]) assert.equal(x[c], y[c]);
    assert.equal(x.ganho + y.ganho, 0, "nenhum kostab some nem aparece");
    const ja = julga(x.jogadas.map(poe)), jb = julga(y.jogadas.map(poe));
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
console.log('  ✓', rodadas, "duelos a dois iguais nos dois lados, com até 80% das mensagens perdidas");
{
  const { net, a, b } = par(0);
  let pego = "";
  a.erro = (e) => pego = e;
  for (let i = 0; i < 4; i++) {
    a.pulsa();
    b.pulsa();
    await net.passo();
  }
  await a.aceita([[36, 1], [46, 2], [1601, 0]]);
  await b.aceita([[36, 0], [46, 0], [66, 0]]);
  const m = b.manda; // depois de lacrar, tenta trocar a carta mais fraca pela mais forte
  b.manda = (e) => m(e.s ? { ...e, s: e.s.replace("66.0", "1601.0") } : e);
  for (let i = 0; i < 6; i++) {
    a.pulsa();
    b.pulsa();
    await net.passo();
    await espera();
  }
  assert.equal(pego, "trapaca");
}
for (const ruim of ["36.2,46.2,66.0", "36.0,46.0", "36.0,46.0,999999.0"]) { // lacra uma jogada proibida: dois Revertes, carta a menos, carta que não existe
  const { net, a, b } = par(0); let pego = ""; a.erro = (e) => pego = e;
  for (let i = 0; i < 4; i++) { a.pulsa(); b.pulsa(); await net.passo(); }
  await b.aceita([[36, 2], [46, 2], [66, 0]]); assert.equal(b.c, null, "o próprio aparelho recusa"); b.s = "a".repeat(64) + ":" + ruim; b.c = await b.lacre(b.s, "b");
  await a.aceita([[36, 0], [46, 0], [66, 0]]); for (let i = 0; i < 6; i++) { a.pulsa(); b.pulsa(); await net.passo(); await espera(); } assert.equal(pego, "trapaca", ruim);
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
  for (const x of [null, 1, "x", [], {}, { v: 1 }, { ...a.estado(), v: 1 }, { ...a.estado(), tipo: 'real' }, { ...a.estado(), s: 'a'.repeat(64) + ':1.0;<img>' }, { ...a.estado(), valor: -5 }, { ...a.estado(), valor: 1.5 }, { ...a.estado(), n: 9 }, { ...a.estado(), s: "<img>" }, { ...a.estado(), de: {} }]) {
    assert.equal(valida(x), false);
    await b.recebe(x);
  }
}
assert(/^[A-HJ-NP-Z2-9]{6}$/.test(codigoNovo()));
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
  for (let k = 0; k < 40 && !(fim[0].length && fim[1].length); k++) { ms.forEach((m) => { m.pulsa(); if (m.par) m.aceita([[36, 0], [46, 2], [66, 1]]); }); if (k === 1) for (const w of [...casas.cai]) w.onclose?.(); await new Promise((r) => setTimeout(r, 30)); }
  assert.deepEqual(fim[0][0].jogadas, fim[1][0].jogadas); assert.equal(fim[0][0].valor, 5e8); cs.forEach((c) => c.fecha()); assert.equal(await abreCanal('ABC234', () => {}, { relays: ['mudo'], WS, prazo: 20 }), null, 'sem relay, avisa'); console.log('  ✓ canal assinado: mensagem falsa não entra, e basta um relay vivo');
}
{ // a página de fora só aceita os campos do treino
  { const d = { saldo: 5, aposta: 1e8, tam: 3, un: 'kostab', tipo: 'carta', chave: 'a'.repeat(64), cartas: [36, 46] }; assert.deepEqual(limpaBluncard(d), d); } for (const x of [null, 1, 'a', [], { saldo: -1, tam: 9, un: 'x', aposta: 1.5, 'blokun.wallet': 1 }, { saldo: '<b>' }, { cartas: ['<b>'] }, { cartas: Array(501).fill(1) }, { cartas: { length: 1 } }, { tipo: 'real' }, { __proto__: { saldo: 1 }, tam: '3' }]) assert.deepEqual(Object.keys(limpaBluncard(x)).filter((k) => k !== 'saldo'), []);
  execFileSync(process.execPath, ['scripts/build-standalone.mjs'], { stdio: 'pipe' });
  for (const p of ['pt', 'en']) {
    const fora = readFileSync(`dist/${p}/bluncard/index.html`, 'utf8'), jogo = readFileSync(`dist/${p}/bluncard/jogo.html`, 'utf8'); assert.match(fora, /<iframe id="jogo"[^>]* sandbox="allow-scripts"/); assert.ok(!/allow-same-origin/.test(fora)); assert.match(fora, /default-src 'none'/);
    const csp = jogo.match(/Content-Security-Policy" content="([^"]+)"/)[1]; assert.match(csp, /default-src 'none'/); assert.ok(!/script-src[^;]*unsafe/.test(csp)); assert.ok(!csp.includes('relay.blokun.org'), 'o jogo não usa o relay da moeda'); assert.deepEqual(csp.match(/connect-src ([^;]*)/)[1].split(' ').filter((x) => !x.startsWith('wss:')), ["'self'", 'https://blokun.org'], 'fora os relays, só as imagens do próprio site'); assert.equal((jogo.match(/<script/g) || []).length, 2);
    assert.ok(!/localStorage|indexedDB/.test(readFileSync('src/bluncard/pronto.js', 'utf8')), 'o jogo não mexe em armazenamento'); for (const t of ['De verdade', 'Aposta de verdade', 'Real stakes']) assert.ok(!jogo.includes(t) && !fora.includes(t));
  }
  assert.ok(!readFileSync('dist/sw.js', 'utf8').includes('bluncard'), 'a carteira instalada não guarda o jogo'); console.log('  ✓ jogo numa moldura isolada, sem acesso à carteira nem ao relay da moeda');
}
