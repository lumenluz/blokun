// O duelo na hora em cadeia de verdade: assinaturas, lacres e blocos reais.   node tests/duelo-na-hora.test.mjs
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { toHex } from '../src/core/bytes.js';
import { Donos } from '../src/monolito/donos.js';
import { ESPERA, JANELA, Rodadas, aceita, fechar, lacre, lerMesa, lerPasso, mesa, mostra } from '../src/monolito/rodada.js';
import { ATAQUE, DEFESA } from '../src/bluncard/regras.js';
import { COIN, NET, ATIVA_EM, nova, minerar, vazios, gastarRaiz, saidaRaiz, moedasDaRaiz } from './raiz-util.mjs';
let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); };
const sem = (s) => new TextEncoder().encode(s.padEnd(32, '.')), [ANA, BIA, CAIO] = await Promise.all(['ana', 'bia', 'caio'].map((s) => criarRaiz(sem(s), 3))), nome = (r) => `${r.tipo}:${toHex(r.endereco)}`, A = nome(ANA), B = nome(BIA), H = (i) => ATIVA_EM + i, FORCA = (h) => 1 + (h * 7919 % 97), sal = (s) => sem(s).slice(0, 14);
async function ler(c, ate = c.height) {
  const d = new Donos({ inicio: ATIVA_EM, forca: FORCA, nasce: (h) => { const o = c.entryAt(h).txs[0].tx.outputs[0]; return { type: o.type ?? 1, addr: o.addr }; } });
  for (let h = 1; h <= ate; h++) await d.bloco(h, c.entryAt(h).txs.slice(1).map((x) => ({ id: x.txidHex, tx: x.tx, de: x.tx.inputs.map((i) => ({ type: 1, ...c.allOutputs.get(toHex(i.prevTxid))[i.prevIndex] })) })));
  return { d, r: d.rodadas, dono: (i) => d.pecas.get(H(i)).dono, u: () => [...d.rodadas.duelos.values()].at(-1) };
}
const base = async () => { const c = await nova({ ...NET, coinbaseMaturity: 3 }); await vazios(c, ATIVA_EM - 1); for (const r of [ANA, BIA, ANA, BIA, ANA, BIA, CAIO, CAIO]) assert.equal((await minerar(c, { cb: [saidaRaiz(r, 50 * COIN)] })).status, 'aceito'); await vazios(c, 12); return { c, usadas: new Set() }; };
const manda = async (m, r, campo, saidas = [], frente = []) => { const k = moedasDaRaiz(m.c, r).find((x) => x.value > COIN && !m.usadas.has(x.txid) && m.c.height + 1 - x.height >= 12); assert.ok(k, 'falta moeda madura'); m.usadas.add(k.txid); const s = [...frente, ...saidas]; return gastarRaiz([k], [...s, saidaRaiz(r, k.value - 1000 - s.reduce((x, o) => x + o.value, 0))], { devolucao: campo }); };
const um = async (s) => ({ value: 1, type: 1, addr: await lacre(s) }), inclui = async (m, ...l) => { const r = await minerar(m.c, { txs: l.map((x) => x.bytes) }); assert.equal(r.status, 'aceito', r.reason); };
const num = (x) => x.id, abre = async (m, tipo, aposta, sa, sb) => manda(m, ANA, mesa({ tipo, cartas: 1, aposta, rival: B }), [], [await um(sa), await um(sb)]);
// a de Ana (0) contra a de Bia (1), escolhidas para Ana vencer no ataque
const [ia, ib] = [0, 2, 4].flatMap((a) => [1, 3, 5].map((b) => [a, b])).find(([a, b]) => FORCA(H(a)) > FORCA(H(b))), SA = fechar([[H(ia), ATAQUE]], sal('a')), SB = fechar([[H(ib), ATAQUE]], sal('b'));

await t('os campos vão e voltam, e lixo é recusado', () => { const m = lerMesa(mesa({ tipo: 'blun', cartas: 5, aposta: 21e14, antes: ['ab'.repeat(32), null], rival: B })); assert.deepEqual([m.tipo, m.cartas, m.aposta, m.antes, m.rival], ['blun', 5, 21e14, ['ab'.repeat(5), '0'.repeat(10)], B.split(':')[1].slice(0, 12)]); for (const x of [{ tipo: 'blun', cartas: 2, aposta: 1e6 }, { tipo: 'carta', cartas: 6 }, { tipo: 'carta', cartas: 1, aposta: 5 }]) assert.equal(lerMesa(mesa({ ...x, rival: B })), null); });
await t('duelo inteiro num bloco só, em qualquer ordem: as cartas não aparecem antes, e a vencida muda de dono', async () => {
  for (const ordem of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1]]) { const m = await base(), M = await abre(m, 'carta', 0, SA, SB), X = await manda(m, BIA, aceita(num(M))), l = [M, X, await manda(m, ANA, mostra(SA)), await manda(m, BIA, mostra(SB))]; await inclui(m, ...ordem.map((i) => l[i])); const f = await ler(m.c); assert.equal(f.u().como, 'jogado'); assert.equal(f.dono(ib), A); assert.equal(f.dono(ia), A); assert.ok([...f.d.pecas.values()].every((p) => !p.duelo)); }
});
await t('valendo BLUN: o pagamento de quem perdeu quita na hora; sem ele, no prazo a carta passa', async () => {
  for (const pagou of [true, false]) { const m = await base(), v = 3 * COIN, M = await abre(m, 'blun', v, SA, SB), id = num(M), l = [M, await manda(m, BIA, aceita(id)), await manda(m, ANA, mostra(SA))]; if (pagou) l.push(await manda(m, BIA, mostra(SB), [saidaRaiz(ANA, v)])); else l.push(await manda(m, BIA, mostra(SB)));
    await inclui(m, ...l); let f = await ler(m.c); if (pagou) { assert.equal(f.u().como, 'pago'); assert.equal(f.dono(ib), B); } else { assert.equal(f.u().deve.quem, 1); await vazios(m.c, ESPERA); f = await ler(m.c); assert.equal(f.u().como, 'não pagou'); assert.equal(f.dono(ib), A); } }
});
await t('quem perdeu não esconde a jogada: o vencedor pode mostrar as duas', async () => { const m = await base(), M = await abre(m, 'carta', 0, SA, SB); await inclui(m, M, await manda(m, BIA, aceita(num(M))), await manda(m, ANA, mostra(SA)), await manda(m, ANA, mostra(SB))); assert.equal((await ler(m.c)).dono(ib), A); });
await t('aceite trocado não troca a jogada; mesa trocada anula, e ninguém perde nada', async () => {
  let m = await base(), M = await abre(m, 'carta', 0, SA, SB); const outra = fechar([[H(ib), DEFESA]], sal('c')); await inclui(m, M, await manda(m, BIA, aceita(num(M)), [], [await um(outra)]), await manda(m, ANA, mostra(SA)), await manda(m, BIA, mostra(outra))); let f = await ler(m.c); assert.equal(f.u().jogadas[1], null); await vazios(m.c, ESPERA); f = await ler(m.c); assert.equal(f.u().como, 'não abriu'); assert.equal([1, 3, 5].filter((i) => f.dono(i) === A).length, 1);
  m = await base(); M = await abre(m, 'carta', 0, SA, SB); const M2 = await abre(m, 'carta', 0, outra, SB); await inclui(m, M2, await manda(m, BIA, aceita(num(M))), await manda(m, BIA, mostra(SB))); await vazios(m.c, JANELA); f = await ler(m.c); assert.equal(f.u().como, 'ninguém aceitou'); for (const i of [0, 2, 4]) assert.equal(f.dono(i), A); for (const i of [1, 3, 5]) assert.equal(f.dono(i), B);
});
await t('um estranho não entra no lugar do rival', async () => { const m = await base(), M = await abre(m, 'carta', 0, SA, SB); await inclui(m, M, await manda(m, CAIO, aceita(num(M)))); assert.equal((await ler(m.c)).u().lados[1], null); });
await t('o número curto do duelo anterior não pode ser imitado por outro duelo', async () => {
  const d = { altura: 100, pecas: new Map([[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']].map(([h, x]) => [h, { h, dono: `3:${x.repeat(64)}`, venda: null, duelo: null }])), forca: () => 1, passa(p, q) { p.dono = q; } }, r = new Rodadas(d), id = 'ee'.repeat(5);
  r.duelos.set(id + '11', { id: id + '11', fim: 90, valeu: true, lados: [`3:${'b'.repeat(64)}`, `3:${'c'.repeat(64)}`] }); d.mao = (q) => [...d.pecas.values()].filter((p) => p.dono === q); await r.bloco([{ que: 'mesa', id: 'ff'.repeat(32), quem: `3:${'a'.repeat(64)}`, tipo: 'carta', cartas: 1, aposta: 0, antes: [id, '0'.repeat(10)], rival: 'b'.repeat(12), lacres: ['1', '2'] }]); assert.equal(r.duelos.size, 1, 'o anterior tem de ser um duelo dela');
});
await t('a prévia mostra o duelo inteiro ainda na fila, igual ao que o bloco vai confirmar, e não mexe na leitura', async () => {
  const m = await base(), M = await abre(m, 'carta', 0, SA, SB), l = [M, await manda(m, BIA, aceita(num(M))), await manda(m, ANA, mostra(SA)), await manda(m, BIA, mostra(SB))], antes = await ler(m.c), foto = JSON.stringify([...antes.d.pecas]);
  const passos = l.map((x) => lerPasso({ id: x.id, tx: x.tx, de: [{ type: 3, addr: (x === l[1] || x === l[3] ? BIA : ANA).endereco }] })), p = await antes.d.previa(passos); assert.equal(p.pecas.get(H(ib)).dono, A); assert.equal(p.mao(A).length, 4); assert.equal(JSON.stringify([...antes.d.pecas]), foto); assert.equal(antes.d.rodadas.duelos.size, 0);
  await inclui(m, ...l); const f = await ler(m.c); for (const i of [0, 1, 2, 3, 4, 5]) assert.equal(p.pecas.get(H(i)).dono, f.dono(i));
});
console.log(`\n${ok} testes do duelo na hora passaram`);
