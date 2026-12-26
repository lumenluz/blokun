// Transparência com o Endereço Raiz: cada endereço com o tipo certo, as transações de recuperação explicadas pelo que
// são, quantos pagamentos um endereço fixo já recebeu e a contagem da ativação. Tudo lido da cadeia.
import assert from 'node:assert/strict';
import { ativacaoRaiz, usoDoEndereco, lerTransacao, movimentosDoEndereco } from '../src/ui/scan-raiz.js';
import { leadingMiningSignature, scanBlockSignature } from '../src/ui/scan-mining.js';
import { addressToText, lerEndereco } from '../src/core/address.js';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeTx } from '../src/core/tx.js';
import { toHex } from '../src/core/bytes.js';
import { ATIVA_EM, chave, COIN, destravar, devolver, gastarRaiz, minerar, moedaSimples, NET, nova, pagar, saidaRaiz, segundoDeposito, vazios } from './raiz-util.mjs';

let n = 0;
const test = async (nome, fn) => { await fn(); n++; console.log('  ✓ ' + nome); };
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const ler = (b) => decodeTx(b, 0, { raiz: true }).tx;
const raiz = await criarRaiz(new Uint8Array(32).fill(3), 3), fixo = await addressToText(raiz.endereco, 3), hex = toHex(raiz.endereco);
const comum = async (i, value) => ({ value, addr: (await chave(i)).addr });

await test('assinatura do bloco: o sinal da ativação não vira "um minerador só"', async () => {
  const blocos = ['Blokun /raiz1/', 'Blokun', 'Blokun /raiz1/', 'Fulano /raiz1/', 'BlunMiner 1.2 /raiz1/', '/raiz1/'].map((texto, i) => ({ hex: `${i}`, target: 1n << 240n, txs: [{ tx: { coinbase: { extra: new TextEncoder().encode(texto) } } }] }));
  assert.deepEqual(blocos.map(scanBlockSignature), ['Blokun', 'Blokun', 'Blokun', 'Fulano', 'BlunMiner 1.2', '—']); assert.equal(leadingMiningSignature(blocos.slice(0, 3)), undefined);
});

await test('ativação: rede sem a proposta, espera, contagem, travada e ativa', async () => {
  assert.equal(ativacaoRaiz(await nova({ ...NET, raiz: null })), null);
  const c = await nova({ ...NET, raiz: { inicio: 3, janela: 4, limiar: 3 } }), v = () => { const a = ativacaoRaiz(c); return [a.estado, a.sinais, a.vistos, a.ativaEm]; };
  assert.deepEqual(v(), ['antes', 0, 0, null]); await vazios(c, 2); assert.deepEqual(v(), ['contando', 0, 0, null]); await vazios(c, 1); aceito(await minerar(c, { texto: 'x' })); assert.deepEqual(v(), ['contando', 1, 2, null]);
  aceito(await minerar(c, { texto: 'x' })); await vazios(c, 1); assert.deepEqual(v(), ['contando', 0, 0, null], 'janela perdida: começa outra'); await vazios(c, 4); assert.deepEqual(v(), ['travada', 0, 0, 15]); await vazios(c, 4); assert.deepEqual(v(), ['ativa', 0, 0, 15]);
});

await test('pagamento: endereço fixo e comum com o texto certo, um por um, dos dois lados, e a devolução', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const m = await moedaSimples(c, 1), k = await moedaSimples(c, 2); await vazios(c, 3); const p = await pagar([m], [saidaRaiz(raiz, 30 * COIN), { value: 20 * COIN, addr: raiz.endereco }]); aceito(await minerar(c, { txs: [p.bytes] }));
  const r = await lerTransacao(c, ler(p.bytes)); assert.equal(r.tipo, 'pagamento'); assert.equal(r.para[0].texto, fixo); assert.deepEqual(await lerEndereco(r.para[1].texto).then((x) => x.tipo), 1, 'mesmos bytes, outro tipo: outro texto'); assert.notEqual(r.para[1].texto, fixo); assert.equal(r.de[0].texto, await addressToText((await chave(1)).addr)); assert.equal(r.taxa, 0); assert.equal(r.devolucao, null);
  await vazios(c, 12); const g = await gastarRaiz([{ txid: p.id, idx: 0, value: 30 * COIN, raiz, chave: 0 }, k], [await comum(4, 79 * COIN)], { devolucao: { type: 1, addr: (await chave(5)).addr } }), s = await lerTransacao(c, ler(g.bytes));
  assert.equal(s.de[0].texto, fixo); assert.equal(s.de[0].fixo, true); assert.equal(s.assinaturas, 2); assert.equal(s.taxa, COIN); assert.equal(s.devolucao, await addressToText((await chave(5)).addr)); assert.equal(s.original, null);
  const cb = await lerTransacao(c, c.entryAt(1).txs[0].tx); assert.deepEqual([cb.tipo, cb.taxa, cb.assinaturas, cb.de.length], ['recompensa', null, 0, 0]);
});

await test('recuperações: destravamento, devolução e segundo depósito dizem o que são e apontam o pagamento original', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const ms = [await moedaSimples(c, 10), await moedaSimples(c, 11)], o = await moedaSimples(c, 12); await vazios(c, 3); const T = await gastarRaiz(ms, [await comum(20, 100 * COIN)], { devolucao: { type: 1, addr: (await chave(21)).addr } });
  const V4 = await lerTransacao(c, ler((await devolver(T, ms)).bytes)); assert.deepEqual([V4.tipo, V4.original, V4.assinaturas, V4.de.length, V4.taxa], ['devolucao', T.id, 2, 2, 1_000_000]);
  const e = await pagar([o], [{ value: 10 * COIN, addr: (await chave(10)).addr }, { value: 5 * COIN, addr: (await chave(10)).addr }, await comum(22, 35 * COIN)]); aceito(await minerar(c, { txs: [e.bytes] }));
  const V5 = await lerTransacao(c, ler((await segundoDeposito(T, 0, [{ txid: e.id, idx: 0, value: 10 * COIN }, { txid: e.id, idx: 1, value: 5 * COIN }])).bytes)); assert.deepEqual([V5.tipo, V5.original, V5.assinaturas, V5.de.length], ['segundo-deposito', T.id, 1, 2], 'uma assinatura para as duas moedas');
  const d = await pagar([{ ...(await (async () => { const x = await moedaSimples(c, 13); await vazios(c, 3); return x; })()) }], [saidaRaiz(raiz, 50 * COIN)]); aceito(await minerar(c, { txs: [d.bytes] })); const u = { txid: d.id, idx: 0, value: 50 * COIN, raiz, chave: 0 }, orfa = await gastarRaiz([{ ...u, txid: '77'.repeat(32) }], [await comum(23, COIN)]);
  const V3 = await lerTransacao(c, ler((await destravar(u, orfa)).bytes)); assert.deepEqual([V3.tipo, V3.original, V3.assinaturas, V3.de[0].texto, V3.para[0].texto, V3.taxa], ['destravamento', orfa.id, 1, fixo, fixo, 500_000]);
});

await test('uso do endereço fixo: contagem, metade da mineração à parte, cheio; endereço comum não tem contagem', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); assert.deepEqual(usoDoEndereco(c, 3, hex), { recebidos: 0, cabem: 512, minerados: 0, cabemMinerados: 512, cheio: false }); aceito(await minerar(c, { cb: [saidaRaiz(raiz, 50 * COIN)] })); const m = await moedaSimples(c, 30); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(raiz, 20 * COIN), saidaRaiz(raiz, 30 * COIN)])).bytes] })); assert.deepEqual(usoDoEndereco(c, 3, hex), { recebidos: 2, cabem: 512, minerados: 1, cabemMinerados: 512, cheio: false }); c.raizes.set(`3:${hex}`, { comum: 512, coinbase: 1 }); assert.equal(usoDoEndereco(c, 3, hex).cheio, true); assert.equal(usoDoEndereco(c, 1, hex), null); assert.equal(usoDoEndereco(c, 5, hex).cabem, 32_768);
});

await test('movimentos: só do tipo certo; destravamento não aparece como saída; saldo separado por tipo', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const m = await moedaSimples(c, 40), k = await moedaSimples(c, 41); await vazios(c, 3); aceito(await minerar(c, { txs: [(await pagar([m], [{ value: 50 * COIN, addr: raiz.endereco }])).bytes] })); const p = await pagar([k], [saidaRaiz(raiz, 50 * COIN)]); aceito(await minerar(c, { txs: [p.bytes] }));
  await vazios(c, 12); const u = { txid: p.id, idx: 0, value: 50 * COIN, raiz, chave: 0 }, orfa = await gastarRaiz([{ ...u, txid: '78'.repeat(32) }], [await comum(42, COIN)]); aceito(await minerar(c, { txs: [(await destravar(u, orfa)).bytes] }));
  const f = movimentosDoEndereco(c, 3, hex), um = movimentosDoEndereco(c, 1, hex); assert.deepEqual([f.saldo, f.moedas, f.lista.map((x) => x.tipo)], [50 * COIN - 500_000, 1, ['destravamento', 'entrada']]); assert.deepEqual([um.saldo, um.moedas, um.lista.map((x) => x.tipo)], [50 * COIN, 1, ['entrada']]);
});
console.log(`\n${n} testes do explorador com o Endereço Raiz passaram`);
