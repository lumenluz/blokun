// A mesma parte chegando duas vezes ao mesmo tempo (dois relays, ou o histórico e o ao vivo do mesmo relay).
// Antes ela entrava em dobro na lista da altura: quando virava tio, o aparelho a citava duas vezes e a própria parte
// dele era recusada ("tio repetido"). Rode com: node tests/pool-parte-em-dobro.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { hashMeetsTarget, powHash } from '../src/core/block.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { encodeLista } from '../src/pool/parte.js';
import { criarContexto, montarCandidato } from '../src/pool/rede.js';

const NET = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 20 };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const fim = (nome) => ({ tipo: 1, addr: h32(nome) });
let agora = NET.genesisTime + 60;
const chain = await new Chain(memoryChainStore(), { net: NET, clock: () => agora }).init();
const nova = async () => {
  const c = new CadeiaDePartes({ limite: (1n << 256n) - 1n, contexto: criarContexto({ chain, listaTaxa: Array.from({ length: 9 }, (_, i) => fim('taxa' + i)), alturaRegra2: 0 }) });
  c.r = {};
  for (const n of ['a', 'b']) c.r[n] = new Uint8Array(Buffer.from((await c.adicionarLista(encodeLista([0, 1, 2].map((i) => fim(n + i))))).raiz, 'hex'));
  return c;
};
const minerar = async (cadeia, raiz) => {
  agora += 5;
  const c = await montarCandidato({ chain, cadeia, raiz }), hb = c.cabecalho.slice();
  for (let n = 0; ; n++) { hb[79] = n >>> 8; hb[80] = n & 255; if (hashMeetsTarget(await powHash(hb, NET), c.alvoParte)) return c.finalizar(hb.slice(73, 81)).parte; }
};

const [x, y] = [await nova(), await nova()], entrar = async (c, b) => assert.equal((await c.adicionar(b)).status, 'aceita');
const primeira = await minerar(x, x.r.a);
await entrar(x, primeira); await entrar(y, primeira);
// dois mineradores acham a segunda parte ao mesmo tempo: uma delas vira tio
const irmas = [await minerar(x, x.r.a), await minerar(y, y.r.b)];
const r = await Promise.all(irmas.flatMap((b) => [x.adicionar(b), x.adicionar(b), x.adicionar(b)]));
assert.deepEqual(r.map((e) => e.status).sort(), ['aceita', 'aceita', 'duplicada', 'duplicada', 'duplicada', 'duplicada']);
assert.equal(x.porAltura.get(1).length, 2, 'cada parte uma vez só');
console.log('  ✓ a mesma parte três vezes ao mesmo tempo entra uma vez só');

const seguinte = await x.adicionar(await minerar(x, x.r.a));
assert.equal(seguinte.status, 'aceita', seguinte.motivo);
assert.equal(x.ponta.tiosEntradas.length, 1);
console.log('  ✓ a parte seguinte cita a irmã uma vez e é aceita');

// a parte do próprio aparelho volta do relay antes de terminar de entrar: continua sendo aceita, sem dobrar
const minha = await minerar(x, x.r.b);
let voltou;
const m = await x.adicionar(minha, { publicarLocal: async () => { voltou = await x.adicionar(minha); return true; } });
assert.deepEqual([m.status, voltou.status, x.porAltura.get(3).length], ['aceita', 'aceita', 1]);
console.log('  ✓ a parte do próprio aparelho que volta do relay no meio do caminho conta como aceita, uma vez\n\n3 testes · 0 falhas');
