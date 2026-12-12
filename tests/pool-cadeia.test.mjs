// Testes da cadeia de partes (Parte 3). Rodar: node tests/pool-cadeia.test.mjs
// Prova de trabalho com SHA-256 e alvo fácil, só para o teste ser rápido. A lógica é a mesma da rede real.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, compactToTarget, targetToCompact, hashMeetsTarget, workOf } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { extraDaParte, encodeParte } from '../src/pool/parte.js';
import { CadeiaDePartes, sementeSorteio } from '../src/pool/cadeia-partes.js';
import { listaDe, comListas } from './pool-listas.mjs';

const BLUN = 100_000_000n;
const LIMITE = 1n << 249n;                       // ~128 tentativas por parte
const BITS_REDE = targetToCompact(1n << 245n);
const PREV = new Uint8Array(createHash('sha256').update('bloco da rede').digest());
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const end = (s) => ({ tipo: 1, addr: h32('end' + s) });
const TAXA = end('taxa');
const fromHex = (h) => new Uint8Array(Buffer.from(h, 'hex'));
let ok = 0;
const t = async (nome, fn) => { await fn(); ok++; console.log('✓', nome); };

function nova(extra = {}) {
  const pagos = new Set();
  const c = new CadeiaDePartes({
    limite: LIMITE,
    contexto: {
      powHash: (b) => sha256(b),
      redeConfere: async () => null,
      jaPago: (k) => pagos.has(k),
      enderecoTaxa: () => TAXA,
      agora: () => 2_000_000_000,
      ...extra,
    },
  });
  c.pagos = pagos;
  return comListas(c);
}

/** Minera uma parte honesta (ou adulterada, com as opções). */
async function minerar(c, { ant = null, pag = end('a'), t: tempo, tios = [], total = 50n * BLUN, mexer, bits, powRuim = false, altura }) {
  await c.adicionarLista(listaDe([pag]).bytes);
  const meta = {
    anterior: ant ? fromHex(ant.hex) : new Uint8Array(32),
    altura: altura ?? (ant ? ant.altura + 1 : 0),
    raiz: listaDe([pag]).raiz,
    bits: bits ?? c.proxBits(ant, BITS_REDE),
    tios: tios.map((x) => fromHex(x.hex)),
  };
  let { saidas } = await c.coinbaseEsperada({ anterior: ant, meta, header: { prev: PREV, bits: BITS_REDE }, total });
  if (mexer) saidas = mexer(saidas);
  const coinbase = encodeTx({ coinbase: { height: 500, extra: await extraDaParte(meta) }, outputs: saidas });
  const merkle = await sha256(coinbase);
  const alvo = compactToTarget(meta.bits);
  for (let n = 0; ; n++) {
    const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
    const cabecalho = encodeHeader({ prev: PREV, merkle, time: tempo, bits: BITS_REDE, nonce });
    if (hashMeetsTarget(await sha256(cabecalho), alvo) !== powRuim) return encodeParte({ cabecalho, coinbase, ramo: [], meta });
  }
}

/** Minera e adiciona; devolve a entrada aceita. */
async function cresce(c, opts) {
  const r = await c.adicionar(await minerar(c, opts));
  assert.equal(r.status, 'aceita', r.motivo);
  return c.partes.get(r.hex);
}

async function linha(c, n, { de = null, t0 = 1_800_000_000, passo = 30, pag = (i) => end('m' + (i % 5)) } = {}) {
  let e = de;
  for (let i = 0; i < n; i++) e = await cresce(c, { ant: e, pag: pag(i), t: t0 + i * passo });
  return e;
}

await t('200 partes honestas são aceitas em sequência', async () => {
  const c = nova();
  const ponta = await linha(c, 200);
  assert.equal(ponta.altura, 199);
  assert.equal(c.ponta.hex, ponta.hex);
});

await t('Dificuldade das partes sobe quando chegam rápido demais', async () => {
  const c = nova();
  const a = await linha(c, 40, { passo: 30 });
  const b = await linha(c, 60, { de: a, t0: a.header.time + 10, passo: 10 });
  assert.ok(b.alvo < a.alvo / 2n, 'alvo deveria ficar bem mais difícil');
  const d = await linha(c, 60, { de: b, t0: b.header.time + 60, passo: 60 });
  assert.ok(d.alvo > b.alvo, 'alvo deveria aliviar quando as partes demoram');
});

await t('Alvo errado é recusado', async () => {
  const c = nova();
  const g = await linha(c, 5);
  const errado = targetToCompact(compactToTarget(c.proxBits(g, BITS_REDE)) * 2n);
  const r = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30, bits: errado }));
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /alvo/);
});

await t('Prova de trabalho insuficiente é recusada', async () => {
  const c = nova();
  const g = await linha(c, 3);
  const r = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30, powRuim: true }));
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /prova de trabalho/);
});

await t('Coinbase que paga só o autor é recusada', async () => {
  const c = nova();
  const g = await linha(c, 10);
  const r = await c.adicionar(await minerar(c, { ant: g, pag: end('esperto'), t: g.header.time + 30,
    mexer: () => [{ value: 50n * BLUN, type: 1, addr: end('esperto').addr }] }));
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /coinbase/);
});

await t('Coinbase sem a taxa de 2% (ou com taxa desviada) é recusada', async () => {
  const c = nova();
  const g = await linha(c, 10);
  const semTaxa = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30,
    mexer: (s) => { const r = s.slice(1).map((o) => ({ ...o })); r[0].value += s[0].value; return r; } }));
  assert.equal(semTaxa.status, 'inválida'); assert.match(semTaxa.motivo, /coinbase/);
  const desviada = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30,
    mexer: (s) => [{ ...s[0], addr: end('desvio').addr }, ...s.slice(1)] }));
  assert.equal(desviada.status, 'inválida'); assert.match(desviada.motivo, /coinbase/);
});

await t('A coinbase aceita traz a taxa de 2% e paga a janela pelo trabalho', async () => {
  const c = nova();
  const g = await linha(c, 30, { pag: (i) => (i % 3 === 0 ? end('A') : end('B')) });
  const { saidas, taxa } = await c.coinbaseEsperada({ anterior: g, meta: { anterior: fromHex(g.hex), altura: 30, raiz: listaDe([end('A')]).raiz, bits: c.proxBits(g, BITS_REDE), tios: [] }, header: { prev: PREV, bits: BITS_REDE }, total: 50n * BLUN });
  assert.equal(taxa, 1n * BLUN);
  assert.equal(Buffer.from(saidas[0].addr).toString('hex'), Buffer.from(TAXA.addr).toString('hex'));
  assert.equal(saidas.reduce((s, o) => s + o.value, 0n), 50n * BLUN);
});

await t('Lista cujo endereço já recebeu na rede é recusada (W-OTS+)', async () => {
  const c = nova();
  const g = await linha(c, 3);
  // a parte foi montada quando o endereço ainda estava livre; quando chega, ele já recebeu
  const parte = await minerar(c, { ant: g, pag: end('usado'), t: g.header.time + 30 });
  c.pagos.add('01' + Buffer.from(end('usado').addr).toString('hex'));
  const r = await c.adicionar(parte);
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /sem endereço livre/);
});

await t('Horário velho ou no futuro é recusado', async () => {
  const c = nova();
  const g = await linha(c, 15);
  const velho = await c.adicionar(await minerar(c, { ant: g, t: g.header.time - 300 }));
  assert.match(velho.motivo, /mediana/);
  const futuro = await c.adicionar(await minerar(c, { ant: g, t: 2_000_000_000 + 5 * 3600 }));
  assert.match(futuro.motivo, /futuro/);
});

await t('Altura falsa é recusada', async () => {
  const c = nova();
  const g = await linha(c, 4);
  const r = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30, altura: 99 }));
  assert.match(r.motivo, /altura/);
});

await t('Parte que chega antes da anterior espera e entra depois', async () => {
  const c1 = nova(), c2 = nova();
  const g = await linha(c1, 3);
  const b1 = await minerar(c1, { ant: g, t: g.header.time + 30 });
  await c1.adicionar(b1);
  const e1 = c1.ponta;
  const b2 = await minerar(c1, { ant: e1, t: e1.header.time + 30 });
  for (const e of c1.ancestrais(g, 10)) await c2.adicionar(e.bytes);
  assert.equal((await c2.adicionar(b2)).status, 'órfã');
  assert.equal((await c2.adicionar(b1)).status, 'aceita');
  assert.equal(c2.ponta.altura, 4);
  assert.equal((await c2.adicionar(b2)).status, 'duplicada');
});

await t('Tio válido entra com peso; tio inválido é recusado', async () => {
  const c = nova();
  const g = await linha(c, 10);
  const irmaoA = await cresce(c, { ant: g, pag: end('irmãoA'), t: g.header.time + 30 });
  const irmaoB = await cresce(c, { ant: g, pag: end('irmãoB'), t: g.header.time + 31 });
  const ponta = c.ponta.hex === irmaoA.hex ? irmaoA : irmaoB;
  const tio = ponta === irmaoA ? irmaoB : irmaoA;
  const comTio = await cresce(c, { ant: ponta, pag: end('sobrinho'), t: ponta.header.time + 30, tios: [tio] });
  assert.equal(comTio.trabalho, ponta.trabalho + comTio.peso + tio.peso);
  // o tio entra na divisão: o endereço dele recebe
  await c.adicionarLista(listaDe([end('x')]).bytes);
  const { saidas } = await c.coinbaseEsperada({ anterior: comTio, meta: { anterior: fromHex(comTio.hex), altura: comTio.altura + 1, raiz: listaDe([end('x')]).raiz, bits: c.proxBits(comTio, BITS_REDE), tios: [] }, header: { prev: PREV, bits: BITS_REDE }, total: 5000n * BLUN });
  assert.ok(saidas.some((o) => Buffer.from(o.addr).equals(Buffer.from(c.listas.get(Buffer.from(tio.meta.raiz).toString('hex'))[0].addr))));
  // citar de novo, citar parte da própria linha, citar velho demais
  const s1 = await c.adicionar(await minerar(c, { ant: comTio, t: comTio.header.time + 30, tios: [tio] }));
  assert.match(s1.motivo, /tio já citado/);
  const s2 = await c.adicionar(await minerar(c, { ant: comTio, t: comTio.header.time + 30, tios: [ponta] }));
  assert.match(s2.motivo, /tio já está na cadeia/);
  const longe = await linha(c, 5, { de: comTio, t0: comTio.header.time + 30 });
  const velhoIrmao = await cresce(c, { ant: g, pag: end('velho'), t: g.header.time + 33 });
  const s3 = await c.adicionar(await minerar(c, { ant: longe, t: longe.header.time + 30, tios: [velhoIrmao] }));
  assert.match(s3.motivo, /tio fora da faixa/);
});

await t('Entre dois ramos, vale o de mais trabalho', async () => {
  const c = nova();
  const g = await linha(c, 10);
  const curto = await linha(c, 3, { de: g, t0: g.header.time + 30, pag: () => end('curto') });
  assert.equal(c.ponta.hex, curto.hex);
  const longo = await linha(c, 6, { de: g, t0: g.header.time + 31, pag: () => end('longo') });
  assert.equal(c.ponta.hex, longo.hex);
});

await t('Coerência com a rede: o contexto pode recusar (regra 4)', async () => {
  const c = nova({ redeConfere: async () => 'bloco da rede velho demais' });
  const r = await c.adicionar(await minerar(c, { t: 1_800_000_000 }));
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /velho/);
});

await t('Primeira parte começa 10.000× mais fácil que um bloco', async () => {
  const c = nova();
  const bitsRedeDificil = targetToCompact(1n << 200n);
  assert.equal(compactToTarget(c.proxBits(null, bitsRedeDificil)), compactToTarget(targetToCompact((1n << 200n) * 10_000n)));
});

await t('Alvo nunca fica mais fácil que 1.000.000 × o alvo da rede, mesmo com partes muito lentas', async () => {
  const c = nova();
  const bitsRedeDificil = targetToCompact(1n << 200n);
  let ant = null;
  // partes "lentíssimas": o ajuste aliviaria sem parar, mas o teto segura
  for (let i = 0; i < 40; i++) {
    const bits = c.proxBits(ant, bitsRedeDificil);
    ant = { altura: i, alvo: compactToTarget(bits), header: { time: 1_800_000_000 + i * 100_000 }, hex: 'x' + i, anteriorHex: ant ? ant.hex : null };
    c.partes.set(ant.hex, ant);
  }
  assert.equal(compactToTarget(c.proxBits(ant, bitsRedeDificil)), compactToTarget(targetToCompact((1n << 200n) * 1_000_000n)));
});

await t('Semente do sorteio depende do bloco da rede e da parte anterior, e é fixa antes de minerar', async () => {
  const a = await sementeSorteio(PREV, h32('x')), b = await sementeSorteio(PREV, h32('x')), d = await sementeSorteio(PREV, h32('y'));
  assert.deepEqual(a, b); assert.notDeepEqual(a, d);
});

await t('Lixo e partes malformadas são recusados sem travar', async () => {
  const c = nova();
  for (let i = 0; i < 300; i++) assert.equal((await c.adicionar(new Uint8Array(createHash('sha512').update('l' + i).digest()))).status, 'inválida');
  assert.ok(workOf(LIMITE) > 0n);
});

await t('Parte que declara recompensa menor que a do bloco é recusada (zeraria a taxa: auditoria A2)', async () => {
  const c = nova({ recompensa: () => 50 * 100_000_000 });
  const g = await linha(c, 5);
  const r = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30, total: 20_000_000n }));
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /recompensa menor/);
  const ok = await c.adicionar(await minerar(c, { ant: g, t: g.header.time + 30, total: 50n * BLUN }));
  assert.equal(ok.status, 'aceita', ok.motivo);
});

console.log(`\nPool · cadeia de partes: ${ok} testes passaram.`);
