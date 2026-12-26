// A pool cheia de gente: milhares de partes, centenas de mineradores com duas raízes cada, e um segundo aparelho que
// baixa tudo do zero e precisa chegar ao mesmo resultado. Compara com as listas de uso único de hoje.
//   node --no-warnings sim/raiz-escala-pool.mjs [partes=3000] [mineradores=720]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget, powHash } from '../src/core/block.js';
import { SINAL_RAIZ } from '../src/core/raiz.js';
import { toHex } from '../src/core/bytes.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { PAGAMENTO_MINIMO } from '../src/pool/divisao.js';
import { encodeLista, encodeListaRaizes } from '../src/pool/parte.js';
import { criarContexto, montarCandidato } from '../src/pool/rede.js';

const PARTES = +(process.argv[2] ?? 3000), GENTE = +(process.argv[3] ?? 720);
const net = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 8, coinbaseMaturity: 3, raiz: { inicio: 1, janela: 4, limiar: 4 } };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest()), raizDe = (n) => ({ tipo: 5, addr: h32('raiz ' + n) });
let agora = net.genesisTime + 60;
const aparelho = async () => {
  const chain = await new Chain(memoryChainStore(), { net, clock: () => agora }).init();
  const ctx = criarContexto({ chain, listaTaxa: Array.from({ length: 2000 }, (_, i) => ({ tipo: 1, addr: h32('taxa' + i) })), raizesTaxa: [raizDe('taxa 1'), raizDe('taxa 2')], alturaRegra2: 0, alturaRegra3: 5 });
  return { chain, ctx, cadeia: new CadeiaDePartes({ limite: 1n << 254n, contexto: ctx }) };
};
async function moer(cab, alvo, alvoRede) {
  const hb = cab.slice();
  for (let n = 0; ; n++) { hb[77] = n >>> 24; hb[78] = (n >>> 16) & 255; hb[79] = (n >>> 8) & 255; hb[80] = n & 255; const h = await powHash(hb, net); if (hashMeetsTarget(h, alvo)) return { nonce: hb.slice(73, 81), ehBloco: hashMeetsTarget(h, alvoRede) }; }
}
async function rodada(nome, lista) {
  agora = net.genesisTime + 60; const a = await aparelho(), tudo = [], tempos = []; let blocos = 0, maiorCoinbase = 0, maiorBloco = 0;
  const sozinho = async (i) => { agora += 60; const t = await a.chain.template(h32('solo' + i), SINAL_RAIZ), { nonce } = await moer(t.headerBytes, t.target, t.target); const b = encodeBlock({ ...t.header, nonce }, t.txs); assert.equal((await a.chain.addBlock(b)).status, 'aceito'); tudo.push(['bloco', b]); };
  for (let i = 0; i < 9; i++) await sozinho(i);
  const raizes = []; for (let i = 0; i < GENTE; i++) { const l = lista(i), r = await a.cadeia.adicionarLista(l); assert.equal(r.status, 'aceita', r.motivo); raizes.push(Uint8Array.from(Buffer.from(r.raiz, 'hex'))); tudo.push(['lista', l]); }
  for (let i = 0; i < PARTES; i++) {
    agora += 30; if (agora - a.chain.tip.header.time > 3600) await sozinho('azar' + i); // a pool passou uma hora sem achar bloco
    const c = await montarCandidato({ chain: a.chain, cadeia: a.cadeia, raiz: raizes[i % GENTE], tempo: agora });
    const { nonce, ehBloco } = await moer(c.cabecalho, c.alvoParte, c.alvoRede), { parte, bloco } = c.finalizar(nonce, ehBloco);
    const t = performance.now(), r = await a.cadeia.adicionar(parte); tempos.push(performance.now() - t); assert.equal(r.status, 'aceita', `parte ${i}: ${r.motivo}`); tudo.push(['parte', parte]);
    if (!ehBloco) continue;
    const rb = await a.chain.addBlock(bloco); assert.equal(rb.status, 'aceito', rb.reason); tudo.push(['bloco', bloco]); blocos++;
    const s = a.chain.tip.txs[0].tx.outputs; maiorCoinbase = Math.max(maiorCoinbase, s.length); maiorBloco = Math.max(maiorBloco, bloco.length);
    assert.equal(s.reduce((x, o) => x + o.value, 0), blockReward(a.chain.height, net), 'a recompensa inteira foi dividida');
    assert.ok(s.every((o) => o.value >= PAGAMENTO_MINIMO && o.addr.some((x) => x)), 'ninguém abaixo do mínimo, nada sem dono');
  }
  const b = await aparelho(), t0 = performance.now(); for (const [q, x] of tudo) { const r = q === 'bloco' ? await b.chain.addBlock(x) : q === 'lista' ? await b.cadeia.adicionarLista(x) : await b.cadeia.adicionar(x); assert.ok(['aceito', 'aceita'].includes(r.status), `segundo aparelho: ${r.motivo ?? r.reason}`); }
  const dt = performance.now() - t0, conta = (x) => createHash('sha256').update(JSON.stringify([x.cadeia.ponta.hex, x.chain.tipHex, [...x.chain.raizes].sort(), [...x.chain.utxo].map(([k, u]) => [k, u.value, u.chave]).sort()])).digest('hex');
  assert.equal(conta(a), conta(b), 'os dois aparelhos chegaram ao mesmo lugar');
  if (a.chain.raizes.size) for (const [k, f] of a.chain.raizes) assert.equal(a.ctx.indice.usosAte(k, a.chain.height), f.coinbase, 'índice da pool = contador da cadeia');
  const fim = tempos.slice(-500).sort((x, y) => x - y);
  console.log(`${nome}: ${PARTES} partes, ${GENTE} mineradores, ${blocos} blocos · conferir uma parte: ${fim[fim.length >> 1].toFixed(1)} ms no meio, ${fim[Math.floor(fim.length * 0.99)].toFixed(1)} ms nas piores · baixar tudo do zero: ${(dt / 1000).toFixed(0)} s · até ${maiorCoinbase} pagamentos na recompensa (${(maiorBloco / 1024).toFixed(1)} KB)`);
}
await rodada('uso único', (i) => encodeLista(Array.from({ length: 200 }, (_, n) => ({ tipo: 1, addr: h32(`m${i}/${n}`) }))));
await rodada('duas raízes', (i) => encodeListaRaizes(raizDe(`m${i} p`), raizDe(`m${i} r`)));
console.log('recompensa inteira dividida em todos os blocos, nada sem dono, e o segundo aparelho igual ao primeiro');
