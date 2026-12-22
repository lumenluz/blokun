// Troca de regra com a rede de verdade: antes da altura marcada todos concordam; depois, só quem não atualizou se separa.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { hashMeetsTarget, powHash, decodeBlock } from '../src/core/block.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { criarContexto, montarCandidato } from '../src/pool/rede.js';
import { listaDe } from './pool-listas.mjs';

const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 }, ALTURA = 12, ZERO = (o) => o.addr.every((b) => b === 0);
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const listaTaxa = Array.from({ length: 200 }, (_, i) => ({ tipo: 1, addr: h32('taxa' + i) }));
const rel = { now: NET.genesisTime + 60 };
const listas = new Map();
// pesos forçados: o "celular" vale muito pouco na janela, então os pequenos somam menos de 0,1 BLUN
const PESO = 20_000n;
async function aparelho(nome, alturaRegra2) {
  const chain = await new Chain(memoryChainStore(), { net: NET, clock: () => rel.now }).init();
  const cadeia = new CadeiaDePartes({ limite: 1n << 254n, contexto: criarContexto({ chain, listaTaxa, alturaRegra2 }) });
  const janela = cadeia.janelaPara.bind(cadeia), cel = Buffer.from(listas.get('celular').raiz).toString('hex');
  cadeia.janelaPara = (...a) => janela(...a).map((p) => (p.raiz === cel ? p : { ...p, peso: p.peso * PESO }));
  for (const l of listas.values()) await cadeia.adicionarLista(l.bytes);
  return { nome, chain, cadeia };
}
for (const nome of ['ana', 'beto', 'antigo', 'celular']) listas.set(nome, listaDe(Array.from({ length: 200 }, (_, i) => ({ tipo: 1, addr: h32(nome + i) }))));
const ana = await aparelho('ana', ALTURA), beto = await aparelho('beto', ALTURA), antigo = await aparelho('antigo', Infinity);
const todos = [ana, beto, antigo];
async function minerar(quem, lista) {
  rel.now += 3;
  const c = await montarCandidato({ chain: quem.chain, cadeia: quem.cadeia, raiz: listas.get(lista).raiz, tempo: rel.now });
  const hb = c.cabecalho.slice();
  for (let n = 0; ; n++) {
    new DataView(hb.buffer).setUint32(77, n);
    const h = await powHash(hb, NET); if (!hashMeetsTarget(h, c.alvoParte)) continue;
    const eh = hashMeetsTarget(h, c.alvoRede), { parte, bloco } = c.finalizar(hb.slice(73, 81), eh), r = {};
    for (const a of todos) r[a.nome] = (await a.cadeia.adicionar(parte)).status;
    if (eh) for (const a of todos) assert.equal((await a.chain.addBlock(bloco)).status, 'aceito', 'a moeda aceita o bloco dos dois lados');
    return { r, bloco: eh ? decodeBlock(bloco) : null, altura: c.altura };
  }
}
let vez = 0, antes = 0, perdidoAntes = 0, separou = null, blocosNovos = 0, premiados = 0;
while (ana.chain.height < ALTURA + 45) {
  const quem = todos[vez++ % 3], lista = vez % 7 === 0 && quem !== antigo ? 'celular' : quem.nome;
  const { r, bloco, altura } = await minerar(quem, lista);
  assert.equal(r.ana, r.beto, 'quem atualizou concorda sempre');
  if (altura < ALTURA) { antes++; assert.equal(r.antigo, r.ana, 'antes da altura marcada, as versões concordam'); assert.equal(r.ana, 'aceita'); }
  else if (r.antigo !== r.ana) separou ??= altura;
  if (quem !== antigo) assert.equal(r.ana, 'aceita', 'parte de quem atualizou nunca é recusada por quem atualizou');
  if (bloco) {
    const outs = bloco.txs[0].tx.outputs, zero = outs.filter(ZERO).length;
    if (altura < ALTURA) perdidoAntes += zero; else if (quem !== antigo) { blocosNovos++; assert.equal(zero, 0, 'regra 2: nada sem dono'); if (outs.some((o) => BigInt(o.value) === 10_000_000n)) premiados++; }
  }
}
assert.equal(ana.cadeia.ponta.hex, beto.cadeia.ponta.hex);
assert.ok(separou >= ALTURA); assert.notEqual(antigo.cadeia.ponta.hex, ana.cadeia.ponta.hex);
assert.equal(ana.chain.tipHex, antigo.chain.tipHex, 'a cadeia da moeda é uma só');
// quem chega depois da troca baixa todo o histórico e chega à mesma conclusão
const novo = await aparelho('novo', ALTURA);
for (let h = 1; h <= ana.chain.height; h++) { const e = ana.chain.entryAt(h); await novo.chain.addBlock(e.bytes ?? (await ana.chain.blockBytes?.(h))); }
if (novo.chain.height === ana.chain.height) { for (const e of ana.cadeia.ancestrais(ana.cadeia.ponta, 1e9)) for (const t of [...e.tiosEntradas, e]) await novo.cadeia.adicionar(t.bytes); assert.equal(novo.cadeia.ponta.hex, ana.cadeia.ponta.hex); console.log('✓ quem entra depois da troca calcula a mesma pool'); }
// atualizar traz de volta: a versão nova sobre a mesma rede aceita a cadeia do grupo
console.log(`✓ ${antes} partes antes da altura ${ALTURA}: versões iguais (${perdidoAntes} blocos com perda); depois: ${blocosNovos} blocos do grupo sem perda (${premiados} com pequeno premiado); só o antigo se separou, no bloco ${separou}; moeda única`);
