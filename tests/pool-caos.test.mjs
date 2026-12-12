// Testes de caos e trapaça da pool (Fase 4). Rodar: node tests/pool-caos.test.mjs
// O ponto central: dois participantes que recebem as MESMAS partes em qualquer ordem, com repetições,
// perdas e lixo no meio, chegam à MESMA cadeia e calculam a MESMA coinbase. Sem isso não existe pool justa.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, compactToTarget, targetToCompact, hashMeetsTarget } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { extraDaParte, encodeParte, decodeParte } from '../src/pool/parte.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { listaDe, comListas } from './pool-listas.mjs';

const BLUN = 100_000_000n;
const LIMITE = 1n << 251n;
const BITS_REDE = targetToCompact(1n << 247n); // 20× → limite: ~32 tentativas por parte
const PREV = new Uint8Array(createHash('sha256').update('rede').digest());
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const end = (s) => ({ tipo: 1, addr: h32('end' + s) });
const fromHex = (h) => new Uint8Array(Buffer.from(h, 'hex'));
const hex = (u) => Buffer.from(u).toString('hex');
let semente = 12345;
const rnd = () => { semente = (semente * 1103515245 + 12345) & 0x7fffffff; return semente / 0x7fffffff; };
let ok = 0;
const t = async (nome, fn) => { await fn(); ok++; console.log('✓', nome); };

function nova() {
  return comListas(new CadeiaDePartes({ limite: LIMITE, contexto: {
    powHash: (b) => sha256(b), redeConfere: async () => null, jaPago: () => false,
    ehEnderecoTaxa: (k) => k === '01' + hex(end('taxa').addr), enderecoTaxa: () => end('taxa'), agora: () => 2_000_000_000 } }));
}

async function minerar(c, { ant, pag, tempo, tios = [] }) {
  await c.adicionarLista(listaDe([pag]).bytes);
  const meta = { anterior: ant ? fromHex(ant.hex) : new Uint8Array(32), altura: ant ? ant.altura + 1 : 0, raiz: listaDe([pag]).raiz, bits: c.proxBits(ant, BITS_REDE), tios: tios.map((x) => fromHex(x.hex)) };
  const { saidas } = await c.coinbaseEsperada({ anterior: ant, meta, header: { prev: PREV, bits: BITS_REDE }, total: 50n * BLUN });
  const coinbase = encodeTx({ coinbase: { height: 9, extra: await extraDaParte(meta) }, outputs: saidas });
  const merkle = await sha256(coinbase);
  const alvo = compactToTarget(meta.bits);
  for (let n = 0; ; n++) {
    const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
    const cab = encodeHeader({ prev: PREV, merkle, time: tempo, bits: BITS_REDE, nonce });
    if (hashMeetsTarget(await sha256(cab), alvo)) return encodeParte({ cabecalho: cab, coinbase, ramo: [], meta });
  }
}

/** Gera uma cadeia "de verdade" com bifurcações e tios, como numa rede com atraso. Devolve todas as partes. */
async function gerarHistoria(n) {
  const c = nova();
  const todas = [];
  let tempo = 1_800_000_000;
  for (let i = 0; i < n; i++) {
    tempo += 5 + Math.floor(rnd() * 40);
    // às vezes alguém ainda não viu a ponta e minera sobre a anterior (vira ramo/tio)
    let ant = c.ponta;
    if (ant && rnd() < 0.12 && ant.anteriorHex) ant = c.partes.get(ant.anteriorHex);
    // tios disponíveis
    const tios = [];
    if (ant) {
      const linha = new Set(c.ancestrais(ant, 5).map((e) => e.hex)), citados = new Set();
      for (const e of c.ancestrais(ant, 5)) for (const x of e.tiosHex) citados.add(x);
      for (let a = ant.altura - 2; a <= ant.altura; a++) for (const h of c.porAltura.get(a) || []) {
        const e = c.partes.get(h);
        if (tios.length < 3 && !linha.has(h) && !citados.has(h) && e.anteriorHex && linha.has(e.anteriorHex)) tios.push(e);
      }
    }
    const b = await minerar(c, { ant, pag: end('m' + Math.floor(rnd() * 12)), tempo: Math.max(tempo, ant ? c.medianaTempo(ant) + 1 : 0), tios });
    const r = await c.adicionar(b);
    assert.equal(r.status, 'aceita', r.motivo);
    todas.push(b);
  }
  return { c, todas };
}

const resumoCoinbase = async (c) => {
  const p = c.ponta;
  const { saidas } = await c.coinbaseEsperada({ anterior: p, meta: { anterior: fromHex(p.hex), altura: p.altura + 1, raiz: listaDe([end('m0')]).raiz, bits: c.proxBits(p, BITS_REDE), tios: [] }, header: { prev: PREV, bits: BITS_REDE }, total: 50n * BLUN });
  return saidas.map((o) => hex(o.addr) + ':' + o.value).join('|');
};

const { c: original, todas } = await gerarHistoria(900);

await t(`História de referência: ${todas.length} partes, com ramos e tios`, async () => {
  const lados = todas.length - (original.ponta.altura + 1);
  const comTios = [...original.partes.values()].filter((e) => e.tiosHex.size).length;
  assert.ok(lados > 30, `ramos laterais: ${lados}`);
  assert.ok(comTios > 10, `partes citando tios: ${comTios}`);
});

await t('Recebendo tudo fora de ordem, com repetições: mesma ponta e mesma coinbase', async () => {
  for (let rodada = 0; rodada < 3; rodada++) {
    const b = nova();
    const fila = [...todas, ...todas.filter(() => rnd() < 0.3)].sort(() => rnd() - 0.5);
    for (const x of fila) await b.adicionar(x);
    assert.equal(b.ponta.hex, original.ponta.hex, `rodada ${rodada}`);
    assert.equal(await resumoCoinbase(b), await resumoCoinbase(original));
  }
});

await t('Relay perde 20% das partes e manda depois: no fim, mesmo resultado', async () => {
  const b = nova();
  const perdidas = [];
  for (const x of todas) (rnd() < 0.2 ? perdidas : [x]).push(x), rnd() < 0.2 || await b.adicionar(x);
  for (const x of perdidas.reverse()) await b.adicionar(x);
  for (const x of todas) await b.adicionar(x); // reenvio completo (como ao reconectar)
  assert.equal(b.ponta.hex, original.ponta.hex);
  assert.equal(await resumoCoinbase(b), await resumoCoinbase(original));
});

await t('5.000 partes adulteradas e lixo no meio não mudam nada', async () => {
  const b = nova();
  let aceitasFalsas = 0;
  for (let i = 0; i < todas.length; i++) {
    await b.adicionar(todas[i]);
    for (let k = 0; k < 5 && i * 5 + k < 5000; k++) {
      const v = todas[Math.floor(rnd() * todas.length)].slice();
      // não mexe no nonce (bytes 74..81): mexer nele só gera outra tentativa de mineração, não fraude
      let pos; do { pos = Math.floor(rnd() * v.length); } while (pos >= 74 && pos < 82);
      const orig = v.slice();
      v[pos] ^= 1 + Math.floor(rnd() * 255);
      const r = await b.adicionar(v);
      if (r.status === 'aceita') {
        // Mexer no horário ou no bloco anterior do cabeçalho é só outra tentativa de mineração: com o alvo
        // fácil do teste (1 em 32), às vezes ela também tem prova de trabalho válida. Isso não é fraude,
        // desde que a parte pague exatamente a mesma lista e a mesma coinbase. Fraude é qualquer outra coisa.
        const a = decodeParte(orig), d = decodeParte(v);
        const mesmaCoinbase = Buffer.from(a.coinbase).equals(Buffer.from(d.coinbase)) && Buffer.from(a.meta.raiz).equals(Buffer.from(d.meta.raiz));
        if (!mesmaCoinbase || pos < 1 || pos > 81) aceitasFalsas++;
        else console.log(`   (mexida no byte ${pos} do cabeçalho virou outra tentativa válida, mesma coinbase: ok)`);
      }
    }
  }
  assert.equal(aceitasFalsas, 0);
  assert.equal(b.ponta.hex, original.ponta.hex);
});

await t('Ladrão de partes: copiar a parte de outro trocando o pagamento nunca entra', async () => {
  const b = nova();
  let tentativas = 0;
  for (const x of todas.slice(0, 200)) {
    const p = decodeParte(x);
    const roubada = encodeParte({ ...p, meta: { ...p.meta, raiz: listaDe([end('ladrão')]).raiz } });
    const r = await b.adicionar(roubada);
    assert.notEqual(r.status, 'aceita');
    tentativas++;
    await b.adicionar(x);
  }
  assert.equal(tentativas, 200);
});

await t('Relógio adiantado em 2 h numa parte mexe pouco na dificuldade (≤ 20%)', async () => {
  const c = nova();
  let ant = null, tempo = 1_800_000_000;
  for (let i = 0; i < 80; i++) { tempo += 30; const r = await c.adicionar(await minerar(c, { ant, pag: end('h'), tempo })); ant = c.partes.get(r.hex); }
  const antes = compactToTarget(c.proxBits(ant, BITS_REDE));
  const r = await c.adicionar(await minerar(c, { ant, pag: end('relógio'), tempo: tempo + 7200 }));
  assert.equal(r.status, 'aceita', r.motivo);
  const depois = compactToTarget(c.proxBits(c.partes.get(r.hex), BITS_REDE));
  assert.ok(Number(depois) / Number(antes) < 1.2, `alívio de ${Number(depois) / Number(antes)}`);
});

await t('Inundação de partes órfãs (pais inventados) não estoura a memória', async () => {
  const b = nova();
  for (let i = 0; i < 5000; i++) {
    const p = decodeParte(todas[1 + (i % 50)]);
    const falsa = encodeParte({ ...p, meta: { ...p.meta, anterior: h32('pai inventado ' + i) } });
    await b.adicionar(falsa);
  }
  const naFila = [...b.orfas.values()].reduce((s, f) => s + f.length, 0);
  assert.ok(naFila <= 3000 && b.nOrfas === naFila, `órfãs guardadas: ${naFila}`);
});

console.log(`\nPool · caos e trapaça: ${ok} testes passaram.`);
