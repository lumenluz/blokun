// O bloco verdadeiro continua valendo quando alguém espalha antes uma cópia dele com outra prova (destravamento,
// devolução e segundo depósito)? É a falha do Bitcoin de 2012 (CVE-2012-2459): o mesmo hash com outro conteúdo fazia o
// nó marcar o hash como inválido e recusar para sempre o bloco bom. Rode com: node tests/raiz-prova-trocada.test.mjs
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeBlock, encodeBlock } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';
import { ATIVA_EM, bloco, chave, COIN, destravar, devolver, gastarRaiz, minerar, moedaSimples, moedasDaRaiz, nova, saidaRaiz, segundoDeposito, vazios } from './raiz-util.mjs';

let ok = 0; const falhas = [];
const t = async (nome, fn) => { try { await fn(); ok++; console.log(`  ✓ ${nome}`); } catch (e) { falhas.push(nome); console.log(`  ✗ ${nome}\n    ${e.message.split('\n')[0]}`); } };
const LOJA = await criarRaiz(new Uint8Array(32).fill(5), 3), kLoja = `3:${toHex(LOJA.endereco)}`;
const simples = async (i, value) => ({ value, addr: (await chave(i)).addr });
const para = async (i) => ({ type: 1, addr: (await chave(i)).addr });

/** Troca o conteúdo da segunda transação, mantendo o cabeçalho: vale se o hash e a raiz das transações são os mesmos. */
const trocar = (bytes, outra) => { const b = decodeBlock(bytes, { raiz: true }); return encodeBlock(b.header, [b.txs[0].bytes, outra]); };
async function envenenar(c, boa, falsa) {
  const H = await bloco(c, { txs: [boa] }), copia = trocar(H.bytes, falsa), r = await c.addBlock(copia);
  assert.equal(r.status, 'inválido', 'a cópia não pode entrar');
  const v = await c.addBlock(H.bytes); assert.equal(v.status, 'aceito', `o bloco verdadeiro foi recusado: ${v.status} ${v.reason ?? ''}`);
  assert.equal(c.tipHex, v.hex);
}

await t('devolução: a cópia usa um pagamento ainda vivo assinado pelas mesmas chaves', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const ms = [await moedaSimples(c, 300), await moedaSimples(c, 301)]; await vazios(c, 3);
  const devolucao = await para(310), morto = await gastarRaiz(ms, [saidaRaiz(LOJA, 20 * COIN)], { devolucao }), vivo = await gastarRaiz(ms, [await simples(311, 20 * COIN)], { devolucao });
  c.raizes.set(kLoja, { comum: 512, coinbase: 0 });
  await envenenar(c, (await devolver(morto, ms)).bytes, (await devolver(vivo, ms)).bytes);
});
await t('destravamento: a cópia usa um pagamento ainda vivo da mesma chave', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const R = await criarRaiz(new Uint8Array(32).fill(9), 3), m = await moedaSimples(c, 320); await vazios(c, 3);
  assert.equal((await minerar(c, { txs: [(await gastarRaiz([m], [saidaRaiz(R, 50 * COIN)])).bytes] })).status, 'aceito'); await vazios(c, 12);
  const [moeda] = moedasDaRaiz(c, R), morto = await gastarRaiz([moeda], [saidaRaiz(LOJA, 20 * COIN)]), vivo = await gastarRaiz([moeda], [await simples(321, 20 * COIN)]);
  c.raizes.set(kLoja, { comum: 512, coinbase: 0 });
  await envenenar(c, (await destravar(moeda, morto)).bytes, (await destravar(moeda, vivo)).bytes);
});
await t('segundo depósito: a cópia usa outro pagamento da mesma chave, com outra devolução', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const k = 330, m = await moedaSimples(c, k), n = await moedaSimples(c, k); await vazios(c, 3);
  const a = await gastarRaiz([m], [await simples(331, 50 * COIN)], { devolucao: await para(332) }), b = await gastarRaiz([m], [await simples(331, 50 * COIN)], { devolucao: await para(333) });
  const boa = await segundoDeposito(a, 0, [n]), falsa = await segundoDeposito(b, 0, [n], (x) => { x.outputs = boa.tx.outputs; });
  await envenenar(c, boa.bytes, falsa.bytes);
});
console.log(`\n${ok} testes · ${falhas.length} falhas`); process.exit(falhas.length ? 1 : 0);
