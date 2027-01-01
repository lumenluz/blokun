// Aparelho que chega tarde (achado da auditoria de 12/12): histórico parcial, ponto de partida verificável. Rodar: node tests/pool-caos.test.mjs
// O ponto central: dois participantes que recebem as MESMAS partes em qualquer ordem, com repetições,
// perdas e lixo no meio, chegam à MESMA cadeia e calculam a MESMA coinbase. Sem isso não existe pool justa.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, compactToTarget, targetToCompact, hashMeetsTarget } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { extraDaParte, encodeParte, decodeParte } from '../src/pool/parte.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { insistir } from '../src/pool/insistir.js';
import { listaDe, comListas } from './pool-listas.mjs';

const BLUN = 100_000_000n;
const PARAMS = { janela: 50, lwmaN: 10 }; // zona de âncora = 50 + 10 + 3 + 20 = 83 partes
const LIMITE = 1n << 251n;
const BITS_REDE = targetToCompact(1n << 234n); // partes verdadeiras ~2^247 (≈400 tentativas): mais difíceis que o limite // 20× → limite: ~32 tentativas por parte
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
  return comListas(new CadeiaDePartes({ limite: LIMITE, params: PARAMS, contexto: {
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


const { c: original, todas } = await gerarHistoria(400);

await t('Aparelho novo com só as últimas 250 partes chega à mesma ponta e à mesma coinbase', async () => {
  const b = nova();
  const recentes = todas.slice(-250); // o relay não tem mais as antigas
  for (const x of recentes) await b.adicionar(x);
  assert.equal(b.ponta, null, 'sem âncora, nada fecha (tudo espera a anterior)');
  const prof = await b.ancorar();
  assert.ok(prof >= b.zona, `profundidade ${prof}`);
  if (b.ponta.hex !== original.ponta.hex) {
    const fora = [];
    for (const x of recentes) { const r = await b.adicionar(x); if (r.status !== 'duplicada') fora.push(r.status + ':' + (r.motivo || '')); }
    const o = original.ponta, n = b.ponta;
    console.log('   fora:', JSON.stringify(fora.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {})), 'pontas', o.altura, n.altura, 'base', n.base, 'zona', b.zona);
    // compara a janela da primeira parte recusada
    for (const x of recentes) {
      const pp = decodeParte(x); const ah = Buffer.from(pp.meta.anterior).toString('hex');
      const antB = b.partes.get(ah), antO = original.partes.get(ah);
      if (!antB || !antO || pp.meta.altura !== b.zona + n.base) continue;
      const prop = { meta: pp.meta, peso: 1n, tiosEntradas: [] };
      const wb = b.janelaPara(antB, prop), wo = original.janelaPara(antO, prop);
      console.log('   janela b', wb.length, 'original', wo.length);
      const eb = b.ancestrais(antB, 60), eo = original.ancestrais(antO, 60);
      for (let i = 0; i < eo.length; i++) { const x1 = eo[eo.length-1-i], x2 = eb[eb.length-1-i]; if (!x2 || x1.tiosEntradas.length !== x2.tiosEntradas.length) { console.log('   diferença em altura', x1.altura, 'tios', x1.tiosEntradas.length, x2?.tiosEntradas.length, 'base', b.partes.get(x1.hex)?.base); } }
      break;
    }
    console.log('   ponta original existe em b?', b.partes.has(o.hex), b.partes.get(o.hex)?.trabalho - original.partes.get(b.ponta.hex)?.trabalho, b.ponta.trabalho - (b.partes.get(o.hex)?.trabalho ?? 0n));
  }
  assert.equal(b.ponta.hex, original.ponta.hex);
  assert.equal(await resumoCoinbase(b), await resumoCoinbase(original));
});

await t('Mesmo com as partes embaralhadas, a âncora leva ao mesmo resultado', async () => {
  const b = nova();
  for (const x of todas.slice(-250).sort(() => rnd() - 0.5)) await b.adicionar(x);
  await b.ancorar();
  assert.equal(b.ponta.hex, original.ponta.hex);
  assert.equal(await resumoCoinbase(b), await resumoCoinbase(original));
});

await t('Histórico curto demais (menos que a zona): não ancora e não inventa uma cadeia nova', async () => {
  const b = nova();
  for (const x of todas.slice(-60)) await b.adicionar(x);
  const prof = await b.ancorar();
  assert.ok(prof < b.zona);
  assert.equal(b.ponta, null);
});

await t('Depois de ancorar, partes novas seguem com todas as regras (divisão, alvo, tios)', async () => {
  const b = nova();
  for (const x of todas.slice(-250)) await b.adicionar(x);
  await b.ancorar();
  const nova1 = await minerar(original, { ant: original.ponta, pag: end('depois'), tempo: original.ponta.header.time + 30 });
  assert.equal((await original.adicionar(nova1)).status, 'aceita');
  assert.equal((await b.adicionar(nova1)).status, 'aceita');
  // uma parte com coinbase errada continua sendo recusada no aparelho ancorado
  const p = decodeParte(nova1);
  const roubo = encodeParte({ ...p, meta: { ...p.meta, raiz: listaDe([end('ladrão2')]).raiz } });
  assert.notEqual((await b.adicionar(roubo)).status, 'aceita');
});

await t('Cadeia falsa mais funda, de partes facílimas, perde para a verdadeira: âncora pelo trabalho (auditoria C2)', async () => {
  const b = nova();
  for (const x of todas.slice(-250)) await b.adicionar(x);
  // 400 partes falsas no alvo mais fácil permitido (~16× mais fáceis que as verdadeiras), num pai que não existe
  const bitsFacil = targetToCompact(LIMITE);
  let anterior = h32('pai inexistente'), tempo = 1_900_000_000;
  const lista = listaDe([end('atacante')]);
  for (let i = 0; i < 400; i++) {
    const meta = { anterior, altura: 5000 + i, raiz: lista.raiz, bits: bitsFacil, tios: [] };
    const coinbase = encodeTx({ coinbase: { height: 9, extra: await extraDaParte(meta) }, outputs: [{ value: 50n * BLUN, type: 1, addr: end('atacante').addr }] });
    const merkle = await sha256(coinbase);
    let cab;
    for (let n = 0; ; n++) {
      const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(4, n);
      cab = encodeHeader({ prev: PREV, merkle, time: tempo + i, bits: BITS_REDE, nonce });
      if (hashMeetsTarget(await sha256(cab), LIMITE)) break;
    }
    await b.adicionar(encodeParte({ cabecalho: cab, coinbase, ramo: [], meta }));
    anterior = await sha256(cab);
  }
  await b.ancorar();
  // (o teste anterior acrescentou uma parte à original; a ponta verdadeira que b conhece é a anterior a ela)
  assert.equal(b.ponta.hex, original.ponta.anteriorHex, 'ficou com a cadeia verdadeira');
  assert.ok(![...b.partes.values()].some((e) => e.altura >= 5000), 'nenhuma parte falsa entrou');
});

await t('Histórico pela metade: a sessão espera, e volta a minerar na pool quando ele completa', async () => {
  // o Redmi de 19/12: a âncora entrou, mas faltavam os ancestrais, e o erro jogava a pessoa na mineração sozinha
  const parcial = nova(), antiga = original.ancestrais(original.ponta, 180)[0]; assert.equal((await parcial.adicionar(antiga.bytes, { ancora: true })).status, 'aceita');
  const chain = { tip: { height: 8, hash: PREV, header: { time: antiga.header.time } }, height: 8, entryAt: () => null, mempool: new Map(), net: { initialReward: Number(50n * BLUN), halvingInterval: 210_000 }, nextBits: () => BITS_REDE, medianTimePast: () => antiga.header.time, clock: () => original.ponta.header.time + 30, _semEstourarRaizes: (l) => l, estadoRaiz: () => ({ estado: 'inicio' }) };
  const lista = listaDe([end('m0')]), s = new PoolSessao({ chain, guarda: new Map() }); Object.assign(s, { cadeia: parcial, relay: { pronto: true, historicoVisto: 1 }, raiz: lista.raiz, raizHex: hex(lista.raiz), livres: () => 100, _precisaDeLista: () => false });
  assert.equal(s.historicoIncompleto, true); await assert.rejects(s.candidato(), /baixando o histórico/);
  const completa = nova(); for (const bytes of todas.slice(-250)) await completa.adicionar(bytes); await completa.ancorar(); s.cadeia = completa; assert.equal(s.historicoIncompleto, false); assert.equal(hex((await s.candidato()).meta.anterior), completa.ponta.hex);
  s.cadeia = nova(); assert.equal(s.historicoIncompleto, true, 'viu partes e não montou nada'); s.relay.historicoVisto = 0; assert.equal(s.historicoIncompleto, false, 'pool vazia: a primeira parte pode nascer'); s.cadeia = original; assert.equal(s.historicoIncompleto, false, 'cadeia desde o começo');
});
await t('Insiste até a pool responder, com pausas que crescem, e para quando a pessoa desiste', async () => {
  const dormiu = [], avisos = []; let n = 0; assert.equal(await insistir({ tenta: async () => ++n === 7, segue: () => true, aoEsperar: (s) => avisos.push(s), dorme: async (s) => { dormiu.push(s); } }), true); assert.deepEqual(dormiu, [3, 5, 10, 20, 30, 30]); assert.deepEqual(avisos, dormiu);
  let quer = true, tentou = 0; assert.equal(await insistir({ tenta: async () => { tentou++; return false; }, segue: () => quer, dorme: async () => { quer = tentou < 3; } }), false); assert.equal(tentou, 3);
  quer = true; assert.equal(await insistir({ tenta: async () => { quer = false; return true; }, segue: () => quer, dorme: async () => assert.fail('não dorme') }), false, 'desistiu durante a tentativa');
});

console.log(`\nPool · aparelho que chega tarde: ${ok} testes passaram.`);
