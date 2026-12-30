// A carteira de verdade ancora, vende e compra Blokita: chaves marcadas antes de assinar, contas exatas e nada preso.
// node tests/blokita-carteira.test.mjs
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { decodeTx } from '../src/core/tx.js';
import { ESPERA, valorDa } from '../src/monolito/donos.js';
import { Posse, lerDonos, ancorar, anunciar, reservar, concluir, compraDe } from '../src/monolito/negocio.js';
import { meuLado, assinarDuelo, fecharDuelo, abrirJogada, pagarAposta, FOLGA } from '../src/monolito/duelo.js';
import { ATAQUE, DEFESA, REVERTE } from '../src/bluncard/regras.js';
import { COIN, NET, ATIVA_EM, nova, chave, minerar, vazios, soma } from './raiz-util.mjs';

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

await t('pagamento comum não gasta a moeda que carrega a peça enquanto houver outra', async () => {
  const { c, ana, h } = await pronta(), d = await ler(c), anc = d.pecas.get(h).ancora; ana.ancoras = new Set([anc]);
  const p = await ana.pay(c, (await chave(910)).addr, 1000, TAXA); assert.ok(!decodeTx(p.bytes, 0, { raiz: true }).tx.inputs.some((e) => `${toHex(e.prevTxid)}:${e.prevIndex}` === anc)); await entra(c, p.bytes);
  // mas não prende: quem manda tudo consegue mandar também essa
  await vazios(c, 14); const tudo = ana.balance(c).spendable; await entra(c, (await ana.pay(c, (await chave(911)).addr, tudo - TAXA, TAXA)).bytes); assert.equal(ana.balance(c).spendable, 0);
});

await t('saldo de uso único vira saldo que compra: só para endereço raiz da própria carteira', async () => {
  const { c, bia, rb } = await pronta(), unico = await bia.newAddress(); assert.equal((await minerar(c, { cb: [{ value: 50 * COIN, addr: unico }] })).status, 'aceito'); await vazios(c, 4);
  await assert.rejects(bia.pay(c, fromHex(rb.addr), COIN, TAXA, { toType: 3 }), /própria carteira/); await assert.rejects(bia.pay(c, await bia.newAddress(), COIN, TAXA, { propria: true }), /própria carteira/);
  const antes = total(bia, c); await entra(c, (await bia.pay(c, fromHex(rb.addr), 7 * COIN, TAXA, { toType: 3, propria: true })).bytes); assert.equal(total(bia, c), antes - TAXA);
});

// ---------- venda com sinal
const posta = async (preco = 18 * COIN) => { const x = await base(); await entra(x.c, (await anunciar(x.ana, x.c, await ler(x.c), x.h, preco, TAXA)).bytes); return x; };
await t('venda com sinal pela carteira: 18 BLUN chegam ao vendedor, sem ele voltar ao app, e o comprador leva a peça', async () => {
  const x = await base(), { c, ana, bia, h } = x, preco = 18 * COIN, [a0, b0] = [total(ana, c), total(bia, c)]; await entra(c, (await anunciar(ana, c, await ler(c), h, preco, TAXA)).bytes); assert.equal(total(ana, c), a0 - TAXA);
  let d = await ler(c); assert.deepEqual(compraDe(bia, c, d, h), { fase: 'livre', valor: 9e7 }); assert.equal(compraDe(ana, c, d, h), null); await assert.rejects(reservar(bia, c, d, h, preco + 1, TAXA), /preço mudou/); await assert.rejects(concluir(bia, c, d, h, TAXA), /confirmada/);
  const s = await reservar(bia, c, d, h, preco, TAXA); assert.equal((await c.addTx(s.bytes)).status, 'aceita'); assert.equal(compraDe(bia, c, d, h).fase, 'enviada'); await assert.rejects(reservar(bia, c, d, h, preco, TAXA), /livre/); await entra(c); d = await ler(c); assert.equal(compraDe(bia, c, d, h).fase, 'confirmando');
  await vazios(c, 2); d = await ler(c); assert.deepEqual(compraDe(bia, c, d, h), { fase: 'pagar', valor: 171e7, faltam: 46 }); await entra(c, (await concluir(bia, c, d, h, TAXA)).bytes); d = await ler(c); assert.equal(d.pecas.get(h).dono, `3:${x.rb.addr}`);
  assert.equal(total(ana, c), a0 - TAXA + preco); assert.equal(total(bia, c), b0 - preco - 2 * TAXA); const [u, v] = bia.history(c); assert.deepEqual([u.kind, u.value, u.fee, v.value], ['enviado', 171e7, TAXA, 9e7]);
  // e a peça comprada já pode ser anunciada pelo novo dono
  await vazios(c, 12); await entra(c, (await anunciar(bia, c, await ler(c), h, 20 * COIN, TAXA)).bytes); assert.equal((await ler(c)).pecas.get(h).venda.preco, 20 * COIN);
});
await t('o app não deixa pagar o que se perderia: peça reservada, sinal de outro na fila, saldo curto, prazo no fim e anúncio saindo', async () => {
  const { c, ana, bia, h, rb } = await posta(), caio = await abrir(c, 2); await caio.garantirRaiz(c); assert.equal((await minerar(c, { cb: [{ value: 50 * COIN, addr: await caio.newAddress() }] })).status, 'aceito'); await vazios(c, 4); let d = await ler(c);
  const s = await reservar(caio, c, d, h, 18 * COIN, TAXA); assert.equal((await c.addTx(s.bytes)).status, 'aceita'); await assert.rejects(reservar(bia, c, d, h, 18 * COIN, TAXA), /livre/); await entra(c); d = await ler(c); await assert.rejects(reservar(bia, c, d, h, 18 * COIN, TAXA), /livre/); await assert.rejects(anunciar(ana, c, d, h, 0, TAXA), /já pagou o sinal/);
  await vazios(c, 50); d = await ler(c); assert.equal(compraDe(caio, c, d, h).fase, 'tarde'); await assert.rejects(concluir(caio, c, d, h, TAXA), /prazo/); await vazios(c, 22); d = await ler(c); assert.equal(compraDe(bia, c, d, h).fase, 'livre');
  const pobre = await abrir(c, 3); await pobre.garantirRaiz(c); await assert.rejects(reservar(pobre, c, d, h, 18 * COIN, TAXA), /preço inteiro/); await entra(c, (await anunciar(ana, c, d, h, 0, TAXA)).bytes); await assert.rejects(reservar(bia, c, await ler(c), h, 18 * COIN, TAXA), /livre/); void rb;
  await assert.rejects(anunciar(bia, c, d, h, COIN, TAXA), /não é sua/); await assert.rejects(anunciar(ana, c, d, h, 1_999_999, TAXA), /mínimo/);
});
await t('comprador que só tem saldo de uso único também compra, e as 17 palavras acham o troco do sinal', async () => {
  const { c, h } = await posta(), caio = await abrir(c, 2); assert.equal((await minerar(c, { cb: [{ value: 50 * COIN, addr: await caio.newAddress() }] })).status, 'aceito'); await vazios(c, 4); await entra(c, (await reservar(caio, c, await ler(c), h, 18 * COIN, TAXA)).bytes);
  const troco = Object.entries(caio.state.keys).find(([, k]) => k.troco)[0], outro = new KeyWallet(memoryKeyStore()); await outro.restore(caio.phrase, c); outro.state.raizes = structuredClone(caio.state.raizes); await outro.sincronizarRaizes(c, { agora: true }); assert.ok(outro.state.keys[troco]); assert.equal(total(outro, c), total(caio, c));
});
await t('queda no meio: o sinal guardado antes de assinar sai igual depois', async () => {
  const { c, bia, h } = await posta(), p = await reservar(bia, c, await ler(c), h, 18 * COIN, TAXA), reaberta = new KeyWallet(bia.store); assert.deepEqual(reaberta.sentTx(p.txidHex), p.bytes);
  const salvo = bia.store.save; let n = 0; const y = await posta(); y.bia.store.save = (o) => { n++; salvo.call(y.bia.store, o); if (o.paymentIntents?.length) throw new Error('caiu'); }; await assert.rejects(reservar(y.bia, y.c, await ler(y.c), y.h, 18 * COIN, TAXA), /caiu/); assert.ok(n);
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
