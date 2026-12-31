// Posse e duelo de Blokitas sobre a cadeia de verdade, sem mudar consenso.   node tests/blokita-donos.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { criarRaiz } from '../src/core/raiz.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { Donos, MARCA, ESPERA, CONFIRMA, pessoa, valorDa, desafio, aceite, fechar, abrir, lacre } from '../src/monolito/donos.js';
import { ATAQUE, DEFESA, REVERTE, julga, grau } from '../src/bluncard/regras.js';
import { COIN, NET, ATIVA_EM, nova, minerar, vazios, gastarRaiz, saidaRaiz, moedasDaRaiz, soma } from './raiz-util.mjs';

let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); };
const sem = (s) => new TextEncoder().encode(s.padEnd(32, '.')), [ANA, BIA, CAIO] = await Promise.all(['ana', 'bia', 'caio'].map((s) => criarRaiz(sem(s), 3)));
const end = (r) => ({ type: r.tipo, addr: r.endereco }), FORCA = (h) => 1 + (h * 7919 % 97), LIVRE = { type: 1, addr: new Uint8Array(32).fill(9) };

/** Lê a cadeia inteira do zero, como um aparelho que acabou de abrir. */
async function ler(c, inicio = ATIVA_EM) {
  const d = new Donos({ inicio, forca: FORCA, nasce: (h) => { const o = c.entryAt(h).txs[0].tx.outputs[0]; return { type: o.type ?? 1, addr: o.addr }; } });
  for (let h = 1; h <= c.height; h++) await d.bloco(h, c.entryAt(h).txs.slice(1).map((x) => ({ id: x.txidHex, tx: x.tx, de: x.tx.inputs.map((i) => ({ type: 1, ...c.allOutputs.get(toHex(i.prevTxid))[i.prevIndex] })) })));
  return d;
}
/** Uma moeda madura da raiz. As pequenas são âncoras: só saem quando pedidas pelo nome. */
const moeda = (c, r, min = COIN) => { const m = moedasDaRaiz(c, r).find((x) => x.value >= min && c.height + 1 - x.height >= 12 && !usadas.has(x.txid + x.idx)); assert.ok(m, 'falta moeda madura'); usadas.add(m.txid + m.idx); return m; };
const usadas = new Set(), ancoraDe = (c, r, d, h) => { const a = d.pecas.get(h).ancora.split(':'); return moedasDaRaiz(c, r).find((m) => m.txid === a[0] && m.idx === +a[1]); };
const inclui = async (c, ...txs) => { const r = await minerar(c, { txs: txs.map((x) => x.bytes) }); assert.equal(r.status, 'aceito', r.reason); };
const ancorar = (c, r, h, de = moeda(c, r)) => gastarRaiz([de], [saidaRaiz(r, valorDa(h)), saidaRaiz(r, de.value - 2 * valorDa(h)), saidaRaiz(r, valorDa(h))]);
/** Passa a peça adiante gastando a âncora: um presente, ou a mudança para outro endereço do dono. */
const passar = (c, d, h, de, para) => { const a = ancoraDe(c, de, d, h), m = moeda(c, de); return gastarRaiz([a, m], [saidaRaiz(para, valorDa(h)), saidaRaiz(de, m.value - valorDa(h) - 1000), saidaRaiz(de, valorDa(h))]); };
const base = async () => { const c = await nova({ ...NET, coinbaseMaturity: 3 }); await vazios(c, ATIVA_EM - 1); for (const r of [ANA, BIA, CAIO, ANA, BIA, CAIO, ANA, BIA, CAIO, ANA, BIA, CAIO]) assert.equal((await minerar(c, { cb: [saidaRaiz(r, 50 * COIN)] })).status, 'aceito'); await vazios(c, 12); return c; };
const H = (i) => ATIVA_EM + i; // 0, 3, 6, 9: ana · 1, 4, 7, 10: bia · 2, 5, 8, 11: caio
const A = `3:${toHex(ANA.endereco)}`, B = `3:${toHex(BIA.endereco)}`, C = `3:${toHex(CAIO.endereco)}`;

await t('nasce com quem achou o bloco; bloco sem Endereço Raiz não gera peça', async () => { const d = await ler(await base()); assert.deepEqual([0, 1, 2].map((i) => d.pecas.get(H(i)).dono), [A, B, C]); assert.equal(d.pecas.size, 12); assert.equal(d.pronta(H(0), A, () => 0), null, 'sem âncora não se vende'); });

await t('quem não é dono não passa a peça adiante, nem copiando a marca', async () => {
  const c = await base(); await inclui(c, await ancorar(c, CAIO, H(0))); await vazios(c, 12); const d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, A); assert.equal(d.pecas.get(H(0)).ancora, null);
  const m = moeda(c, CAIO); await inclui(c, await gastarRaiz([m], [saidaRaiz(CAIO, valorDa(H(0))), saidaRaiz(CAIO, m.value - 2 * valorDa(H(0))), saidaRaiz(CAIO, valorDa(H(0)))])); assert.equal((await ler(c)).pecas.get(H(0)).dono, A);
});

await t('ninguém ancora no lugar do dono, nem trava a venda dele com uma moeda de presente', async () => {
  const c = await base(), presente = async () => { const m = moeda(c, CAIO); return gastarRaiz([m], [saidaRaiz(ANA, valorDa(H(0))), saidaRaiz(CAIO, m.value - 2 * valorDa(H(0))), saidaRaiz(CAIO, valorDa(H(0)))]); };
  await inclui(c, await presente()); assert.equal((await ler(c)).pecas.get(H(0)).ancora, null); await inclui(c, await ancorar(c, ANA, H(0))); const antes = (await ler(c)).pecas.get(H(0)).ancora; await inclui(c, await presente()); const p = (await ler(c)).pecas.get(H(0)); assert.equal(p.ancora, antes); assert.equal(p.nova, null);
});
await t('pagamento comum de 0,0100xxxx BLUN não leva a peça: só a marca nas duas pontas', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), a = ancoraDe(c, ANA, d, H(0)), m = moeda(c, ANA); await inclui(c, await gastarRaiz([a, m], [saidaRaiz(BIA, valorDa(H(0))), saidaRaiz(ANA, m.value)])); assert.equal((await ler(c)).pecas.get(H(0)).dono, A);
});
await t('âncora gasta sem querer: a peça continua do dono, e ele ancora de novo', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); let d = await ler(c); const a = ancoraDe(c, ANA, d, H(0)); await inclui(c, await gastarRaiz([a], [saidaRaiz(BIA, a.value)])); d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, A); assert.equal(d.pecas.get(H(0)).ancora, null);
  await inclui(c, await ancorar(c, ANA, H(0))); assert.ok((await ler(c)).pecas.get(H(0)).ancora);
});

await t('reorganização: a leitura segue o ramo que ficou', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), v = await passar(c, d, H(0), ANA, BIA), pai = c.tip; await inclui(c, v); assert.equal((await ler(c)).pecas.get(H(0)).dono, B);
  let p = pai; for (let i = 0; i < 2; i++) p = (await minerar(c, { pai: p })).entry; assert.equal((await ler(c)).pecas.get(H(0)).dono, A, 'o preço também voltou'); await inclui(c, v); assert.equal((await ler(c)).pecas.get(H(0)).dono, B);
});

// ---------- duelo
const sal = (s) => createHash('sha256').update(s).digest().subarray(0, 14);
/** Desafio (de) ou aceite de um jogador só: gasta as âncoras das cartas e devolve cada uma a ele. */
async function mesa(c, d, r, alturas, s, campo, { min = COIN, devolve = true, extra = [] } = {}) {
  const cartas = alturas.map((h) => ancoraDe(c, r, d, h)), m = moeda(c, r, min), total = [...cartas, m].reduce((x, y) => x + y.value, 0), volta = devolve ? alturas.map((h) => saidaRaiz(r, valorDa(h))) : [];
  return gastarRaiz([...cartas, m], [{ value: 1, addr: await lacre(s) }, ...volta, ...extra, saidaRaiz(r, total - 1001 - [...volta, ...extra].reduce((x, o) => x + o.value, 0))], { devolucao: campo });
}
const mesaPronta = async () => { const c = await base(); for (const i of [0, 3]) await inclui(c, await ancorar(c, ANA, H(i)), await ancorar(c, BIA, H(i + 1)), await ancorar(c, CAIO, H(i + 2))); await vazios(c, 12); return c; };
const mostrar = async (c, r, s) => { const m = moeda(c, r); return gastarRaiz([m], [saidaRaiz(r, m.value - 1000)], { devolucao: { type: 1, addr: s } }); };
async function duelo(tipo, ja, jb, aposta) {
  const c = await mesaPronta(), n = ja.length, sa = fechar(ja, sal('a')), sb = fechar(jb, sal('b')); await inclui(c, await mesa(c, await ler(c), ANA, [H(0), H(3)], sa, desafio({ tipo, cartas: n, aposta })));
  const d = await ler(c); assert.equal(d.duelos.length, 1); await inclui(c, await mesa(c, d, BIA, [H(1), H(4)], sb, aceite(d.duelos[0].id)));
  return { c, a: () => mostrar(c, ANA, sa), b: () => mostrar(c, BIA, sb), paga: async (de, para, v) => { const m = moeda(c, de); return gastarRaiz([m], [saidaRaiz(para, v), saidaRaiz(de, m.value - v - 1000)]); }, dono: async (i) => (await ler(c)).pecas.get(H(i)).dono, d: async () => (await ler(c)).duelos.at(-1) };
}
const jA = [[H(0), ATAQUE], [H(3), ATAQUE]], jB = [[H(1), ATAQUE], [H(4), ATAQUE]], r2 = julga([jA, jB].map((j) => j.map(([h, p]) => ({ h, p, g: grau(FORCA(h)) }))));
await t('jogada fechada: 32 bytes vão e voltam, e o que sobra é recusado', () => { for (let i = 0; i < 3000; i++) { const n = 1 + i % 5, j = Array.from({ length: n }, (_, k) => [3488 + i * 31 + k, (i + k) % 3]), s = fechar(j, sal(String(i))); assert.deepEqual(abrir(s, n), j); if (n > 1) assert.equal(abrir(s, n - 1), null); } });
await t('duelo por cartas: as duas jogadas abertas decidem, sem assinatura de quem perdeu', async () => {
  const x = await duelo('carta', jA, jB); await inclui(x.c, await x.a()); assert.equal((await x.d()).fim, 0); await inclui(x.c, await x.b()); const f = await x.d(); assert.equal(f.como, 'jogado'); assert.deepEqual(f.placar, r2.placar);
  for (const [i, c] of r2.colunas.entries()) for (const [k, j] of [jA, jB].entries()) assert.equal(await x.dono(j[i][0] - H(0)), [A, B][c.perde === k ? 1 - k : k]);
});
await t('quem perde e some: passado o prazo, as cartas mudam de dono do mesmo jeito', async () => { const x = await duelo('carta', jA, jB); await inclui(x.c, await x.a()); await vazios(x.c, ESPERA - 2); assert.equal((await x.d()).fim, 0); await vazios(x.c, 1); assert.equal((await x.d()).como, 'não abriu'); assert.equal(await x.dono(1), A); assert.equal(await x.dono(4), A); });
await t('os dois somem: ninguém perde nada', async () => { const x = await duelo('blun', jA, jB, 10 * COIN); await vazios(x.c, ESPERA); assert.equal((await x.d()).como, 'ninguém abriu'); assert.equal(await x.dono(0), A); assert.equal(await x.dono(1), B); });
await t('duelo por BLUN: pagou, fica com as cartas; não pagou, a garantia passa para quem ganhou', async () => {
  // a aposta usa cartas em que um lado vence as duas, para haver saldo
  const jb = [[H(1), DEFESA], [H(4), REVERTE]], lados = [jA, jb].map((j) => j.map(([h, p]) => ({ h, p, g: grau(FORCA(h)) }))), r = julga(lados), s = r.colunas.reduce((n, c) => n + (c.perde === 1 ? 1 : c.perde === 0 ? -1 : 0), 0); assert.notEqual(s, 0, 'cenário precisa de vencedor');
  const perde = s > 0 ? 1 : 0, raizes = [ANA, BIA], valor = Math.abs(s) * 5 * COIN;
  for (const paga of [true, false, 'menos']) { const x = await duelo('blun', jA, jb, 10 * COIN); await inclui(x.c, await x.a(), await x.b()); assert.deepEqual([(await x.d()).deve.quem, (await x.d()).deve.valor], [perde, valor]);
    if (paga) await inclui(x.c, await x.paga(raizes[perde], raizes[1 - perde], valor - (paga === 'menos' ? 1 : 0))); await vazios(x.c, ESPERA); const f = await x.d(); assert.equal(f.como, paga === true ? 'pago' : 'não pagou'); for (const i of perde ? [1, 4] : [0, 3]) assert.equal(await x.dono(i), paga === true ? [A, B][perde] : [A, B][1 - perde]); }
});
await t('jogada falsa, carta que não está na mesa e dois Revertes contam como não abrir', async () => { for (const j of [[[H(6), ATAQUE], [H(3), ATAQUE]], [[H(0), REVERTE], [H(3), REVERTE]], [[H(0), ATAQUE], [H(0), ATAQUE]]]) { const x = await duelo('carta', j, jB); await inclui(x.c, await x.a(), await x.b()); await vazios(x.c, ESPERA); assert.equal((await x.d()).como, 'não abriu'); assert.equal(await x.dono(0), B); } });
await t('âncora ainda em espera não entra na mesa', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), [id, i] = d.pecas.get(H(0)).nova.moeda.split(':'), a = moedasDaRaiz(c, ANA).find((m) => m.txid === id && m.idx === +i), m = moeda(c, ANA);
  await inclui(c, await gastarRaiz([a, m], [{ value: 1, addr: await lacre(sal('x')) }, saidaRaiz(ANA, a.value + m.value - 2)], { devolucao: desafio({ tipo: 'carta', cartas: 1 }) })); const f = await ler(c); assert.equal(f.duelos.length, 0); assert.ok(f.pecas.get(H(0)).ancora);
});
await t('desafio que ninguém aceita: vence no prazo, as cartas ficam livres e prontas, e aceite atrasado não vale', async () => {
  const c = await mesaPronta(); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], fechar([[H(0), ATAQUE]], sal('a')), desafio({ tipo: 'carta', cartas: 1 }))); let d = await ler(c); const q = d.duelos[0]; assert.equal(d.pecas.get(H(0)).duelo, q.id);
  await vazios(c, ESPERA - 1); assert.equal((await ler(c)).duelos[0].fim, 0); await vazios(c, 1); d = await ler(c); assert.equal(d.duelos[0].como, 'ninguém aceitou'); assert.equal(d.pecas.get(H(0)).duelo, null); assert.ok(d.pronta(H(0), A, () => 0));
  await inclui(c, await mesa(c, d, BIA, [H(1)], fechar([[H(1), ATAQUE]], sal('b')), aceite(q.id))); d = await ler(c); assert.equal(d.duelos[0].lados[1], null); assert.ok(d.pronta(H(1), B, () => 0), 'a carta de quem chegou tarde continua pronta');
});
await t('dois aceitam no mesmo bloco: vale o primeiro, e o outro só gastou a taxa', async () => {
  const c = await mesaPronta(); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], fechar([[H(0), ATAQUE]], sal('a')), desafio({ tipo: 'blun', cartas: 1, aposta: COIN }))); let d = await ler(c); const id = d.duelos[0].id, antes = moedasDaRaiz(c, CAIO).reduce((s, m) => s + m.value, 0);
  await inclui(c, await mesa(c, d, BIA, [H(1)], fechar([[H(1), ATAQUE]], sal('b')), aceite(id)), await mesa(c, d, CAIO, [H(2)], fechar([[H(2), ATAQUE]], sal('c')), aceite(id))); d = await ler(c);
  assert.deepEqual(d.duelos[0].lados, [A, B]); const p = d.pecas.get(H(2)); assert.equal(p.duelo, null); assert.equal(p.dono, C); assert.ok(d.pronta(H(2), C, () => 0)); assert.equal(antes - moedasDaRaiz(c, CAIO).reduce((s, m) => s + m.value, 0), 1001, 'só a taxa e o kostab do lacre, que é dele');
});
await t('o que não vale como desafio ou aceite: sem saldo da aposta, aposta miúda, lacre copiado, desafio próprio e carta de outro', async () => {
  const s = (x, h) => fechar([[h, ATAQUE]], sal(x)); let c = await mesaPronta(); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], s('a', H(0)), desafio({ tipo: 'blun', cartas: 1, aposta: 60 * COIN }))); assert.equal((await ler(c)).duelos.length, 0, 'sem saldo'); await vazios(c, 12);
  await inclui(c, await mesa(c, await ler(c), ANA, [H(3)], s('a', H(3)), desafio({ tipo: 'blun', cartas: 1, aposta: MARCA - 1 }))); assert.equal((await ler(c)).duelos.length, 0, 'aposta miúda');
  c = await mesaPronta(); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], s('a', H(0)), desafio({ tipo: 'carta', cartas: 1 }))); let d = await ler(c); const id = d.duelos[0].id;
  await inclui(c, await mesa(c, d, ANA, [H(3)], s('z', H(3)), aceite(id)), await mesa(c, d, BIA, [H(1)], s('a', H(0)), aceite(id))); d = await ler(c); assert.equal(d.duelos[0].lados[1], null, 'nem o próprio, nem o lacre copiado'); assert.equal(d.pecas.get(H(1)).duelo, null);
  await inclui(c, await mesa(c, d, CAIO, [H(2)], s('c', H(2)), aceite('f'.repeat(64)))); d = await ler(c); assert.equal(d.duelos.length, 1); assert.ok(d.pronta(H(2), C, () => 0));
});
await t('cartas a mais na mesa escondem a escolha; quem some perde as mais fortes da mesa', async () => {
  const c = await mesaPronta(), sa = fechar([[H(3), ATAQUE]], sal('a')), sb = fechar([[H(1), ATAQUE]], sal('b')); await inclui(c, await mesa(c, await ler(c), ANA, [H(0), H(3)], sa, desafio({ tipo: 'carta', cartas: 1 }))); let d = await ler(c); assert.deepEqual(d.duelos[0].mesa[0], [H(0), H(3)]);
  await inclui(c, await mesa(c, d, BIA, [H(1)], sb, aceite(d.duelos[0].id))); await inclui(c, await mostrar(c, BIA, sb)); await vazios(c, ESPERA); d = await ler(c); assert.equal(d.duelos[0].como, 'não abriu'); const forte = FORCA(H(0)) > FORCA(H(3)) ? 0 : 3; assert.equal(d.pecas.get(H(forte)).dono, B); assert.equal(d.pecas.get(H(3 - forte)).dono, A);
});
await t('jogada aberta antes de alguém aceitar não conta', async () => {
  const c = await mesaPronta(), sa = fechar([[H(0), ATAQUE]], sal('a')); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], sa, desafio({ tipo: 'carta', cartas: 1 }))); await inclui(c, await mostrar(c, ANA, sa)); let d = await ler(c); assert.deepEqual(d.duelos[0].jogadas, [null, null]);
  await inclui(c, await mesa(c, d, BIA, [H(1)], fechar([[H(1), ATAQUE]], sal('b')), aceite(d.duelos[0].id))); d = await ler(c); assert.deepEqual(d.duelos[0].jogadas, [null, null]);
});
await t('mexer na carta no meio do duelo não a tira da mesa', async () => { const x = await duelo('carta', jA, jB), d0 = await ler(x.c); await vazios(x.c, 12); await inclui(x.c, await passar(x.c, d0, H(0), ANA, CAIO)); const d = await ler(x.c); assert.equal(d.pecas.get(H(0)).dono, A); assert.ok(d.pecas.get(H(0)).duelo); assert.equal(d.pronta(H(0), A, () => 0), null); });
await t('desfeito por troca de ramo: o aceite some, o desafio continua', async () => {
  const c = await mesaPronta(); await inclui(c, await mesa(c, await ler(c), ANA, [H(0)], fechar([[H(0), ATAQUE]], sal('a')), desafio({ tipo: 'carta', cartas: 1 }))); const d = await ler(c), pai = c.tip; await inclui(c, await mesa(c, d, BIA, [H(1)], fechar([[H(1), ATAQUE]], sal('b')), aceite(d.duelos[0].id))); assert.ok((await ler(c)).duelos[0].lados[1]);
  let p = pai; for (let i = 0; i < 2; i++) p = (await minerar(c, { pai: p })).entry; const f = await ler(c); assert.equal(f.duelos[0].lados[1], null); assert.equal(f.pecas.get(H(1)).duelo, null);
});
console.log(`\n${ok} testes de posse e duelo passaram`); void [MARCA, CONFIRMA, pessoa, fromHex];
