// A carteira de verdade ancora, vende e compra Blokita: chaves marcadas antes de assinar, contas exatas e nada preso.
// node tests/blokita-carteira.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { decodeTx } from '../src/core/tx.js';
import { ESPERA, valorDa } from '../src/monolito/donos.js';
import { Posse, lerDonos, ancorar, pedirCompra, venderPara, fecharCompra } from '../src/monolito/negocio.js';
import { meuLado, assinarDuelo, fecharDuelo, abrirJogada, pagarAposta, FOLGA } from '../src/monolito/duelo.js';
import { ATAQUE, DEFESA, REVERTE } from '../src/bluncard/regras.js';
import { COIN, NET, ATIVA_EM, nova, chave, minerar, vazios, soma } from './raiz-util.mjs';

globalThis.nobleSchnorr ??= new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); };
const TAXA = 5000, guardadas = [];
const alvo = (r, value = 50 * COIN) => ({ value, type: r.tipo, addr: fromHex(r.addr) });
/** Criar a raiz demora: cada teste começa de uma cópia da carteira recém-criada. */
const abrir = async (c, i) => { const l = memoryKeyStore(); if (guardadas[i]) l.save(guardadas[i]); const w = new KeyWallet(l); if (!guardadas[i]) { await w.createNew(); await w.garantirRaiz(c); guardadas[i] = l.load(); } return w; };
const ler = (c) => lerDonos(c, { inicio: ATIVA_EM });
const total = (w, c) => { const b = w.balance(c); return b.spendable + b.immature + b.incoming + b.aguardando + b.travado; };
const entra = async (c, ...bs) => { for (const b of bs) { const r = await c.addTx(b); assert.equal(r.status, 'aceita', r.reason); } const m = await c.template((await chave(900)).addr), r = await minerar(c, { txs: m.txs.slice(1), taxas: m.fees }); assert.equal(r.status, 'aceito', r.reason); };
/** Ana achou os blocos 0, 2, 4; Bia os 1, 3, 5. */
async function base() {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const ana = await abrir(c, 0), bia = await abrir(c, 1);
  const ra = await ana.garantirRaiz(c), rb = await bia.garantirRaiz(c); for (let i = 0; i < 6; i++) assert.equal((await minerar(c, { cb: [alvo(i % 2 ? rb : ra)] })).status, 'aceito');
  await vazios(c, 14); return { c, ana, bia, ra, rb, h: ATIVA_EM };
}
const pronta = async () => { const x = await base(); await entra(x.c, (await ancorar(x.ana, x.c, await ler(x.c), x.h, TAXA)).bytes); await vazios(x.c, 12); return x; };

await t('âncora: a peça continua de quem achou, e só a taxa sai do saldo', async () => {
  const x = await base(), antes = total(x.ana, x.c), p = await ancorar(x.ana, x.c, await ler(x.c), x.h, TAXA); await entra(x.c, p.bytes);
  const d = await ler(x.c), q = d.pecas.get(x.h); assert.equal(q.dono, `3:${x.ra.addr}`); assert.equal(q.ancora, `${p.txidHex}:0`); assert.equal(total(x.ana, x.c), antes - TAXA);
  await assert.rejects(ancorar(x.bia, x.c, d, x.h, TAXA), /não é sua/);
});

await t('compra e venda inteiras: peça para um, preço exato para o outro, histórico certo', async () => {
  const x = await pronta(), { c, ana, bia, h } = x, d = await ler(c), preco = 18 * COIN, [a0, b0, s0] = [total(ana, c), total(bia, c), soma(c)];
  const pedido = await pedirCompra(bia, c, d, { h, preco, taxa: TAXA }), resposta = await venderPara(ana, c, d, { h, preco }, pedido), fim = await fecharCompra(bia, c, d, { h, preco, taxa: TAXA }, pedido, resposta);
  assert.equal(c.mempool.size, 0, 'nada é enviado antes da segunda assinatura'); await entra(c, fim.bytes);
  assert.equal((await ler(c)).pecas.get(h).dono, `3:${x.rb.addr}`); assert.equal(total(ana, c), a0 + preco); assert.equal(total(bia, c), b0 - preco - TAXA); assert.ok(soma(c) > s0);
  const ha = ana.history(c)[0], hb = bia.history(c)[0]; assert.deepEqual([ha.kind, ha.value], ['recebido', preco]); assert.deepEqual([hb.kind, hb.value, hb.fee], ['enviado', preco, TAXA]);
});

await t('pagamento comum não gasta a moeda que carrega a peça enquanto houver outra', async () => {
  const { c, ana, h } = await pronta(), d = await ler(c), anc = d.pecas.get(h).ancora; ana.ancoras = new Set([anc]);
  const p = await ana.pay(c, (await chave(910)).addr, 1000, TAXA); assert.ok(!decodeTx(p.bytes, 0, { raiz: true }).tx.inputs.some((e) => `${toHex(e.prevTxid)}:${e.prevIndex}` === anc)); await entra(c, p.bytes);
  // mas não prende: quem manda tudo consegue mandar também essa
  await vazios(c, 14); const tudo = ana.balance(c).spendable; await entra(c, (await ana.pay(c, (await chave(911)).addr, tudo - TAXA, TAXA)).bytes); assert.equal(ana.balance(c).spendable, 0);
});

await t('pedido adulterado: o vendedor não assina e nenhuma chave dele é marcada', async () => {
  const { c, ana, bia, h, rb } = await pronta(), d = await ler(c), preco = 5 * COIN, bom = await pedirCompra(bia, c, d, { h, preco, taxa: TAXA }), n = JSON.stringify(ana.state.chavesDeRaiz ?? {});
  await assert.rejects(venderPara(ana, c, d, { h, preco: preco + 1 }, bom), /preço/);
  await assert.rejects(venderPara(ana, c, d, { h: h + 2, preco }, bom));
  for (const mexe of [(b) => { b[b.length - 34] ^= 1; /* endereço da última saída, antes da voz */ }, (b) => { b[5] ^= 1; }]) { const b = bom.slice(); mexe(b); await assert.rejects(venderPara(ana, c, d, { h, preco }, b)); }
  assert.equal(JSON.stringify(ana.state.chavesDeRaiz ?? {}), n); void rb;
});

await t('resposta falsa do vendedor: o comprador não assina e a moeda dele segue livre', async () => {
  const { c, ana, bia, h } = await pronta(), d = await ler(c), preco = 5 * COIN, livre = bia.balance(c).spendable, pedido = await pedirCompra(bia, c, d, { h, preco, taxa: TAXA }), r = await venderPara(ana, c, d, { h, preco }, pedido);
  const ruim = r.slice(); ruim[40] ^= 1; await assert.rejects(fecharCompra(bia, c, d, { h, preco, taxa: TAXA }, pedido, ruim), /assinatura/); assert.equal(bia.balance(c).spendable, livre);
});

await t('a mesma chave nunca assina duas vendas, nem com o app reaberto', async () => {
  const { c, ana, bia, h } = await pronta(), d = await ler(c), p1 = await pedirCompra(bia, c, d, { h, preco: 5 * COIN, taxa: TAXA }), p2 = await pedirCompra(bia, c, d, { h, preco: 6 * COIN, taxa: TAXA }), r1 = await venderPara(ana, c, d, { h, preco: 5 * COIN }, p1);
  const outra = new KeyWallet(ana.store); for (const w of [ana, outra]) { await assert.rejects(venderPara(w, c, d, { h, preco: 6 * COIN }, p2), /já assinou/); assert.deepEqual(await venderPara(w, c, d, { h, preco: 5 * COIN }, p1), r1, 'repetir a mesma venda dá a mesma assinatura'); }
});

await t('comprador some: a peça volta a ser vendável, e a moeda presa volta quando a dele for gasta', async () => {
  const { c, ana, bia, h, ra } = await pronta(); let d = await ler(c); const preco = 5 * COIN, a0 = total(ana, c), pedido = await pedirCompra(bia, c, d, { h, preco, taxa: TAXA }); await venderPara(ana, c, d, { h, preco }, pedido);
  assert.equal(ana.balance(c).aguardando, valorDa(h)); await entra(c, (await ancorar(ana, c, d, h, TAXA)).bytes); await vazios(c, ESPERA); d = await ler(c); assert.equal(d.pecas.get(h).dono, `3:${ra.addr}`);
  const de = await pedirCompra(bia, c, d, { h, preco, taxa: TAXA }), r = await venderPara(ana, c, d, { h, preco }, de); await entra(c, (await fecharCompra(bia, c, d, { h, preco, taxa: TAXA }, de, r)).bytes); assert.notEqual((await ler(c)).pecas.get(h).dono, `3:${ra.addr}`);
  // a moeda do comprador foi gasta: a venda antiga morreu e a âncora presa se solta
  const solta = await ana.destravarPresas(c); assert.equal(solta.length, 1); await entra(c, solta[0]); assert.ok(total(ana, c) >= a0 + preco - TAXA - 10_000);
});

await t('saldo de uso único vira saldo que compra: só para endereço raiz da própria carteira', async () => {
  const { c, bia, rb } = await pronta(), unico = await bia.newAddress(); assert.equal((await minerar(c, { cb: [{ value: 50 * COIN, addr: unico }] })).status, 'aceito'); await vazios(c, 4);
  await assert.rejects(bia.pay(c, fromHex(rb.addr), COIN, TAXA, { toType: 3 }), /própria carteira/); await assert.rejects(bia.pay(c, await bia.newAddress(), COIN, TAXA, { propria: true }), /própria carteira/);
  const antes = total(bia, c); await entra(c, (await bia.pay(c, fromHex(rb.addr), 7 * COIN, TAXA, { toType: 3, propria: true })).bytes); assert.equal(total(bia, c), antes - TAXA);
});

// ---------- duelo
const FORCA = (h) => 1 + h * 7919 % 97, ver = (c) => lerDonos(c, { inicio: ATIVA_EM, forca: FORCA });
/** Ana e Bia com duas cartas prontas cada uma. Devolve também uma função que joga até o pagamento entrar. */
async function mesa(jogadas, regra) {
  const x = await base(), { c, ana, bia, h } = x; let d = await ver(c);
  for (const [w, i] of [[ana, 0], [bia, 1], [ana, 2], [bia, 3]]) { await entra(c, (await ancorar(w, c, d, h + i, TAXA)).bytes); d = await ver(c); } await vazios(c, 14); d = await ver(c);
  const lados = [await meuLado(ana, c, d, regra, jogadas[0].map(([i, p]) => [h + i, p])), await meuLado(bia, c, d, regra, jogadas[1].map(([i, p]) => [h + i, p]))];
  return { ...x, d, regra, lados, joga: async () => { const s = await assinarDuelo(bia, c, d, regra, lados, 1, lados[1]); await entra(c, (await fecharDuelo(ana, c, d, regra, lados, 0, lados[0], s)).bytes); await vazios(c, 13); return ver(c); } };
}
const JOGO = [[[0, ATAQUE], [2, ATAQUE]], [[1, ATAQUE], [3, ATAQUE]]];

await t('duelo por cartas pela carteira: só a taxa sai, e a carta perdida muda de dono', async () => {
  const x = await mesa(JOGO, { tipo: 'carta', taxa: TAXA * 2 }), { c, ana, bia, h } = x, [a0, b0] = [total(ana, c), total(bia, c)]; let d = await x.joga(); assert.equal(d.duelos.length, 1); assert.equal(total(ana, c), a0 - TAXA - 1); assert.equal(total(bia, c), b0 - TAXA - 1);
  await entra(c, (await abrirJogada(ana, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); await assert.rejects(abrirJogada(ana, c, d, d.duelos[0], TAXA), /Não há jogada/);
  await entra(c, (await abrirJogada(bia, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); const q = d.duelos[0]; assert.equal(q.como, 'jogado');
  for (const [i, j] of [[0, 1], [2, 3]]) { const forte = FORCA(h + i) > FORCA(h + j) ? x.ra : x.rb; for (const k of [i, j]) assert.equal(d.pecas.get(h + k).dono, `3:${forte.addr}`); }
});
await t('duelo por BLUN pela carteira: quem perde paga o valor exato a quem ganhou', async () => {
  const aposta = 6 * COIN, x = await mesa([[[0, ATAQUE], [2, ATAQUE]], [[1, DEFESA], [3, REVERTE]]], { tipo: 'blun', aposta, taxa: TAXA * 2 }), { c, ana, bia } = x; let d = await x.joga();
  await entra(c, (await abrirJogada(ana, c, d, d.duelos[0], TAXA)).bytes, (await abrirJogada(bia, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); const q = d.duelos[0]; assert.ok(q.deve, q.como);
  const [perde, ganha] = q.deve.quem ? [bia, ana] : [ana, bia], [p0, g0] = [total(perde, c), total(ganha, c)]; await assert.rejects(pagarAposta(ganha, c, d, q, TAXA), /Não há aposta/); await vazios(c, 13); d = await ver(c);
  await entra(c, (await pagarAposta(perde, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); assert.equal(d.duelos[0].como, 'pago'); assert.equal(total(ganha, c), g0 + q.deve.valor); assert.equal(total(perde, c), p0 - q.deve.valor - TAXA);
});
await t('antes de assinar: lado trocado, carta que falta, saldo que não existe e assinatura falsa são recusados', async () => {
  const regra = { tipo: 'blun', aposta: 6 * COIN, taxa: TAXA * 2 }, { c, ana, bia, d, lados } = await mesa(JOGO, regra), marcas = JSON.stringify(ana.state.chavesDeRaiz), so = (f) => { const l = structuredClone(lados); f(l); return l; };
  for (const [f, m] of [[(l) => { l[1].volta += 1; }, /saldo/], [(l) => { l[1].entradas.shift(); }, /cartas/], [(l) => { l[1].dono = l[0].dono; }, /não confere/], [(l) => { l[1].entradas.push(l[0].entradas[0]); }, /não é dele/], [(l) => { l[1].cartas = 1; }, /não confere/], [(l) => { l[0].volta -= COIN; }, /seu lado/], [(l) => { l[1].lacre = l[0].lacre; }, /não confere/]])
    await assert.rejects(assinarDuelo(ana, c, d, regra, so(f), 0, lados[0]), m);
  await assert.rejects(assinarDuelo(ana, c, d, { ...regra, aposta: 500 * COIN }, lados, 0, lados[0]), /saldo/); await assert.rejects(meuLado(ana, c, d, { ...regra, aposta: 5000 * COIN }, [[ATIVA_EM, ATAQUE]]), /insuficiente/);
  const s = await assinarDuelo(bia, c, d, regra, lados, 1, lados[1]); s[0][100] ^= 1; await assert.rejects(fecharDuelo(ana, c, d, regra, lados, 0, lados[0], s), /assinatura/); await assert.rejects(fecharDuelo(ana, c, d, regra, lados, 0, lados[0], s.slice(1)), /assinatura/);
  assert.equal(JSON.stringify(ana.state.chavesDeRaiz), marcas); assert.ok(lados.every((l) => l.volta >= FOLGA + regra.aposta));
});

// ---------- posse seguida ao vivo
await t('posse ao vivo: bloco a bloco, troca de ramo e prova da pool que chega depois', async () => {
  const x = await base(), { c, ana, h } = x, v = new Posse({ inicio: ATIVA_EM }), igual = async () => assert.deepEqual([...(await v.atualizar(c)).pecas], [...(await lerDonos(c, { inicio: ATIVA_EM, provas: v.provas })).pecas]);
  await igual(); const pai = c.tip; await entra(c, (await ancorar(ana, c, await v.atualizar(c), h, TAXA)).bytes); await Promise.all([igual(), igual(), igual()]); assert.ok(v.donos.pecas.get(h).ancora);
  let p = pai; for (let i = 0; i < 2; i++) p = (await minerar(c, { pai: p })).entry; await igual(); assert.equal(v.donos.pecas.get(h).ancora, null, 'a âncora saiu junto com o ramo');
  const b = await minerar(c, { texto: 'BKP1' + 'x'.repeat(40), cb: [alvo(x.rb)] }); await vazios(c, 2); let d = await v.atualizar(c); assert.equal(d.pecas.has(c.height - 2), false, 'sem prova não há dono'); assert.deepEqual([...v.semProva], [[b.entry.hex ?? c.best[c.height - 2], c.height - 2]]);
  v.prova(c.best[c.height - 2], { tipo: 3, addr: fromHex(x.ra.addr) }); d = await v.atualizar(c); assert.equal(d.pecas.get(c.height - 2).dono, `3:${x.ra.addr}`); assert.equal(v.semProva.size, 0);
});
console.log(`\n${ok} testes da carteira de Blokitas passaram`);
