// Endereço Raiz · parte 5: o minerador. Raízes vêm no enderecos.txt (só dados públicos), a escolha sai da cadeia,
// e quem mina sozinho sinaliza quando o código conhece a proposta. Rode com: node tests/raiz-minerador.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget, powHash } from '../src/core/block.js';
import { addressFromText, addressToText, lerEndereco } from '../src/core/address.js';
import { toHex, textDecoder } from '../src/core/bytes.js';
import { SINAL_RAIZ, textoDoBloco } from '../src/core/raiz.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { escolherRaizes, lerArquivoEnderecos, notificarEnderecos, PAUSA_ENDERECOS } from '../src/pool/enderecos.js';
import { criarContexto } from '../src/pool/rede.js';
import { decodeLista } from '../src/pool/parte.js';
import { ALTURA_REGRA_3 } from '../src/pool/regra.js';
import { PoolSessao } from '../src/pool/sessao.js';

const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const raizDe = (n) => ({ tipo: 5, addr: h32('raiz ' + n) }), CHEIA = 32768, METADE = 16384;
const nome = (r) => `${r.tipo}:${toHex(r.addr)}`, hexes = (l) => l.map((e) => toHex(e.addr));
let ok = 0;
const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };
const comuns = await Promise.all(Array.from({ length: 30 }, (_, i) => addressToText(h32('comum' + i))));
const linha = async (n, tipo = 5) => '# raiz ' + await addressToText(h32('raiz ' + n), tipo);

await t('arquivo: o de hoje lê igual; com raízes, lê as duas coisas; raiz estragada nunca é ignorada em silêncio', async () => {
  const hoje = await lerArquivoEnderecos('# comentário\r\n' + comuns.join('\r\n') + '\r\n');
  assert.equal(hoje.enderecos.size, 30); assert.deepEqual(hoje.raizes, []); assert.deepEqual([...hoje.enderecos.keys()], comuns.map((_, i) => toHex(h32('comum' + i))));
  const novo = await lerArquivoEnderecos([await linha('a'), await linha('b'), ...comuns].join('\n'));
  assert.equal(novo.enderecos.size, 30); assert.deepEqual(novo.raizes, [raizDe('a'), raizDe('b')], 'na ordem do arquivo');
  const boa = await linha('b'), torta = boa.slice(0, -1) + (boa.endsWith('a') ? 'c' : 'a');
  for (const ruim of [[await linha('a')], [boa, boa], [boa, torta], [boa, await linha('x', 3)], [boa, await linha('x', 1)], [boa, '# raiz']]) await assert.rejects(lerArquivoEnderecos([...ruim, ...comuns].join('\n')));
  await assert.rejects(lerArquivoEnderecos([await linha('a'), await linha('b'), ...comuns.slice(0, 19)].join('\n')), /20 endereços/);
  await assert.rejects(lerArquivoEnderecos([(await linha('a')).slice(7), ...comuns].join('\n')), undefined, 'raiz fora da linha própria');
  await assert.rejects(addressFromText((await linha('a')).slice(7)), /ainda não suportado/); // o pagamento continua recusando
  assert.deepEqual(await lerEndereco((await linha('a')).slice(7)), raizDe('a'));
});

await t('escolha da raiz: em ordem, troca na metade, aproveita as metades que sobraram e nunca devolve cheia na frente', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map(raizDe), com = (...n) => { const m = new Map([a, b, c].map((r, i) => [nome(r), n[i] ?? 0])); return (r) => m.get(nome(r)); };
  const par = (l, ...n) => escolherRaizes(l, com(...n));
  assert.deepEqual(par([a, b, c], 0), [a, b]); assert.deepEqual(par([a, b, c], METADE - 1), [a, b]);
  assert.deepEqual(par([a, b, c], METADE), [b, c]); assert.deepEqual(par([a, b, c], METADE, METADE), [c, a]);
  assert.deepEqual(par([a, b, c], METADE, METADE, METADE), [a, b]); assert.deepEqual(par([a, b, c], CHEIA, METADE, METADE), [b, c]);
  assert.deepEqual(par([a, b], METADE), [b, a]); assert.deepEqual(par([a, b], CHEIA, METADE), [b, a]);
  assert.equal(par([a]), null); assert.equal(par([]), null);
  // vida inteira de um arquivo com 3 raízes: cada chave é usada, nenhuma duas vezes
  const usos = new Map([a, b, c].map((r) => [nome(r), 0])); let blocos = 0;
  for (;;) { const p = escolherRaizes([a, b, c], (r) => usos.get(nome(r))), d = p.find((r) => usos.get(nome(r)) < CHEIA); if (!d) break; usos.set(nome(d), usos.get(nome(d)) + 1); blocos++; }
  assert.equal(blocos, 3 * CHEIA);
});

await t('sinal: na rede oficial todo bloco deste código sinaliza; na de testes o texto não muda', async () => {
  assert.equal(textoDoBloco(NETWORKS.principal), 'Blokun ' + SINAL_RAIZ); assert.equal(textoDoBloco(NETWORKS.teste), 'Blokun');
  assert.equal(textoDoBloco({ raiz: { inicio: 1 } }), 'Blokun ' + SINAL_RAIZ);
  assert.equal(ALTURA_REGRA_3, NETWORKS.principal.raiz.inicio, 'a pool sinaliza desde o primeiro bloco da contagem');
});

const NET = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 6, coinbaseMaturity: 3, raiz: { inicio: 1, janela: 4, limiar: 4 } };
async function sessao({ raizes = [raizDe('a'), raizDe('b')], comunsLivres = 1000, ativar = true, guarda = new Map() } = {}) {
  const d = { now: NET.genesisTime + 60, guarda, usos: new Map(), pedidos: 0, publicadas: [] };
  d.chain = await new Chain(memoryChainStore(), { net: NET, clock: () => d.now }).init();
  d.minerar = async (n) => { for (let i = 0; i < n; i++) {
    d.now += 60; const tpl = await d.chain.template(h32('solo' + d.chain.height), textoDoBloco(NET)), hb = tpl.headerBytes.slice();
    for (let k = 0; ; k++) { hb[79] = k >>> 8; hb[80] = k & 255; if (hashMeetsTarget(await powHash(hb, NET), tpl.target)) break; }
    assert.equal((await d.chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs))).status, 'aceito');
  } };
  if (ativar) await d.minerar(8);
  const s = d.s = new PoolSessao({ chain: d.chain, guarda: { get: (k) => guarda.get(k) ?? null, set: (k, v) => guarda.set(k, v) }, raizesDaCarteira: () => raizes,
    novosEnderecos: async (n) => { d.pedidos++; const l = Math.min(n, comunsLivres); comunsLivres -= l; if (l < 20) throw new Error(PAUSA_ENDERECOS); return Array.from({ length: l }, (_, i) => ({ tipo: 1, addr: h32(`c${comunsLivres}-${i}`) })); } });
  s.ctx = criarContexto({ chain: d.chain, listaTaxa: Array.from({ length: 60 }, (_, i) => ({ tipo: 1, addr: h32('taxa' + i) })), alturaRegra2: 0, alturaRegra3: 1 });
  const real = s.ctx.indice.usosAte.bind(s.ctx.indice); s.ctx.indice.usosAte = (n, h) => d.usos.get(n) ?? real(n, h);
  s.cadeia = new CadeiaDePartes({ limite: 1n << 254n, contexto: s.ctx }); s.relay = { publicarLista: async (b) => d.publicadas.push(b), pronto: true };
  d.gastar = (n, q) => d.usos.set(nome(raizDe(n)), q); d.atual = () => decodeLista(s.listaBytes, { raiz: true });
  return d;
}

await t('sessão: lista de hoje antes da ativação, raízes depois, troca na metade; sem gastar endereços comuns à toa', async () => {
  const d = await sessao({ ativar: false }); await d.s._garantirLista(); assert.equal(d.atual().length, 100); assert.equal(d.pedidos, 1); assert.equal(d.s.usandoRaizes, false);
  await d.minerar(8); await d.s._garantirLista(); assert.deepEqual(hexes(d.atual()), hexes([raizDe('a'), raizDe('b')])); assert.equal(d.s.usandoRaizes, true);
  const n = d.publicadas.length; await d.s._garantirLista(); assert.equal(d.publicadas.length, n, 'não republica à toa');
  d.gastar('a', METADE); await d.s._garantirLista(); assert.deepEqual(hexes(d.atual()), hexes([raizDe('b'), raizDe('a')])); assert.equal(d.pedidos, 1);
  assert.ok((await d.s.candidato()).cabecalho);
  // recebimentos: número da chave e altura, só os últimos, e o número não anda para trás
  d.usos.clear(); d.s.ctx.indice.usos.set(nome(raizDe('a')), [3, 5, 6, 8]); assert.deepEqual(d.s.recebimentos(raizDe('a'), 2), [[2, 6], [3, 8]]); assert.deepEqual(d.s.recebimentos(raizDe('b')), []);
});

await t('raízes no fim: continua na pool com a lista de hoje, antes de perder o peso da janela; sem nada, pausa como hoje', async () => {
  const d = await sessao(); await d.s._garantirLista(); const reserva = d.s.reservaCauda();
  d.gastar('a', CHEIA); d.gastar('b', CHEIA - reserva - 1); await d.s._garantirLista(); assert.equal(d.s.usandoRaizes, true); assert.equal(d.pedidos, 0);
  d.gastar('b', CHEIA - reserva); await d.s._garantirLista(); assert.equal(d.s.usandoRaizes, false); assert.equal(d.pedidos, 1); assert.ok((await d.s.candidato()).cabecalho);
  const semNada = await sessao({ comunsLivres: 0 }); await semNada.s._garantirLista(); semNada.gastar('a', CHEIA); semNada.gastar('b', CHEIA); await assert.rejects(semNada.s.candidato(), { message: PAUSA_ENDERECOS });
});

await t('voltar à versão antiga: a lista guardada é sempre a de hoje, que o código antigo sabe ler', async () => {
  const guarda = new Map(), d = await sessao({ ativar: false, guarda }); await d.s._garantirLista(); const antiga = guarda.get('pool.lista');
  await d.minerar(8); await d.s._garantirLista(); assert.equal(d.s.usandoRaizes, true); assert.equal(guarda.get('pool.lista'), antiga);
  assert.equal(decodeLista(new Uint8Array(Buffer.from(antiga, 'hex'))).length, 100);
  d.gastar('a', CHEIA); d.gastar('b', CHEIA); await d.s._garantirLista(); assert.equal(toHex(d.s.listaBytes), antiga, 'as raízes acabaram com o programa aberto'); assert.equal(d.pedidos, 1);
  // reinício com a proposta ativa e as raízes esgotadas: reaproveita a lista guardada em vez de gastar outra
  const e = await sessao({ guarda }); e.gastar('a', CHEIA); e.gastar('b', CHEIA); await e.s._garantirLista(); assert.equal(toHex(e.s.listaBytes), antiga); assert.equal(e.pedidos, 0);
  // reinício no meio do uso das raízes: escolhe a mesma, sem nada guardado sobre elas
  const f = await sessao({ guarda }); f.gastar('a', METADE + 5); await f.s._garantirLista(); assert.deepEqual(hexes(f.atual()), hexes([raizDe('b'), raizDe('a')]));
  // reorganização desfaz a ativação: volta para a lista de hoje
  const g = await sessao(); await g.s._garantirLista(); g.chain.estadoRaiz = () => ({ estado: 'travada' }); g.s.ctx.raizLivre = () => false; await g.s._garantirLista(); assert.equal(g.s.usandoRaizes, false);
});

await t('aviso de recebimento: a mesma raiz recebe em blocos seguidos e cada um aparece', async () => {
  const log = [], avisar = notificarEnderecos((x) => log.push(x)), pagos = (...h) => new Map(h.map((altura, i) => [`r:${i}`, { altura, conta: true }]));
  avisar({ restantes: 65536, reserva: 65, pagos: pagos(), agora: 0, unidade: 'recebimentos' });
  avisar({ restantes: 65534, reserva: 65, pagos: pagos(20, 21), agora: 1000, unidade: 'recebimentos' });
  assert.deepEqual(log, ['Recebido no bloco #20 · restam 65535 recebimentos', 'Recebido no bloco #21 · restam 65534 recebimentos']);
});

console.log(`\n${ok} testes do Endereço Raiz (parte 5, minerador) passaram`);
