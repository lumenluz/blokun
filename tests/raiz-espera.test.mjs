// Endereço Raiz: quem restaura as 17 palavras usa a carteira na hora; os ganhos da pool aparecem depois, em segundo
// plano. Decidido pelo Batista em 24/12/2026 (opção A). Conta certa que a cadeia já prova não é refeita.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { montarRaiz, CONTAS_ERRADAS } from '../src/core/raiz-criar.js';
import { nucleoRaiz } from '../src/core/raiz-nucleo.js';
import { codigoDoTroco, KeyWallet, memoryKeyStore, mestraDoTroco } from '../src/core/keys.js';
import { fromBase64, fromHex, toHex } from '../src/core/bytes.js';
import { wotsLookupAddress } from '../src/core/wots.js';
import { ATIVA_EM, chave, COIN, minerar, moedaSimples, nova, pagar, vazios } from './raiz-util.mjs';

let ok = 0;
const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };
const pausa = () => new Promise((r) => setTimeout(r, 0));
const nucleo = nucleoRaiz(), semente = new Uint8Array(32).fill(7);
/** Contas de mentira, instantâneas; com `real`, a raiz de 1.024 é de verdade e assina. `estraga(parte, vez)` troca o resultado. */
function motor(estraga = () => false, real = false) {
  const vezes = new Map();
  return { comum: 0, pool: 0, fechado: false, fechar() { this.fechado = true; }, async galho(m, corte, parte) {
    await pausa(); const v = vezes.get(parte) ?? 0; vezes.set(parte, v + 1);
    if (corte === 5) this.comum++; else this.pool++; if (corte === 5 && real) return nucleo.galho(m, corte, parte);
    const h = createHash('sha256').update(m).update(`${corte}:${parte}`).digest(); if (estraga(parte, v)) h[3] ^= 1; return new Uint8Array(h);
  } };
}
const carteira = async (ms = [motor(), motor()]) => { const w = new KeyWallet(memoryKeyStore()); w.motoresDeRaiz = () => ms; w.ms = ms; await w.createNew(); return w; };
const so17 = async (w, c, ms = [motor(), motor()]) => { const x = new KeyWallet(memoryKeyStore()); x.motoresDeRaiz = () => ms; x.ms = ms; await x.restore(w.phrase, c); return x; };
const contas = (w) => ({ comum: w.ms.reduce((s, m) => s + m.comum, 0), pool: w.ms.reduce((s, m) => s + m.pool, 0) });
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
let k = 0;
const receber = async (c, r, valor = 50 * COIN) => { const m = await moedaSimples(c, 700 + k++); await vazios(c, 3); aceito(await minerar(c, { txs: [(await pagar([m], [{ value: valor, type: r.tipo, addr: fromHex(r.addr) }, ...(valor < 50 * COIN ? [{ value: 50 * COIN - valor, addr: (await chave(800 + k)).addr }] : [])])).bytes] })); };
const minera = async (c, r) => aceito(await minerar(c, { cb: [{ value: 50 * COIN, type: 5, addr: r.addr }] }));
const saldo = (w, c) => { const b = w.balance(c); return b.total ?? b.spendable + (b.pending ?? 0) + (b.immature ?? 0); };
const mesmas = (w) => (w.state.raizes ?? []).map((r) => `${r.tipo}:${r.conta}:${r.addr}`).sort();

await t('raiz provada pela cadeia: uma passada só; não provada: conferida por outro motor', async () => {
  const certo = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(), motor()] });
  for (const [prova, vezes] of [[(a) => a === certo.addr, 1024], [() => false, 2048]]) { const ms = [motor(), motor()]; assert.deepEqual(await montarRaiz({ semente, tipo: 5, conta: 0, executores: ms, provar: prova }), certo); assert.equal(ms[0].pool + ms[1].pool, vezes); assert.ok(ms.every((m) => m.fechado)); }
});

await t('conta errada na primeira passada: não esconde a raiz que recebeu; aparelho ruim não conclui que ela não existe', async () => {
  const certo = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(), motor()] });
  for (const parte of [0, 511, 1023]) { let n = 0; const erra = (p) => p === parte && n++ === 0; assert.deepEqual(await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(erra), motor(erra)], provar: (a) => a === certo.addr }), certo, `galho ${parte}`); assert.ok(n >= 3); }
  const ruim = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor((p) => p === 17), motor()], provar: (a) => a === certo.addr }).catch((e) => e.message); assert.ok(ruim === CONTAS_ERRADAS || ruim.addr === certo.addr);
  for (let i = 0; i < 5; i++) { const r = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(() => true), motor()], provar: () => false }).catch((e) => e.message); assert.ok(r === CONTAS_ERRADAS || r.addr === certo.addr, 'motor com defeito não confere a si mesmo'); }
});

await t('progresso guardado que ninguém conferiu: um galho errado é achado e refeito', async () => {
  const certo = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(), motor()] }), b = fromBase64(certo.nos), partes = (n) => Array.from({ length: n }, (_, i) => b.slice(32 * i, 32 * i + 32));
  for (const [n, conferidos] of [[600, 0], [1024, 0], [1024, 300]]) { const prontos = partes(n); prontos[400][3] ^= 1; for (const provar of [() => false, (a) => a === certo.addr]) assert.deepEqual(await montarRaiz({ semente, tipo: 5, conta: 0, executores: [motor(), motor()], prontos, conferidos, provar }), certo, `${n}/${conferidos}`); }
  // e a criação comum nunca aproveita o que só foi calculado uma vez
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(); await minera(c, (await (await carteira()).garantirRaizesDaPool(c))[0]); const x = await so17(w, c); x.guardarRaizACada = 0; await assert.rejects(x.recuperarRaizes(c, { onProgress: (p) => { if (p.tipo === 5 && p.fracao > 0.3) throw new Error('fechou'); } }), /fechou/); assert.equal(x.state.raizParcial.conferidos, 0); delete x.state.buscaRaizes; x.ms = [motor(), motor()]; x.motoresDeRaiz = () => x.ms; await x.garantirRaizesDaPool(c); assert.equal(contas(x).pool, 4096);
});

await t('troco de um ganho da pool gasto em outro aparelho: aparece quando a raiz é achada', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(), [a] = await w.garantirRaizesDaPool(c), b = await minera(c, a), cb = c.entries.get(b.entry.hex).txs[0]; await vazios(c, 1);
  const x = await so17(w, c), tx = { version: 2, coinbase: null, inputs: [{ prevTxid: fromHex(cb.txidHex), prevIndex: 0, chave: 32_768 }], outputs: [{ value: 30 * COIN, type: 1, addr: (await chave(860)).addr }, { value: 20 * COIN, type: 1, addr: null }] }, addr = await wotsLookupAddress(await mestraDoTroco(x.master, await codigoDoTroco(tx, 20 * COIN)), 0); tx.outputs[1].addr = addr; c.entries.get(c.tipHex).txs.push({ txidHex: 'ab'.repeat(32), tx });
  await x.recuperarRaizes(c, { etapa: 'comum' }); assert.equal(x.isMine(toHex(addr)), false); await x.recuperarRaizes(c); assert.equal(x.isMine(toHex(addr)), true);
});

await t('nunca minerou: saldo e endereço fixo saem antes de qualquer conta da pool', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const reais = () => [motor(undefined, true), motor(undefined, true)], w = await carteira(reais()), outro = await carteira(), r = await w.garantirRaiz(c); await receber(c, r, 40 * COIN); await vazios(c, 12); const g = await w.pay(c, (await chave(851)).addr, 10 * COIN - 1000, 1000); assert.equal((await c.addTx(g.bytes)).status, 'aceita'); const q = await c.template((await chave(900)).addr); aceito(await minerar(c, { txs: q.txs.slice(1), taxas: q.fees })); await minera(c, (await outro.garantirRaizesDaPool(c))[0]); await vazios(c, 12);
  const x = await so17(w, c, reais()); assert.equal(x.procurandoComum, true); await assert.rejects(x.garantirRaiz(c), /ainda procura/); await x.recuperarRaizes(c, { etapa: 'comum' }); assert.deepEqual([x.procurandoComum, x.procurandoRaizes], [false, true]);
  assert.equal(contas(x).pool, 0); assert.equal(contas(x).comum, 32 * 3, 'uma passada na que recebeu, duas na que não recebeu'); assert.equal(x.balance(c).spendable, 30 * COIN, 'inclui o troco de um envio antigo'); assert.equal((await x.garantirRaiz(c)).addr, r.addr); const p = await x.pay(c, (await chave(850)).addr, 5 * COIN, 1000); assert.equal((await c.addTx(p.bytes)).status, 'aceita');
  await assert.rejects(x.garantirRaizesDaPool(c), /ainda procura/); await x.recuperarRaizes(c); assert.equal(x.procurandoRaizes, false); assert.equal(contas(x).pool, 2048);
});

await t('carteira sem nenhum endereço fixo usado: ganha o dela na hora, o mesmo de sempre', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(), certo = (await w.garantirRaiz(c)).addr; for (const usada of [false, true]) { if (usada) await receber(c, await (await carteira()).garantirRaiz(c)); const x = await so17(w, c); await x.recuperarRaizes(c, { etapa: 'comum' }); const antes = contas(x).comum; assert.equal((await x.garantirRaiz(c)).addr, certo); assert.equal(contas(x).comum - antes, usada ? 0 : 64, 'a que já foi conferida é aproveitada'); }
});

await t('minerou: ganhos da principal e da reserva aparecem um por um; só procura a terceira se ela pode existir', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(), [a, b] = await w.garantirRaizesDaPool(c), nome = (r) => `5:${toHex(r.addr)}`; await minera(c, a); await minera(c, b); await vazios(c, 13);
  const x = await so17(w, c), vistos = []; await x.recuperarRaizes(c, { etapa: 'comum' }); await x.recuperarRaizes(c, { aoAchar: () => vistos.push(x.balance(c).spendable / COIN) }); assert.deepEqual(vistos, [50, 100]); assert.equal(contas(x).pool, 2048, 'uma passada em cada, e a terceira não existe'); assert.deepEqual(mesmas(x), mesmas(w));
  // com a principal perto da metade (folga de 1.008 blocos para trocas de ramo), a terceira é procurada
  for (const [usos, quantas] of [[16_384 - 1_009, 2048], [16_384 - 1_008, 2048 + 2048]]) { c.raizes.set(nome(a), { comum: 0, coinbase: usos }); const y = await so17(w, c); await y.recuperarRaizes(c); assert.equal(contas(y).pool, quantas, `${usos} usos`); }
  c.raizes.set(nome(a), { comum: 0, coinbase: 16_384 }); const tres = await w.garantirRaizesDaPool(c); assert.equal(tres.length, 3); await minera(c, tres[2]); await vazios(c, 13); c.raizes.set(nome(a), { comum: 0, coinbase: 16_384 }); const z = await so17(w, c); await z.recuperarRaizes(c); assert.equal(z.balance(c).spendable, 150 * COIN);
});

await t('fechar em qualquer ponto: retoma sem perder raiz nem conta, na passada e na conferência', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(), [a] = await w.garantirRaizesDaPool(c); await receber(c, await w.garantirRaiz(c)); await minera(c, a); await vazios(c, 13); const inteira = await so17(w, c); await inteira.recuperarRaizes(c); const total = contas(inteira).pool;
  for (const passo of [0.1, 0.45, 0.55, 0.9]) for (const conta of [0, 1]) {
    const loja = memoryKeyStore(), x = new KeyWallet(loja); x.motoresDeRaiz = () => [motor(), motor()]; x.guardarRaizACada = 0; await x.restore(w.phrase, c); const r = await x.recuperarRaizes(c, { onProgress: (p) => { if (p.tipo === 5 && p.conta === conta && p.fracao > passo) throw new Error('fechou'); } }).then(() => 'terminou', (e) => e.message); if (r === 'terminou') { assert.equal(conta, 0); assert.ok(passo > 0.4); continue; } assert.match(r, /fechou/);
    const y = new KeyWallet({ load: () => JSON.parse(JSON.stringify(loja.load())), save() {}, clear() {} }), ms = [motor(), motor()]; y.master = x.master; y.motoresDeRaiz = () => ms; y.ms = ms; await y.recuperarRaizes(c); assert.deepEqual(mesmas(y), mesmas(inteira), `${passo}/${conta}`); assert.ok(contas(y).pool < total, `${passo}/${conta} retomou`); assert.equal(y.state.raizParcial, undefined);
  }
});

await t('endereço fixo pago durante a busca da pool: a moeda aparece e a numeração não pula', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(), outro = await carteira(); await minera(c, (await outro.garantirRaizesDaPool(c))[0]); await vazios(c, 1); const x = await so17(w, c); await x.recuperarRaizes(c, { etapa: 'comum' }); const r = await x.garantirRaiz(c); assert.equal(r.conta, 0); await receber(c, r, 20 * COIN); await vazios(c, 12);
  await x.recuperarRaizes(c); assert.equal(x.balance(c).spendable, 20 * COIN); assert.deepEqual((x.state.raizes ?? []).map((q) => [q.tipo, q.conta]).sort(), [[3, 0], [5, 0]]); assert.equal((await x.garantirRaiz(c)).addr, r.addr); const y = await so17(w, c); await y.recuperarRaizes(c); assert.equal(y.balance(c).spendable, 20 * COIN);
});

await t('carteira trocada ou trancada durante a busca da pool: para e não mistura', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const w = await carteira(); await minera(c, (await w.garantirRaizesDaPool(c))[0]); const x = await so17(w, c); await x.recuperarRaizes(c, { etapa: 'comum' }); await assert.rejects(x.recuperarRaizes(c, { onProgress: ({ fracao }) => { if (fracao > 0.2) x.master = null; } }), /sessão|trancada/); assert.equal((x.state.raizes ?? []).filter((r) => r.tipo === 5).length, 0); assert.ok(x.ms.every((m) => m.fechado));
});
console.log(`\n${ok} testes da espera de quem restaura passaram`);
