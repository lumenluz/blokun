// Endereço Raiz · parte 4: a pool. Lista nova com duas raízes (principal e reserva) e regra 3 (sinal no bloco).
// Usa a cadeia de verdade com a regra ligada numa rede de teste. Rode com: node tests/raiz-pool.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget, powHash } from '../src/core/block.js';
import { encodeTx } from '../src/core/tx.js';
import { toHex, textDecoder } from '../src/core/bytes.js';
import { criarRaiz, SINAL_RAIZ } from '../src/core/raiz.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { PAGAMENTO_MINIMO } from '../src/pool/divisao.js';
import { encodeLista, encodeListaRaizes, decodeLista, decodeParte } from '../src/pool/parte.js';
import { blocoDaPool } from '../src/pool/enderecos.js';
import { ALTURA_REGRA_3 } from '../src/pool/regra.js';
import { criarContexto, montarCandidato } from '../src/pool/rede.js';
import { PoolSessao } from '../src/pool/sessao.js';

const COIN = 100_000_000, NET = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 6, coinbaseMaturity: 3, raiz: { inicio: 1, janela: 4, limiar: 4 } };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
let ok = 0;
const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${(performance.now() - t0).toFixed(0)} ms)`); };
const raizDe = (nome) => ({ tipo: 5, addr: h32('raiz ' + nome) });
const nome = (r) => `${r.tipo}:${toHex(r.addr)}`;
const ENCHER = (dev, r, livres) => dev.chain.raizes.set(nome(r), { comum: 0, coinbase: 32768 - livres });

async function ambiente({ regra3 = 5, taxas = [raizDe('taxa 1'), raizDe('taxa 2')], net = NET } = {}) {
  const dev = { now: net.genesisTime + 60 };
  dev.chain = await new Chain(memoryChainStore(), { net, clock: () => dev.now }).init();
  dev.listaTaxa = Array.from({ length: 60 }, (_, i) => ({ tipo: 1, addr: h32('taxa' + i) }));
  dev.op = { chain: dev.chain, listaTaxa: dev.listaTaxa, raizesTaxa: taxas, alturaRegra2: 0, alturaRegra3: regra3 };
  dev.ctx = criarContexto(dev.op);
  dev.cadeia = new CadeiaDePartes({ limite: 1n << 254n, contexto: dev.ctx });
  return dev;
}
async function moer(dev, cab, alvo, alvoRede) {
  const hb = cab.slice();
  for (let n = 0; ; n++) {
    hb[77] = n >>> 24; hb[78] = (n >>> 16) & 255; hb[79] = (n >>> 8) & 255; hb[80] = n & 255;
    const h = await powHash(hb, dev.chain.net);
    if (hashMeetsTarget(h, alvo)) return { nonce: hb.slice(73, 81), ehBloco: hashMeetsTarget(h, alvoRede) };
  }
}
async function solo(dev, n = 1, texto = SINAL_RAIZ) {
  for (let i = 0; i < n; i++) {
    dev.now += 60;
    const tpl = await dev.chain.template(h32('solo' + dev.chain.height), texto), { nonce } = await moer(dev, tpl.headerBytes, tpl.target, tpl.target);
    assert.equal((await dev.chain.addBlock(encodeBlock({ ...tpl.header, nonce }, tpl.txs))).status, 'aceito');
  }
}
const publicar = async (dev, bytes) => { const r = await dev.cadeia.adicionarLista(bytes); assert.notEqual(r.status, 'inválida', r.motivo); return new Uint8Array(Buffer.from(r.raiz, 'hex')); };
/** Minera partes, revezando as listas, até achar `blocos` blocos. */
async function pool(dev, listas, blocos, { sementes = null } = {}) {
  const achados = []; let partes = 0;
  while (achados.length < blocos) {
    dev.now += 3;
    const raiz = await publicar(dev, listas[partes % listas.length]);
    const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz, tempo: dev.now });
    const { nonce, ehBloco } = await moer(dev, c.cabecalho, c.alvoParte, c.alvoRede), { parte, bloco } = c.finalizar(nonce, ehBloco);
    const r = await dev.cadeia.adicionar(parte); assert.equal(r.status, 'aceita', r.motivo);
    sementes?.push(parte); partes++;
    if (!ehBloco) continue;
    const rb = await dev.chain.addBlock(bloco); assert.equal(rb.status, 'aceito', rb.reason);
    achados.push(dev.chain.tip.txs[0].tx);
  }
  return { achados, partes };
}
const v2 = (n) => encodeListaRaizes(raizDe(n + ' principal'), raizDe(n + ' reserva'));
const v1 = (n, q = 60) => encodeLista(Array.from({ length: q }, (_, i) => ({ tipo: 1, addr: h32(n + i) })));

await t('lista de raízes: formato, só tipo 65.536, e recusada enquanto a rede não conhece a proposta', async () => {
  const b = v2('a'), l = decodeLista(b, { raiz: true });
  assert.deepEqual(l.map((e) => [e.tipo, e.raiz]), [[5, true], [5, true]]); assert.equal(b.length, 68);
  assert.throws(() => decodeLista(b), /versão desconhecida/); // redes de hoje
  assert.throws(() => encodeListaRaizes(raizDe('x'), raizDe('x')), /repetid/);
  for (const tipo of [1, 3, 4, 77]) assert.throws(() => encodeListaRaizes({ ...raizDe('x'), tipo }, raizDe('y')), /65\.536/);
  // raiz escondida numa lista antiga: driblaria a contagem de chaves
  for (const tipo of [3, 4, 5]) { const x = v1('m', 2); x[2] = tipo; for (const raiz of [false, true]) assert.throws(() => decodeLista(x, { raiz })); }
  const longa = new Uint8Array(68 + 33); longa.set(b); longa[1] = 3; assert.throws(() => decodeLista(longa, { raiz: true }));
  const dev = await ambiente({ net: { ...NET, raiz: null } });
  assert.equal((await dev.cadeia.adicionarLista(b)).status, 'inválida');
  assert.equal(ALTURA_REGRA_3, Infinity, 'sem data: decisão do Batista');
});

await t('regra 3: o sinal entra na altura certa, conta para a ativação, e versões diferentes se recusam só dali em diante', async () => {
  const dev = await ambiente({ regra3: 4 }), antiga = new CadeiaDePartes({ limite: 1n << 254n, contexto: criarContexto({ ...dev.op, alturaRegra3: Infinity }) });
  await antiga.adicionarLista(v1('m'));
  let divergiu = 0;
  while (dev.chain.height < 9) {
    const partes = [], altura = dev.chain.height + 1; await pool(dev, [v1('m')], 1, { sementes: partes });
    const texto = textDecoder.decode(dev.chain.tip.txs[0].tx.coinbase.extra);
    assert.equal(texto.endsWith(SINAL_RAIZ), altura >= 4); assert.equal(blocoDaPool(dev.chain.tip), true);
    for (const p of partes) { const r = await antiga.adicionar(p); if (altura < 4) assert.equal(r.status, 'aceita', r.motivo); else { assert.notEqual(r.status, 'aceita'); divergiu++; } }
  }
  assert.ok(divergiu > 0);
  await solo(dev, 8); assert.equal(dev.chain.estadoRaiz().ativaEm, 13, 'os blocos 5 a 8, da pool, ligaram a regra');
});

await t('antes da ativação a lista de raízes espera; depois, a mesma raiz recebe em blocos seguidos, junto com listas antigas', async () => {
  const dev = await ambiente();
  await assert.rejects(pool(dev, [v2('a')], 1), /sem endereço livre/);
  await solo(dev, 8);
  const { achados } = await pool(dev, [v2('a'), v1('b'), v2('c')], 6);
  for (const tx of achados) {
    const total = tx.outputs.reduce((s, o) => s + o.value, 0);
    assert.equal(total, 50 * COIN); assert.equal(tx.outputs[0].value, COIN, 'taxa de 2%');
    assert.deepEqual([tx.outputs[0].type, toHex(tx.outputs[0].addr)], [5, toHex(raizDe('taxa 1').addr)]);
    assert.ok(tx.outputs.every((o) => o.value >= PAGAMENTO_MINIMO)); assert.ok(!tx.outputs.some((o) => o.addr.every((x) => !x)), 'nada sem dono');
  }
  const pagas = achados.filter((tx) => tx.outputs.some((o) => toHex(o.addr) === toHex(raizDe('a principal').addr))).length;
  assert.ok(pagas >= 5); assert.equal(dev.chain.raizes.get(nome(raizDe('a principal'))).coinbase, pagas);
  const antigos = achados.flatMap((tx) => tx.outputs.filter((o) => o.type === 1).map((o) => toHex(o.addr)));
  assert.equal(new Set(antigos).size, antigos.length, 'a lista antiga continua usando cada endereço uma vez');
});

await t('raiz cheia: paga na reserva sem passar o peso adiante; com as duas cheias, o peso é dividido entre os outros', async () => {
  const dev = await ambiente(); await solo(dev, 8);
  await pool(dev, [v2('a'), v2('b')], 3);
  const cheias = new Set(), real = dev.ctx.raizLivre;
  dev.ctx.raizLivre = (e, h) => !cheias.has(toHex(e.addr)) && real(e, h);
  const esperada = async () => {
    const ant = dev.cadeia.ponta, meta = { ...ant.meta, anterior: new Uint8Array(Buffer.from(ant.hex, 'hex')), altura: ant.altura + 1, tios: [], raiz: await publicar(dev, v2('b')) };
    return dev.cadeia.coinbaseEsperada({ anterior: ant, meta, header: { prev: dev.chain.tip.hash }, total: 50n * BigInt(COIN) });
  };
  const de = (d, n) => d.saidas.filter((s) => toHex(s.addr) === toHex(raizDe(n).addr)).reduce((s, o) => s + o.value, 0n), soma = (d) => d.saidas.reduce((s, o) => s + o.value, 0n);
  const antes = await esperada(); cheias.add(toHex(raizDe('a principal').addr)); const comReserva = await esperada();
  assert.equal(de(comReserva, 'a principal'), 0n); assert.equal(de(comReserva, 'a reserva'), de(antes, 'a principal')); assert.equal(de(comReserva, 'b principal'), de(antes, 'b principal'));
  cheias.add(toHex(raizDe('a reserva').addr)); const semNenhuma = await esperada();
  assert.equal(de(semNenhuma, 'b principal'), 49n * BigInt(COIN)); assert.equal(semNenhuma.semDono, 0n);
  cheias.add(toHex(raizDe('taxa 1').addr)); const outraTaxa = await esperada();
  assert.equal(de(outraTaxa, 'taxa 2'), BigInt(COIN)); assert.equal(soma(outraTaxa), 50n * BigInt(COIN));
  cheias.add(toHex(raizDe('taxa 2').addr)); assert.equal((await esperada()).saidas[0].type, 1, 'sem raiz da taxa livre, volta para a lista de hoje');
  assert.equal((await dev.cadeia.adicionarLista(encodeListaRaizes(raizDe('taxa 1'), raizDe('z')))).status, 'inválida', 'ninguém minera para a raiz da taxa');
});

await t('índice das chaves: igual ao da cadeia em cada altura, acompanha reorganização, e conta o destravamento', async () => {
  const dev = await ambiente(); await solo(dev, 8); await pool(dev, [v2('a'), v2('b')], 5);
  for (const r of [raizDe('a principal'), raizDe('b principal'), raizDe('taxa 1')]) assert.equal(dev.ctx.indice.usosAte(nome(r), dev.chain.height), dev.chain.raizes.get(nome(r)).coinbase);
  const topo = dev.chain.height, usos = dev.ctx.indice.usosAte(nome(raizDe('taxa 1')), topo);
  assert.equal(usos, 5); assert.equal(dev.ctx.indice.usosAte(nome(raizDe('taxa 1')), topo - 2), 3);
  // outro ramo, sem a pool nos 2 últimos blocos, vence
  const outro = await new Chain(memoryChainStore(), { net: NET, clock: () => dev.now }).init();
  for (let h = 1; h <= topo - 2; h++) await outro.addBlock(dev.chain.entryAt(h).bytes);
  const lado = { ...dev, chain: outro, now: dev.now }; await solo(lado, 4); dev.now = lado.now;
  for (let h = topo - 1; h <= outro.height; h++) await dev.chain.addBlock(outro.entryAt(h).bytes);
  assert.equal(dev.chain.tipHex, outro.tipHex); assert.equal(dev.ctx.indice.usosAte(nome(raizDe('taxa 1')), dev.chain.height), 3);
  const { indice } = criarContexto(dev.op); const falsa = { best: ['x'], entries: new Map([['x', { txs: [{ tx: { coinbase: null, version: 3, inputs: [{ chave: 40000 }], outputs: [{ value: 5, type: 5, addr: h32('d') }] } }, { tx: { coinbase: null, version: 3, inputs: [{ chave: 7 }], outputs: [{ value: 5, type: 5, addr: h32('e') }] } }] }]]) };
  indice.chain = falsa; assert.equal(indice.usosAte(`5:${toHex(h32('d'))}`, 0), 1); assert.equal(indice.usosAte(`5:${toHex(h32('e'))}`, 0), 0);
});

await t('na última chave: o destravamento de terceiro fica para depois e o bloco da pool continua válido', async () => {
  const dev = await ambiente(); await solo(dev, 8); const r = raizDe('taxa 1');
  const v3 = { tx: { version: 3, inputs: [{ prevTxid: h32('p'), chave: 40000, prova: {} }], outputs: [{ type: 5, addr: r.addr, value: 1 }] }, txidHex: 'aa' };
  ENCHER(dev, r, 1); assert.equal(dev.chain._semEstourarRaizes([v3]).length, 0);
  ENCHER(dev, r, 2); assert.equal(dev.chain._semEstourarRaizes([v3]).length, 1);
});

await t('sessão: antes da ativação usa a lista de hoje; depois troca para as raízes, e troca de raiz com metade usada', async () => {
  const dev = await ambiente(); let pedidos = 0, conta = 0;
  const m = new Map(), s = new PoolSessao({ chain: dev.chain, guarda: { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }, novosEnderecos: async (n) => { pedidos++; return Array.from({ length: n }, (_, i) => ({ tipo: 1, addr: h32(`s${pedidos}-${i}`) })); },
    novasRaizes: async ({ atual }) => { conta++; return atual ? [atual[1], raizDe('s' + (conta + 1))] : [raizDe('s1'), raizDe('s2')]; } });
  s.ctx = dev.ctx; s.cadeia = dev.cadeia; s.relay = { publicarLista: async () => {}, pronto: true };
  await s._garantirLista(); assert.equal(pedidos, 1); assert.equal(decodeLista(s.listaBytes, { raiz: true }).length, 100);
  await solo(dev, 8); await s._garantirLista(); assert.deepEqual([pedidos, conta], [1, 1]);
  assert.deepEqual(decodeLista(s.listaBytes, { raiz: true }).map((e) => toHex(e.addr)), [toHex(raizDe('s1').addr), toHex(raizDe('s2').addr)]);
  await s._garantirLista(); assert.equal(conta, 1);
  const usos = new Map(), real = dev.ctx.indice.usosAte.bind(dev.ctx.indice); dev.ctx.indice.usosAte = (n, h) => usos.get(n) ?? real(n, h);
  usos.set(nome(raizDe('s1')), 16383); await s._garantirLista(); assert.equal(conta, 1);
  usos.set(nome(raizDe('s1')), 16384); await s._garantirLista(); assert.equal(conta, 2);
  assert.equal(toHex(decodeLista(s.listaBytes, { raiz: true })[0].addr), toHex(raizDe('s2').addr), 'a reserva vira principal');
  const c = await s.candidato(); assert.ok(c.meta);
});

console.log(`\n${ok} testes do Endereço Raiz (parte 4, pool) passaram`);
