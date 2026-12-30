// Posse, venda e duelo de Blokitas sobre a cadeia de verdade, sem mudar consenso.   node tests/blokita-donos.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { criarRaiz } from '../src/core/raiz.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { Donos, MARCA, ESPERA, CONFIRMA, pessoa, valorDa, combinado, fechar, abrir, lacre, saidasDaVenda, conferirVendedor, conferirComprador } from '../src/monolito/donos.js';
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
const venda = (c, d, h, de, para, preco, dinheiro = moeda(c, para, preco + 2 * COIN / 100), anc = ancoraDe(c, de, d, h)) => gastarRaiz([anc, dinheiro], saidasDaVenda({ h, comprador: end(para), vendedor: end(de), preco, troco: dinheiro.value - preco - valorDa(h) - 1000, trocoPara: LIVRE }));
const base = async () => { const c = await nova({ ...NET, coinbaseMaturity: 3 }); await vazios(c, ATIVA_EM - 1); for (const r of [ANA, BIA, CAIO, ANA, BIA, CAIO, ANA, BIA, CAIO, ANA, BIA, CAIO]) assert.equal((await minerar(c, { cb: [saidaRaiz(r, 50 * COIN)] })).status, 'aceito'); await vazios(c, 12); return c; };
const H = (i) => ATIVA_EM + i; // 0, 3, 6, 9: ana · 1, 4, 7, 10: bia · 2, 5, 8, 11: caio
const A = `3:${toHex(ANA.endereco)}`, B = `3:${toHex(BIA.endereco)}`, C = `3:${toHex(CAIO.endereco)}`;

await t('nasce com quem achou o bloco; bloco sem Endereço Raiz não gera peça', async () => { const d = await ler(await base()); assert.deepEqual([0, 1, 2].map((i) => d.pecas.get(H(i)).dono), [A, B, C]); assert.equal(d.pecas.size, 12); assert.equal(d.aVenda(H(0), A, () => 0), null, 'sem âncora não se vende'); });

await t('venda: peça e preço no mesmo pagamento, valores exatos, e a revenda funciona', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); let d = await ler(c); const alturaDa = (k) => c.utxo.get(k).height, anc = d.aVenda(H(0), A, alturaDa); assert.ok(anc);
  const dinheiro = moeda(c, BIA), preco = 18 * COIN, v = await venda(c, d, H(0), ANA, BIA, preco, dinheiro), eu = { h: H(0), ancora: anc, preco }, kd = `${dinheiro.txid}:${dinheiro.idx}`;
  const vend = { ...eu, vendedor: end(ANA), minhas: new Set([anc]) }, comp = { ...eu, comprador: end(BIA), trocoPara: LIVRE, minhas: new Set([kd]), valores: new Map([[kd, dinheiro.value]]), taxaMaxima: 5000 };
  assert.equal(conferirVendedor(v.tx, vend), ''); assert.equal(conferirComprador(v.tx, comp), '');
  // tudo o que um dos lados poderia trocar antes da assinatura é visto pelo outro
  const troca = (f) => { const x = structuredClone(v.tx); f(x); return x; };
  for (const [f, quem] of [[(x) => { x.outputs[1].value -= 1; x.outputs[2].value += 1; }, 'v'], [(x) => { x.outputs[1].addr = BIA.endereco; }, 'v'], [(x) => { x.outputs.at(-1).addr = BIA.endereco; }, 'v'], [(x) => { x.inputs.push({ ...x.inputs[0] }); }, 'v'], [(x) => { x.outputs[0].addr = ANA.endereco; }, 'c'], [(x) => { x.outputs[0].value++; x.outputs.at(-1).value++; }, 'c'], [(x) => { x.outputs[2].value -= COIN; }, 'c'], [(x) => { x.outputs[2].addr = ANA.endereco; }, 'c'], [(x) => { x.inputs.shift(); }, 'c'], [(x) => { x.devolucao = LIVRE; }, 'c'], [(x) => { x.devolucao = combinado({ tipo: 'carta', cartas: 1 }); }, 'vc']]) { const x = troca(f); if (quem.includes('v')) assert.notEqual(conferirVendedor(x, vend), ''); if (quem.includes('c')) assert.notEqual(conferirComprador(x, comp), ''); }
  const antes = soma(c); await inclui(c, v); d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, B); assert.equal(soma(c), antes + 50 * COIN - 1000 + (c.tip.txs[0].tx.outputs[0].value - 50 * COIN), 'nenhum kostab a mais ou a menos');
  assert.equal(moedasDaRaiz(c, ANA).filter((m) => m.value === preco).length, 1); await vazios(c, 12); await inclui(c, await venda(c, d, H(0), BIA, CAIO, 3 * COIN)); d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, C); assert.deepEqual(d.pecas.get(H(0)).passos.map((x) => x[2]), ['nasceu', 'venda', 'venda']);
});

await t('a mesma peça para dois compradores: a cadeia recusa o segundo, e o dinheiro dele não sai', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), v1 = await venda(c, d, H(0), ANA, BIA, 5 * COIN), v2 = await venda(c, d, H(0), ANA, CAIO, 9 * COIN);
  await inclui(c, v1); const r = await minerar(c, { txs: [v2.bytes] }); assert.equal(r.status, 'inválido'); assert.equal((await ler(c)).pecas.get(H(0)).dono, B);
});

await t('quem não é dono não passa a peça adiante, nem copiando a marca', async () => {
  const c = await base(); await inclui(c, await ancorar(c, CAIO, H(0))); await vazios(c, 12); const d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, A); assert.equal(d.pecas.get(H(0)).ancora, null);
  const m = moeda(c, CAIO); await inclui(c, await gastarRaiz([m], saidasDaVenda({ h: H(0), comprador: end(CAIO), vendedor: end(CAIO), preco: 1, troco: m.value - 1 - 2 * valorDa(H(0)), trocoPara: LIVRE }))); assert.equal((await ler(c)).pecas.get(H(0)).dono, A);
});

await t('ninguém ancora no lugar do dono, nem trava a venda dele com uma moeda de presente', async () => {
  const c = await base(), presente = async () => { const m = moeda(c, CAIO); return gastarRaiz([m], [saidaRaiz(ANA, valorDa(H(0))), saidaRaiz(CAIO, m.value - 2 * valorDa(H(0))), saidaRaiz(CAIO, valorDa(H(0)))]); };
  await inclui(c, await presente()); assert.equal((await ler(c)).pecas.get(H(0)).ancora, null); await inclui(c, await ancorar(c, ANA, H(0))); const antes = (await ler(c)).pecas.get(H(0)).ancora; await inclui(c, await presente()); const p = (await ler(c)).pecas.get(H(0)); assert.equal(p.ancora, antes); assert.equal(p.nova, null);
});
await t('pagamento comum de 0,0100xxxx BLUN não leva a peça: só a marca nas duas pontas', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), a = ancoraDe(c, ANA, d, H(0)), m = moeda(c, ANA); await inclui(c, await gastarRaiz([a, m], [saidaRaiz(BIA, valorDa(H(0))), saidaRaiz(ANA, m.value)])); assert.equal((await ler(c)).pecas.get(H(0)).dono, A);
});
await t('a âncora nova não vende antes da hora', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), p = d.pecas.get(H(0)), [id, i] = p.nova.moeda.split(':'), nv = moedasDaRaiz(c, ANA).find((m) => m.txid === id && m.idx === +i);
  await inclui(c, await venda(c, d, H(0), ANA, BIA, COIN, undefined, nv)); const f = (await ler(c)).pecas.get(H(0)); assert.equal(f.dono, A); assert.equal(f.ancora, p.ancora); assert.equal(f.nova, null);
});
await t('âncora gasta sem querer: a peça continua do dono, e ele ancora de novo', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); let d = await ler(c); const a = ancoraDe(c, ANA, d, H(0)); await inclui(c, await gastarRaiz([a], [saidaRaiz(BIA, a.value)])); d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, A); assert.equal(d.pecas.get(H(0)).ancora, null);
  await inclui(c, await ancorar(c, ANA, H(0))); assert.ok((await ler(c)).pecas.get(H(0)).ancora);
});

await t(`comprador some com a venda assinada: outra âncora passa a valer em ${ESPERA} blocos, e antes disso a venda antiga ainda vale`, async () => {
  for (const tarde of [false, true]) { const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); let d = await ler(c); const v = await venda(c, d, H(0), ANA, BIA, 5 * COIN); await inclui(c, await ancorar(c, ANA, H(0))); d = await ler(c); assert.equal(d.aVenda(H(0), A, () => 0), null, 'com troca pendente ninguém compra');
    await vazios(c, tarde ? ESPERA : ESPERA - 2); await inclui(c, v); d = await ler(c); assert.equal(d.pecas.get(H(0)).dono, tarde ? A : B); if (tarde) assert.ok(d.pecas.get(H(0)).ancora, 'a âncora nova está pronta para outra venda'); }
});

await t('reorganização: a leitura segue o ramo que ficou', async () => {
  const c = await base(); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), v = await venda(c, d, H(0), ANA, BIA, 5 * COIN), pai = c.tip; await inclui(c, v); assert.equal((await ler(c)).pecas.get(H(0)).dono, B);
  let p = pai; for (let i = 0; i < 2; i++) p = (await minerar(c, { pai: p })).entry; assert.equal((await ler(c)).pecas.get(H(0)).dono, A, 'o preço também voltou'); await inclui(c, v); assert.equal((await ler(c)).pecas.get(H(0)).dono, B);
});

// ---------- duelo
const sal = (s) => createHash('sha256').update(s).digest().subarray(0, 14);
async function duelo(tipo, ja, jb, aposta) {
  const c = await base(); for (const i of [0, 3]) await inclui(c, await ancorar(c, ANA, H(i)), await ancorar(c, BIA, H(i + 1))); await vazios(c, 12); const d = await ler(c), n = ja.length, sa = fechar(ja, sal('a')), sb = fechar(jb, sal('b'));
  const cartas = [[ANA, 0], [BIA, 1], [ANA, 3], [BIA, 4]].map(([r, i]) => ancoraDe(c, r, d, H(i))), ma = moeda(c, ANA), mb = moeda(c, BIA), total = [...cartas, ma, mb].reduce((s, m) => s + m.value, 0);
  const abre = await gastarRaiz([...cartas, ma, mb], [{ value: 1, addr: await lacre(sa) }, { value: 1, addr: await lacre(sb) }, saidaRaiz(ANA, ma.value), saidaRaiz(BIA, total - ma.value - 1002)], { devolucao: combinado({ tipo, cartas: n, aposta }), multi: true });
  await inclui(c, abre); const mostra = async (r, s) => { const m = moeda(c, r); return gastarRaiz([m], [saidaRaiz(r, m.value - 1000)], { devolucao: { type: 1, addr: s } }); };
  return { c, a: () => mostra(ANA, sa), b: () => mostra(BIA, sb), paga: async (de, para, v) => { const m = moeda(c, de); return gastarRaiz([m], [saidaRaiz(para, v), saidaRaiz(de, m.value - v - 1000)]); }, dono: async (i) => (await ler(c)).pecas.get(H(i)).dono, d: async () => (await ler(c)).duelos.at(-1) };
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
await t('âncora ainda em espera não entra no duelo: seria um jeito de escapar de uma venda já assinada', async () => {
  const c = await base(); for (const [r, i] of [[ANA, 0], [BIA, 1]]) await inclui(c, await ancorar(c, r, H(i))); await vazios(c, 12); await inclui(c, await ancorar(c, ANA, H(0))); await vazios(c, 12); const d = await ler(c), [id, i] = d.pecas.get(H(0)).nova.moeda.split(':');
  const cartas = [moedasDaRaiz(c, ANA).find((m) => m.txid === id && m.idx === +i), ancoraDe(c, BIA, d, H(1))], total = cartas.reduce((x, m) => x + m.value, 0);
  await inclui(c, await gastarRaiz(cartas, [{ value: 1, addr: await lacre(sal('x')) }, { value: 1, addr: await lacre(sal('y')) }, saidaRaiz(ANA, total - 2)], { devolucao: combinado({ tipo: 'carta', cartas: 1 }) })); const f = await ler(c); assert.equal(f.duelos.length, 0); assert.ok(f.pecas.get(H(0)).ancora);
});
await t('vender no meio do duelo não livra a carta nem engana comprador', async () => { const x = await duelo('carta', jA, jB); await inclui(x.c, await ancorar(x.c, ANA, H(0))); const d = await ler(x.c); assert.equal(d.pecas.get(H(0)).ancora, null); assert.equal(d.aVenda(H(0), A, () => 0), null); });
console.log(`\n${ok} testes de posse, venda e duelo passaram`); void [MARCA, CONFIRMA, pessoa, fromHex];
