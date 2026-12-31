// O duelo na hora com duas carteiras de verdade: tudo acontece na fila, e os blocos só confirmam. Quedas, sumiço e trapaça.
// node tests/duelo-carteira.test.mjs
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { fromHex } from '../src/core/bytes.js';
import { Mercado } from '../src/monolito/mercado.js';
import { Partida } from '../src/monolito/partida.js';
import { FICHA, FICHAS, assinarJogada, assinarMesa, separarFichas } from '../src/monolito/duelo.js';
import { ESPERA } from '../src/monolito/rodada.js';
import { ATAQUE, DEFESA, REVERTE } from '../src/bluncard/regras.js';
import { COIN, ATIVA_EM, nova, chave, minerar, vazios } from './raiz-util.mjs';
let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); };
const TAXA = 10_000, guardadas = [], FORCA = (h) => 1 + h * 7919 % 97, espera = (ms) => new Promise((r) => { setTimeout(r, ms); });
const abrir = async (c, i) => { const l = memoryKeyStore(); if (guardadas[i]) l.save(guardadas[i]); const w = new KeyWallet(l); if (!guardadas[i]) { await w.createNew(); await w.garantirRaiz(c); guardadas[i] = l.load(); } return w; };
const total = (w, c) => { const b = w.balance(c); return b.spendable + b.immature + b.incoming + b.aguardando + b.travado; };
const bloco = async (c) => { const m = await c.template((await chave(900)).addr), r = await minerar(c, { txs: m.txs.slice(1), taxas: m.fees }); assert.equal(r.status, 'aceito', r.reason); };
const mercado = (w, c) => { const m = new Mercado({ wallet: w, chain: c, taxa: TAXA }); m.grau = async (h) => FORCA(h); return m; };
/** Ana achou os blocos pares; Bia, os ímpares. Os dois com as fichas prontas. */
async function base(n = 8) {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const w = [await abrir(c, 0), await abrir(c, 1)], raiz = [await w[0].garantirRaiz(c), await w[1].garantirRaiz(c)]; for (let i = 0; i < n; i++) assert.equal((await minerar(c, { cb: [{ value: 50 * COIN, type: raiz[i % 2].tipo, addr: fromHex(raiz[i % 2].addr) }] })).status, 'aceito');
  await vazios(c, 14); const M = w.map((x) => mercado(x, c)); let a = await M[0].arena(); assert.equal(a.preparado, false); assert.equal(a.cartas.length, n / 2);
  for (const m of M) { assert.equal(await m.preparar(), 1); await assert.rejects(m.preparar(), /pronto ou a caminho/); } await bloco(c); a = await M[0].arena(); assert.deepEqual([a.vindo, a.fichas, a.preparado], [FICHAS, 0, false], 'com as fichas a caminho, ainda não usa as moedas grandes'); assert.ok(a.faltam > 9 && a.faltam <= 12, String(a.faltam)); await vazios(c, 12); a = await M[0].arena(); assert.deepEqual([a.fichas, a.preparado], [FICHAS, true]); return { c, w, M, h: ATIVA_EM, eu: raiz.map((r) => `${r.tipo}:${r.addr}`) };
}
/** Joga uma rodada. perda: quantas mensagens se perdem. para(k, passo): esse lado morre naquele passo. */
async function joga(x, regra, js, { r = 1, perda = 0, some = null, limite = 25 } = {}) {
  const L = await Promise.all([0, 1].map((k) => x.M[k].lacrar(regra, js[k]))), out = [null, null], P = []; let vivo = [true, true];
  for (const k of [0, 1]) P[k] = new Partida({ trato: { papel: 'ab'[k], r, ...regra, aposta: regra.aposta ?? 0, lacres: [L[k].lacre, L[1 - k].lacre], rival: x.eu[1 - k] }, segredo: L[k].segredo, rede: x.M[k].rede(x.eu[k]), manda: () => {}, fim: (f) => { out[k] = { ok: f }; }, erro: (e, q) => { out[k] = { erro: e, ...q }; } });
  if (some?.quando(P[some.k])) vivo[some.k] = false;
  for (let i = 0; i < limite && !(out[0] && out[1]); i++) { for (const k of [0, 1]) { if (some && some.k === k && some.quando(P[k])) vivo[k] = false; if (vivo[k]) await P[k].anda(); if (some && some.k === k && some.quando(P[k])) vivo[k] = false; if (vivo[k] && Math.random() >= perda) { const e = P[k].estado(); if (vivo[1 - k]) await P[1 - k].recebe(JSON.parse(JSON.stringify(e))); } } await espera(1); }
  return { out, P, L };
}
const donoDe = (x, d, i) => x.eu.indexOf(d.pecas.get(x.h + i).dono), leve = (x, l) => l.map(([i, p]) => [x.h + i, p]);

await t('três duelos seguidos, todos na fila, antes de qualquer bloco: a carta ganha no primeiro joga no segundo', async () => {
  const x = await base(), { c, M } = x, forte = FORCA(x.h) > FORCA(x.h + 1) ? 0 : 1; // quem vence no ataque
  const ganha = forte, perde = 1 - forte, j1 = [leve(x, [[0, ATAQUE]]), leve(x, [[1, ATAQUE]])], a = await joga(x, { tipo: 'carta', cartas: 1 }, j1, { perda: .3 }); assert.ok(a.out[0].ok && a.out[1].ok, JSON.stringify(a.out)); assert.deepEqual(a.out[0].ok.jogadas, j1); assert.deepEqual(a.out[1].ok.jogadas, [...j1].reverse());
  let v = await M[0].previa(); assert.equal(donoDe(x, v, perde), ganha, 'já aparece com quem ganhou'); assert.equal(donoDe(x, M[0].donos, perde), perde, 'e ainda pendente'); assert.equal((await M[ganha].arena()).cartas.find((q) => q.h === x.h + perde).pendente, true);
  const j2 = []; j2[ganha] = leve(x, [[perde, DEFESA], [ganha, REVERTE]]); j2[perde] = leve(x, [[2 + perde, ATAQUE], [4 + perde, ATAQUE]]); const b = await joga(x, { tipo: 'carta', cartas: 2 }, j2, { r: 2 }); assert.ok(b.out[0].ok && b.out[1].ok, JSON.stringify(b.out));
  const d3 = await M[0].previa(), livre = (k) => d3.rodadas.de(x.eu[k])[0], s0 = x.w.map((w) => total(w, c)), e = await joga(x, { tipo: 'blun', cartas: 1, aposta: 6 * COIN }, [[[livre(0), ATAQUE]], [[livre(1), ATAQUE]]], { r: 3, perda: .5, limite: 60 }); assert.ok(e.out[0].ok && e.out[1].ok, JSON.stringify(e.out));
  v = await M[0].previa(); const fim = [...v.rodadas.duelos.values()]; assert.deepEqual(fim.map((q) => q.como), ['jogado', b.out[0].ok && fim[1].como, 'pago']); assert.equal(M[0].donos.rodadas.duelos.size, 0, 'nada confirmou ainda'); const quadro = JSON.stringify([...v.pecas].map(([h, p]) => [h, p.dono]));
  assert.equal(c.mempool.size, 12, 'quatro pagamentos por duelo'); for (const w of x.w) assert.ok(w.coins(c).spendable.filter((u) => u.value > COIN).length >= 3, 'só as fichas se movem: o saldo grande continua livre'); await bloco(c); assert.equal(c.mempool.size, 0); await M[0].atualizar(); await M[1].atualizar(); for (const m of M) assert.equal(JSON.stringify([...m.donos.pecas].map(([h, p]) => [h, p.dono])), quadro, 'o bloco confirmou o que os dois viram'); assert.deepEqual((await M[0].meusDuelos()).map((q) => q.pendente), [false, false, false]);
  const venceu = fim[2].deve.quem === 0 ? fim[2].lados[1] : fim[2].lados[0], k = x.eu.indexOf(venceu); assert.equal(total(x.w[k], c) - s0[k], 6 * COIN - 2 * TAXA - (fim[2].lados[0] === venceu ? 2 : 0), 'recebeu a aposta inteira, menos as próprias taxas e os 2 kostab dos lacres');
});
await t('o rival some depois de ver a minha jogada: a minha é registrada, e no prazo as cartas dele passam', async () => {
  const x = await base(), { c, M } = x, js = [leve(x, [[0, ATAQUE]]), leve(x, [[1, ATAQUE]])], a = await joga(x, { tipo: 'carta', cartas: 1 }, js, { some: { k: 1, quando: (p) => p.aceitou } }); assert.equal(a.out[0], null); await a.P[0].desisteDeEsperar(); assert.match(a.out[0].erro, /12 horas/); delete x.w[1].state.jogadas; await bloco(c); await vazios(c, ESPERA); await M[0].atualizar();
  const q = [...M[0].donos.rodadas.duelos.values()][0]; assert.equal(q.como, 'não abriu'); assert.equal(M[0].donos.mao(x.eu[0]).length, 5);
});
await t('o app fecha no meio: ao voltar, a jogada sai sozinha e a dívida é paga, sem pedir senha de novo', async () => {
  const x = await base(), { c, M } = x, js = [leve(x, [[0, ATAQUE]]), leve(x, [[1, ATAQUE]])], a = await joga(x, { tipo: 'blun', cartas: 1, aposta: 4 * COIN }, js, { some: { k: 1, quando: (p) => p.aceitou } }); await a.P[0].desisteDeEsperar(); M[0].jogando.clear(); M[1] = mercado(x.w[1], c); /* a arena fechou de um lado, e o app reabriu do outro */ await bloco(c); for (let i = 0; i < 4; i++) { for (const m of M) { await m.atualizar(); await m.cuidar(); } await bloco(c); }
  await M[0].atualizar(); assert.equal([...M[0].donos.rodadas.duelos.values()][0].como, 'pago'); assert.equal(await M[0].cuidar(), 0, 'nada repetido');
});
await t('o rival some antes do aceite: nada muda de mão, e as cartas voltam em 12 blocos', async () => {
  const x = await base(), { c, M } = x, a = await joga(x, { tipo: 'carta', cartas: 1 }, [leve(x, [[0, ATAQUE]]), leve(x, [[1, ATAQUE]])], { some: { k: 1, quando: () => true } }); await a.P[0].desisteDeEsperar(); assert.match(a.out[0].erro, /anulado/); await bloco(c); assert.equal((await M[0].arena()).ocupado, true); await vazios(c, 13); const v = await M[0].arena(); assert.equal(v.ocupado, false); assert.equal(v.cartas.length, 4);
});
await t('mesa diferente do combinado não é aceita, e nada é assinado', async () => {
  const x = await base(), { c, M } = x, regra = { tipo: 'carta', cartas: 1 }, [la, lb] = await Promise.all([M[0].lacrar(regra, leve(x, [[0, ATAQUE]])), M[1].lacrar(regra, leve(x, [[1, ATAQUE]]))]); let erro = null;
  const p = await assinarMesa(x.w[0], c, M[0].donos, x.eu[0], { tipo: 'blun', cartas: 1, aposta: 9 * COIN, antes: [null, null], rival: x.eu[1], lacres: [la.lacre, lb.lacre] }, TAXA); await c.addTx(p.bytes);
  const P = new Partida({ trato: { papel: 'b', r: 1, ...regra, aposta: 0, lacres: [lb.lacre, la.lacre], rival: x.eu[0] }, segredo: lb.segredo, rede: M[1].rede(x.eu[1]), manda() {}, fim() {}, erro: (e) => { erro = e; } }); await P.recebe({ r: 1, m: p.txidHex, s: null }); assert.match(erro, /mudou o combinado/); assert.equal(c.mempool.size, 1); assert.equal(P.mostrou, false);
});
await t('antes de assinar: carta de outro, carta repetida, aposta miúda, saldo curto e falta de fichas são recusados', async () => {
  const x = await base(), { M } = x, L = (o, j) => M[0].lacrar({ tipo: 'carta', cartas: 1, aposta: 0, ...o }, leve(x, j)); await assert.rejects(L({}, [[1, ATAQUE]]), /só Blokitas suas/); await assert.rejects(L({ cartas: 2 }, [[0, ATAQUE], [0, DEFESA]]), /uma vez/); await assert.rejects(L({ cartas: 2 }, [[0, REVERTE], [2, REVERTE]]), /uma vez/); await assert.rejects(L({ tipo: 'blun', aposta: 999_999 }, [[0, ATAQUE]]), /mínima/); await assert.rejects(L({ tipo: 'blun', aposta: 900 * COIN }, [[0, ATAQUE]]), /não cobre/);
  assert.equal(FICHA * FICHAS, .4 * COIN); const w = x.w[0], sai = await w.pay(x.c, (await chave(910)).addr, w.balance(x.c).spendable - TAXA, TAXA); await x.c.addTx(sai.bytes); await assert.rejects(L({}, [[0, ATAQUE]]), /fichas/);
});
await t('perder uma aposta quase não prende saldo: a moeda grande foi dividida junto com as fichas', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const w = await abrir(c, 0), r = await w.garantirRaiz(c), cb = [{ value: 50 * COIN, type: r.tipo, addr: fromHex(r.addr) }]; assert.equal((await minerar(c, { cb })).status, 'aceito'); await vazios(c, 14);
  const m = mercado(w, c), antes = total(w, c); await m.arena(); assert.equal(await m.preparar(), 1); assert.equal(c.mempool.size, 1, 'um pagamento só'); await bloco(c); await vazios(c, 12); assert.equal(total(w, c), antes - TAXA, 'só a taxa sai do saldo');
  const moedas = w.coins(c).spendable.map((u) => u.value).filter((v) => v > 5 * FICHA); assert.equal(moedas.length, 8); assert.ok(Math.max(...moedas) - Math.min(...moedas) <= 1); assert.equal((await m.arena()).fichas, FICHAS);
  const livre = w.balance(c).spendable, eu = `${r.tipo}:${r.addr}`, p = await assinarJogada(w, c, m.donos, eu, '11'.repeat(32), TAXA, { valor: 6 * COIN, para: `3:${'ab'.repeat(32)}` }); assert.equal((await c.addTx(p.bytes)).status, 'aceita'); const preso = livre - w.balance(c).spendable - 6 * COIN; assert.ok(preso < COIN / 2, `preso ${preso / COIN} BLUN`);
  await bloco(c); await vazios(c, 12); const tudo = w.balance(c).spendable, sai = await w.pay(c, (await chave(912)).addr, tudo - TAXA, TAXA); assert.equal((await c.addTx(sai.bytes)).status, 'aceita', 'o saldo inteiro ainda sai num envio comum'); await bloco(c); assert.equal(w.balance(c).spendable, 0);
});
await t('dividir não estraga saldo pequeno, não repete à toa e não usa a maior moeda', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const w = await abrir(c, 0), r = await w.garantirRaiz(c), eu = { type: r.tipo, addr: fromHex(r.addr) }, faz = async (...v) => { for (const value of v) assert.equal((await minerar(c, { cb: [{ value, ...eu }] })).status, 'aceito'); await vazios(c, 14); }, grandes = () => w.coins(c).spendable.map((u) => u.value).filter((v) => v > 5 * FICHA).sort((a, b) => a - b);
  await faz(1 * COIN); const m = mercado(w, c); await m.arena(); await m.preparar(); await bloco(c); await vazios(c, 12); assert.deepEqual(grandes(), [6e7 - TAXA], 'troco pequeno fica inteiro');
  await faz(12 * COIN, 40 * COIN); const d = await m.atualizar(), q = await separarFichas(w, c, d, { tipo: r.tipo, addr: r.addr }, 5, TAXA); assert.equal((await c.addTx(q.bytes)).status, 'aceita'); assert.ok(grandes().includes(40 * COIN), 'a maior continua livre'); await bloco(c); await vazios(c, 12); assert.equal(grandes().length, 10);
  const n = grandes().length, z = await separarFichas(w, c, await m.atualizar(), { tipo: r.tipo, addr: r.addr }, 5, TAXA); await c.addTx(z.bytes); await bloco(c); await vazios(c, 12); assert.ok(grandes().length <= n, 'com 8 moedas ou mais, não divide de novo');
});
console.log(`\n${ok} testes do duelo com a carteira passaram`);
