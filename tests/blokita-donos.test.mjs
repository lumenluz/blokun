// Posse e duelo de Blokitas sobre a cadeia de verdade, sem mudar consenso.   node tests/blokita-donos.test.mjs
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { toHex } from '../src/core/bytes.js';
import { Donos, valorDa } from '../src/monolito/donos.js';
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

console.log(`\n${ok} testes de posse passaram`);
