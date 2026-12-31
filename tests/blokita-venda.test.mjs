// Venda com sinal: anúncio, reserva, resto, desistência e corrida, só pela ordem dos blocos.   node tests/blokita-venda.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Donos, CONFIRMA, MIN_PRECO, anuncio, precoValido, sinalDe, valorDa } from '../src/monolito/donos.js';
import { ESPERA, MARCA, mesa, pessoa } from '../src/monolito/rodada.js';
import { fromHex, toHex } from '../src/core/bytes.js';
let ok = 0; const t = async (n, f) => { await f(); ok++; console.log('  ✓ ' + n); }, sha = (x) => new Uint8Array(createHash('sha256').update(x).digest()), COIN = 1e8;
const [ANA, BIA, CAIO] = ['a', 'b', 'c'].map((x) => ({ type: 3, addr: sha(x) })), [A, B, C] = [ANA, BIA, CAIO].map(pessoa); let serie = 0;
const tx = (de, outputs, devolucao = null) => ({ id: toHex(sha('t' + serie++)), tx: { version: 2, inputs: de.map(() => ({ prevTxid: sha('m' + serie++), prevIndex: 0 })), outputs, devolucao }, de });
const poe = (quem, h, preco) => tx([quem], [{ value: 5 * COIN, ...quem }], anuncio(h, preco)), paga = (quem, dono, h, valor, de = quem) => tx([{ type: 1, addr: sha('troco' + serie++) }], [{ value: valor, ...dono }, { value: 77, type: 1, addr: sha('z') }, { value: valorDa(h), ...de }]);
/** Rede com uma peça da Ana no bloco 1. */
const rede = async () => { const d = new Donos({ inicio: 1, nasce: (h) => (h === 1 ? ANA : null) }), r = { d, p: () => d.pecas.get(1), bloco: (...txs) => d.bloco(d.altura + 1, txs), async vazios(n) { while (n--) await r.bloco(); } }; await r.bloco(); return r; };
const P = 18 * COIN;

await t('sinal: 5% arredondado para cima, mínimo de 0,01, e o resto nunca fica pequeno demais para a rede', () => {
  assert.equal(sinalDe(P), 90_000_000); assert.equal(sinalDe(MIN_PRECO), MARCA); assert.equal(sinalDe(100_000_001), 5_000_001); assert.equal(precoValido(MIN_PRECO - 1), false); assert.equal(precoValido(1.5 * COIN + .5), false);
  for (let i = 0; i < 20000; i++) { const p = i < 9000 ? MIN_PRECO + i * 311 : MIN_PRECO + Math.floor(Math.random() * 21e14), s = sinalDe(p); assert.ok(Number.isSafeInteger(s) && s >= MARCA && p - s >= MARCA && s * 20 >= p, String(p)); }
});
await t('anúncio, sinal e resto: a peça passa com o preço exato, e a moeda pequena já a carrega', async () => {
  const r = await rede(); await r.bloco(poe(ANA, 1, P)); assert.equal(r.p().venda.preco, P); await r.bloco(paga(BIA, ANA, 1, 9e7)); assert.equal(r.p().dono, A); assert.equal(r.p().venda.reserva.quem, B); assert.ok(r.d.reservada(r.p()));
  await r.vazios(5); await r.bloco(paga(BIA, ANA, 1, P - 9e7 - 1)); assert.equal(r.p().dono, A, 'falta 1 kostab'); const u = paga(BIA, ANA, 1, 1); await r.bloco(u); assert.equal(r.p().dono, B); assert.equal(r.p().ancora, `${u.id}:2`); assert.equal(r.p().venda, null); assert.deepEqual(r.p().passos.at(-1).slice(1), [B, 'venda']);
});
await t('só o dono anuncia; sinal menor, peça sem anúncio ou pagamento para outra pessoa não reservam', async () => {
  const r = await rede(); await r.bloco(poe(BIA, 1, P)); assert.equal(r.p().venda, null); await r.bloco(tx([ANA, BIA], [{ value: COIN, ...ANA }], anuncio(1, P))); assert.equal(r.p().venda, null); await r.bloco(paga(BIA, ANA, 1, P)); assert.equal(r.p().dono, A);
  await r.bloco(poe(ANA, 1, P)); await r.bloco(paga(BIA, ANA, 1, 9e7 - 1)); await r.bloco(paga(BIA, CAIO, 1, 9e7)); await r.bloco(paga(BIA, ANA, 2, 9e7)); await r.bloco(paga(ANA, ANA, 1, 9e7)); assert.equal(r.p().venda.reserva, null);
});
await t('dois sinais: vale o primeiro na cadeia, inclusive no mesmo bloco, e o segundo não leva nem com o preço inteiro', async () => {
  const r = await rede(); await r.bloco(poe(ANA, 1, P)); await r.bloco(paga(CAIO, ANA, 1, 9e7), paga(BIA, ANA, 1, 9e7)); assert.equal(r.p().venda.reserva.quem, C); await r.bloco(paga(BIA, ANA, 1, P)); assert.equal(r.p().dono, A); await r.bloco(paga(CAIO, ANA, 1, P - 9e7)); assert.equal(r.p().dono, C);
});
await t('desistiu: o sinal fica com o dono, a peça volta a ser vendável, e quem chega depois não perde a vez para o atrasado', async () => {
  const r = await rede(); await r.bloco(poe(ANA, 1, P)); await r.bloco(paga(BIA, ANA, 1, 9e7)); await r.vazios(ESPERA - 1); assert.ok(r.d.reservada(r.p())); await r.vazios(1); assert.equal(r.d.reservada(r.p()), false);
  await r.bloco(paga(CAIO, ANA, 1, 9e7)); assert.equal(r.p().venda.reserva.quem, C); assert.equal(r.p().venda.reserva.pago, 9e7, 'o sinal do outro não conta'); await r.bloco(paga(BIA, ANA, 1, P - 9e7)); assert.equal(r.p().dono, A);
  // atrasado sem ninguém no lugar: ainda vale, para o dinheiro não ir por nada
  const q = await rede(); await q.bloco(poe(ANA, 1, P)); await q.bloco(paga(BIA, ANA, 1, 9e7)); await q.vazios(200); await q.bloco(paga(BIA, ANA, 1, P - 9e7)); assert.equal(q.p().dono, B);
});
await t('mudar o preço ou retirar espera: quem pagou o sinal pelo preço antigo não é enganado', async () => {
  for (const novo of [0, 50 * COIN]) { const r = await rede(); await r.bloco(poe(ANA, 1, P)); await r.bloco(poe(ANA, 1, novo)); await r.vazios(CONFIRMA - 1); assert.equal(r.p().venda.preco, P); await r.bloco(); assert.equal(r.p().venda?.preco ?? 0, novo);
    const q = await rede(); await q.bloco(poe(ANA, 1, P)); await q.bloco(poe(ANA, 1, novo)); await q.bloco(paga(BIA, ANA, 1, 9e7)); await q.vazios(CONFIRMA + 5); assert.equal(q.p().venda.preco, P, 'a reserva segura o preço'); await q.bloco(paga(BIA, ANA, 1, P - 9e7)); assert.equal(q.p().dono, B); }
});
await t('peça anunciada não escapa: nem de presente, nem para outro endereço do dono, nem num duelo', async () => {
  const r = await rede(), v = valorDa(1), anc = tx([ANA], [{ value: v, ...ANA }, { value: v, ...ANA }]); await r.bloco(anc); assert.ok(r.p().ancora); await r.bloco(poe(ANA, 1, P)); assert.equal(r.d.pronta(1, A, () => 0), null);
  const gasta = (outs, dev) => { const x = tx([ANA], outs, dev); x.tx.inputs = [{ prevTxid: fromHex(anc.id), prevIndex: 0 }]; return x; }; await r.bloco(gasta([{ value: v, ...CAIO }, { value: v, ...ANA }])); assert.equal(r.p().dono, A); assert.ok(r.p().venda);
  const m = mesa({ tipo: 'carta', cartas: 1, rival: pessoa(BIA) }); await r.bloco(tx([ANA], [{ value: 1, addr: sha('x') }, { value: 1, addr: sha('y') }, { value: 9, ...ANA }], m)); assert.equal(r.p().duelo, null); await r.bloco(tx([ANA], [{ value: v, ...CAIO }, { value: v, ...ANA }])); assert.equal(r.p().dono, A); assert.deepEqual([...r.d.anunciadas], [r.p()]);
});
await t('carta anunciada não vai para a mesa do duelo; sem o anúncio, a mesma mesa vale', async () => {
  for (const anunciada of [true, false]) { const d = new Donos({ inicio: 1, nasce: (h) => [null, ANA, BIA][h] ?? null }), bloco = (...x) => d.bloco(d.altura + 1, x); await bloco(); await bloco(); const anc = [[ANA, 1], [BIA, 2]].map(([q, h]) => tx([q], [{ value: valorDa(h), ...q }, { value: valorDa(h), ...q }])); await bloco(...anc); if (anunciada) await bloco(poe(ANA, 1, P));
    await bloco(tx([ANA], [{ value: 1, addr: sha('x') }, { value: 1, addr: sha('y') }, { value: 9, ...ANA }], mesa({ tipo: 'carta', cartas: 1, rival: pessoa(BIA) }))); assert.equal(d.rodadas.duelos.size, anunciada ? 0 : 1); assert.equal(!!d.pecas.get(1).venda, anunciada); }
});
await t('em escala: 60 mil pagamentos sorteados, e todo kostab pago por quem seguiu a regra leva a peça', async () => {
  let s = 11; const n = (k) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 2 ** 32 * k); }, G = Array.from({ length: 9 }, (_, i) => ({ type: 3, addr: sha('g' + i) })), N = G.map(pessoa); let vendas = 0, sinais = 0, desist = 0, total = 0;
  for (let m = 0; m < 10; m++) { const d = new Donos({ inicio: 1, nasce: () => G[n(9)] }), pagos = new Map();
    for (let h = 1; h <= 600; h++) { const txs = [], antes = new Map(), prev = [...d.pecas.values()];
      for (let k = 0; k < 10 && prev.length; k++) { const p = prev[n(Math.min(prev.length, 40))], i = N.indexOf(p.dono), v = p.venda, a = n(10); total++;
        if (a < 3) txs.push(poe(G[n(5) ? i : n(9)], p.h, n(4) ? MIN_PRECO + n(1e9) : 0)); else if (v && !d.reservada(p)) { const j = n(9); txs.push(paga(G[j], G[i], p.h, n(6) ? sinalDe(v.preco) : 5)); }
        else if (v?.reserva && d.reservada(p) && d.altura - v.reserva.altura < ESPERA - 1 && p.h % 4 && n(3) === 0 && !antes.has(p.h)) { antes.set(p.h, v.reserva.quem); txs.push(paga(G[N.indexOf(v.reserva.quem)], G[i], p.h, v.preco - v.reserva.pago)); } }
      const res = new Map(prev.map((p) => [p.h, p.venda?.reserva])); await d.bloco(h, txs);
      for (const [x, quem] of antes) { assert.equal(d.pecas.get(x).passos.find((q) => q[0] === h)?.[1], quem); vendas++; }
      for (const p of prev) { const r = p.venda?.reserva; if (r && r !== res.get(p.h)) { sinais++; if (res.get(p.h)) desist++; } if (r) assert.ok(r.quem !== p.dono && r.pago < p.venda.preco); assert.equal(d.anunciadas.has(p), !!p.venda); } } void pagos; }
  console.log(`    ${total} ações, ${sinais} sinais, ${vendas} vendas entregues, ${desist} desistências`); assert.ok(vendas > 300 && desist > 20);
});
console.log(`\n${ok} testes da venda com sinal passaram`);
