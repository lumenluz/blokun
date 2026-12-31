// A carteira de verdade ancora, vende e compra Blokita: chaves marcadas antes de assinar, contas exatas e nada preso.
// node tests/blokita-carteira.test.mjs
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { decodeTx } from '../src/core/tx.js';
import { ESPERA, valorDa } from '../src/monolito/donos.js';
import { Posse, lerDonos, ancorar, anunciar, reservar, concluir, compraDe } from '../src/monolito/negocio.js';
import { desafiar, aceitar, abrirJogada, pagarAposta, acharJogada, FOLGA } from '../src/monolito/duelo.js';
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
/** Ana e Bia com duas cartas prontas cada uma. */
async function mesa() { const x = await base(), { c, ana, bia, h } = x; let d = await ver(c); for (const [w, i] of [[ana, 0], [bia, 1], [ana, 2], [bia, 3]]) { await entra(c, (await ancorar(w, c, d, h + i, TAXA)).bytes); d = await ver(c); } await vazios(c, 14); return { ...x, d: await ver(c) }; }
const JOGO = [[[0, ATAQUE], [2, ATAQUE]], [[1, ATAQUE], [3, ATAQUE]]], altos = (h, j) => j.map(([i, p]) => [h + i, p]);
/** Desafio de Ana aceito por Bia, com o duelo já firme. */
async function duelo(regra, jogo = JOGO, volta = 13) { const x = await mesa(), { c, ana, bia, h } = x, r = { cartas: 2, ...regra }, a0 = total(ana, c), b0 = total(bia, c); await entra(c, (await desafiar(ana, c, x.d, r, altos(h, jogo[0]), [h, h + 2], TAXA)).bytes); let d = await ver(c); await entra(c, (await aceitar(bia, c, d, d.duelos[0], altos(h, jogo[1]), [h + 1, h + 3], TAXA)).bytes); await vazios(c, volta); d = await ver(c); return { ...x, d, a0, b0 }; }

await t('duelo por cartas pela carteira: cada um só gasta a sua taxa, e a carta perdida muda de dono', async () => {
  const x = await duelo({ tipo: 'carta' }), { c, ana, bia, h } = x; let d = x.d; assert.equal(total(ana, c), x.a0 - TAXA - 1); assert.equal(total(bia, c), x.b0 - TAXA - 1);
  await entra(c, (await abrirJogada(ana, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); await assert.rejects(abrirJogada(ana, c, d, d.duelos[0], TAXA), /Não há jogada/);
  await entra(c, (await abrirJogada(bia, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); assert.equal(d.duelos[0].como, 'jogado');
  for (const [i, j] of [[0, 1], [2, 3]]) { const forte = FORCA(h + i) > FORCA(h + j) ? x.ra : x.rb; for (const k of [i, j]) assert.equal(d.pecas.get(h + k).dono, `3:${forte.addr}`); }
});
await t('duelo por BLUN pela carteira: quem perde paga o valor exato a quem ganhou', async () => {
  const x = await duelo({ tipo: 'blun', aposta: 6 * COIN }, [JOGO[0], [[1, DEFESA], [3, REVERTE]]]), { c, ana, bia } = x; let d = x.d;
  await entra(c, (await abrirJogada(ana, c, d, d.duelos[0], TAXA)).bytes, (await abrirJogada(bia, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); const q = d.duelos[0]; assert.ok(q.deve, q.como);
  const [perde, ganha] = q.deve.quem ? [bia, ana] : [ana, bia]; await assert.rejects(pagarAposta(ganha, c, d, q, TAXA), /Não há aposta/); await vazios(c, 13); d = await ver(c); const [p0, g0] = [total(perde, c), total(ganha, c)];
  await entra(c, (await pagarAposta(perde, c, d, d.duelos[0], TAXA)).bytes); d = await ver(c); assert.equal(d.duelos[0].como, 'pago'); assert.equal(total(ganha, c), g0 + q.deve.valor); assert.equal(total(perde, c), p0 - q.deve.valor - TAXA);
});
await t('o outro lado some em qualquer passo: nada do meu saldo fica preso', async () => {
  // antes da troca de regra, 49,97 BLUN ficavam presos aqui para sempre
  const x = await mesa(), { c, ana, bia, h } = x, r = { tipo: 'blun', cartas: 1, aposta: 6 * COIN }, livre = (w) => w.balance(c).spendable, a0 = livre(ana), b0 = livre(bia);
  await entra(c, (await desafiar(ana, c, x.d, r, [[h, ATAQUE]], [h], TAXA)).bytes); await vazios(c, 13); assert.equal(livre(ana), a0 - TAXA - 1, 'ninguém aceitou'); await vazios(c, ESPERA); let d = await ver(c); assert.equal(d.duelos[0].como, 'ninguém aceitou');
  await entra(c, (await desafiar(ana, c, d, r, [[h, ATAQUE]], [h], TAXA)).bytes); d = await ver(c); const q = d.duelos.find((y) => !y.fim); await entra(c, (await aceitar(bia, c, d, q, [[h + 1, ATAQUE]], [h + 1], TAXA)).bytes); await vazios(c, 13);
  assert.equal(livre(ana), a0 - 2 * TAXA - 2); assert.equal(livre(bia), b0 - TAXA - 1); await vazios(c, 2 * ESPERA); d = await ver(c); assert.equal(d.duelos.at(-1).como, 'ninguém abriu'); for (const w of [ana, bia]) { const b = w.balance(c); assert.equal(b.aguardando + b.travado, 0); } assert.ok(d.pronta(h, d.pecas.get(h).dono, (k) => c.utxo.get(k).height), 'a carta volta pronta');
});
await t('antes de assinar: desafio que mudou, já aceito, meu, no fim do prazo, carta de outro, aposta miúda e saldo curto são recusados', async () => {
  const x = await mesa(), { c, ana, bia, h } = x, r = { tipo: 'blun', cartas: 1, aposta: 6 * COIN }, marcas = (w) => JSON.stringify(w.state.chavesDeRaiz), a1 = marcas(ana), b1 = marcas(bia), D = (o, j = [[h, ATAQUE]], m = [h]) => desafiar(ana, c, x.d, { ...r, ...o }, j, m, TAXA);
  await assert.rejects(D({ aposta: 5000 * COIN }), /insuficiente/); await assert.rejects(D({ aposta: 999_999 }), /mínima/); await assert.rejects(D({ tipo: 'carta' }), /mínima/); await assert.rejects(D({}, [[h + 1, ATAQUE]], [h + 1]), /só Blokitas suas/); await assert.rejects(D({}, [[h + 2, ATAQUE]], [h]), /Jogada inválida/); await assert.rejects(D({ cartas: 2, aposta: 6 * COIN }, [[h, REVERTE], [h + 2, REVERTE]], [h, h + 2]), /Jogada inválida/); assert.equal(marcas(ana), a1);
  await entra(c, (await D({})).bytes); let d = await ver(c); const q = d.duelos[0], ac = (w, o = {}, j = h + 1) => aceitar(w, c, d, { ...q, ...o }, [[j, ATAQUE]], [j], TAXA);
  await assert.rejects(ac(bia, { aposta: COIN }), /mudou/); await assert.rejects(ac(ana, {}, h + 2), /é seu/); await assert.rejects(ac(bia, { id: '0'.repeat(64) }), /não está mais aberto/); await assert.rejects(abrirJogada(ana, c, d, q, TAXA), /Não há jogada/); assert.equal(marcas(bia), b1);
  const p = await ac(bia); assert.equal((await c.addTx(p.bytes)).status, 'aceita'); await assert.rejects(aceitar(bia, c, d, q, [[h + 3, ATAQUE]], [h + 3], TAXA), /não está mais aberto/); await entra(c); d = await ver(c); await assert.rejects(ac(bia, {}, h + 3), /não está mais aberto/); await assert.rejects(abrirJogada(ana, c, d, d.duelos[0], TAXA), /confirmar/, 'a jogada só aparece com o aceite firme');
  const y = await mesa(); await entra(y.c, (await desafiar(y.ana, y.c, y.d, r, [[h, ATAQUE]], [h], TAXA)).bytes); await vazios(y.c, 67); d = await ver(y.c); await assert.rejects(aceitar(y.bia, y.c, d, d.duelos[0], [[h + 1, ATAQUE]], [h + 1], TAXA), /prazo/);
});
await t('celular perdido no meio do duelo: as 17 palavras refazem a jogada, e carteira alheia não a acha', async () => {
  const x = await duelo({ tipo: 'carta' }, [[[2, DEFESA], [0, REVERTE]], JOGO[1]]), { c, ana, bia } = x, q = x.d.duelos[0], certa = ana.jogadaDe(q.lacres[0]); assert.ok(certa); delete ana.state.jogadas; assert.equal(ana.jogadaDe(q.lacres[0]), null);
  assert.equal(await acharJogada(ana, q), certa); assert.equal(ana.jogadaDe(q.lacres[0]), certa); const troca = structuredClone(q); troca.lacres.reverse(); troca.sementes.reverse(); assert.equal(await acharJogada(bia, { ...troca, lados: q.lados }), null); assert.ok(FOLGA > 0);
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
