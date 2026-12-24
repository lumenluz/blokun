// As falhas que já derrubaram outras moedas, refeitas contra a Blokun, com os formatos de hoje e os do Endereço Raiz.
// Cada caso cita o episódio. Rode com: node tests/ataques-historicos.test.mjs
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeBlock, encodeBlock, merkleRoot } from '../src/core/block.js';
import { decodeTx, encodeTx } from '../src/core/tx.js';
import { blockReward } from '../src/core/params.js';
import { toHex } from '../src/core/bytes.js';
import { ATIVA_EM, bloco, chave, COIN, destravar, devolver, gastarRaiz, minerar, moedaSimples, moedasDaRaiz, NET, nova, pagar, saidaRaiz, segundoDeposito, soma, vazios } from './raiz-util.mjs';

let feitos = 0;
const t = async (nome, fn) => { const t0 = performance.now(); await fn(); feitos++; console.log(`  ✓ ${nome} (${(performance.now() - t0).toFixed(0)} ms)`); };
const recusado = (r, m) => { assert.equal(r.status, 'inválido', 'devia recusar'); assert.match(r.reason, m); };
const aceito = (r) => { assert.equal(r.status, 'aceito', `${r.status} ${r.reason ?? ''}`); return r; };
const simples = async (i, value) => ({ value, addr: (await chave(i)).addr });
const retrato = (c) => [c.tipHex, c.mined, soma(c), [...c.utxo.keys()].sort().join(), [...c.mempool.keys()].sort().join(), JSON.stringify([...c.raizes])].join('|');
const semMudar = async (c, fn) => { const a = retrato(c); await fn(); assert.equal(retrato(c), a, 'a cadeia não muda'); };
const R = await criarRaiz(new Uint8Array(32).fill(21), 3), LOJA = await criarRaiz(new Uint8Array(32).fill(22), 3), kLoja = `3:${toHex(LOJA.endereco)}`;
const base = async (n = 3, de = 400) => { const c = await nova(); await vazios(c, ATIVA_EM - 1); const ms = []; for (let i = 0; i < n; i++) ms.push(await moedaSimples(c, de + i)); await vazios(c, 3); return { c, ms }; };

await t('Bitcoin, 2010: 184 bilhões criados com valores que estouram a soma', async () => {
  const { c, ms: [m] } = await base(1);
  const max = Number.MAX_SAFE_INTEGER; for (let i = 500; i < 505; i++) await chave(i);
  for (const valores of [[max, max], [NET.maxSupply, NET.maxSupply], [50 * COIN + 1], Array(255).fill(NET.maxSupply)]) {
    const saidas = await Promise.all(valores.map((v, i) => simples(500 + (i % 5), v))), p = await pagar([m], saidas);
    await semMudar(c, async () => { recusado(await minerar(c, { txs: [p.bytes] }), /fora do limite|do nada/); assert.equal((await c.addTx(p.bytes)).status, 'inválida'); });
  }
  const p = await pagar([m], [await simples(500, 1)]), b = p.bytes.slice(); b.fill(0xff, b.length - 41, b.length - 33); // u64 máximo
  assert.throws(() => decodeTx(b), /grande demais/);
  recusado(await minerar(c, { cb: [await simples(501, max), await simples(502, max)] }), /recompensa maior/);
});

await t('Bitcoin, 2018: a mesma moeda duas vezes no mesmo pagamento', async () => {
  const { c, ms: [m, n] } = await base(2);
  for (const p of [await pagar([m, m], [await simples(510, 100 * COIN)]), await pagar([m, n, m], [await simples(510, 150 * COIN)]), await gastarRaiz([m, m], [await simples(510, 100 * COIN)])])
    await semMudar(c, async () => { recusado(await minerar(c, { txs: [p.bytes] }), /já gasta/); assert.match((await c.addTx(p.bytes)).reason, /repetida/); });
  const a = await pagar([m], [await simples(511, 50 * COIN)]), b = await pagar([m], [await simples(512, 50 * COIN)]);
  await semMudar(c, async () => recusado(await minerar(c, { txs: [a.bytes, b.bytes] }), /já gasta/));
});

await t('Bitcoin, 2012: bloco com pagamento repetido e a mesma raiz não derruba o bloco verdadeiro', async () => {
  const { c, ms } = await base(2);
  const txs = []; for (const [i, m] of ms.entries()) txs.push((await pagar([m], [await simples(520 + i, 50 * COIN)])).bytes);
  const H = await bloco(c, { txs }), b = decodeBlock(H.bytes, { raiz: true }), lista = b.txs.map((x) => x.bytes);
  const falso = encodeBlock(b.header, [...lista, lista[2]]);
  await semMudar(c, async () => recusado(await c.addBlock(falso), /repetida/)); aceito(await c.addBlock(H.bytes));
});

await t('mesmo cabeçalho, assinatura estragada: chega antes, com ou sem o pai, e o bloco verdadeiro ainda entra', async () => {
  for (const orfao of [false, true]) {
    const { c, ms: [m] } = await base(1), d = await nova(); for (const h of c.best.slice(1)) aceito(await d.addBlock(c.entries.get(h).bytes));
    const pai = await bloco(c); aceito(await c.addBlock(pai.bytes));
    const H = await bloco(c, { txs: [(await pagar([m], [await simples(530, 50 * COIN)])).bytes] }), b = decodeBlock(H.bytes, { raiz: true }), ruim = b.txs[1].bytes.slice(); ruim[100] ^= 1;
    const falso = encodeBlock(b.header, [b.txs[0].bytes, ruim]);
    if (orfao) { assert.equal((await d.addBlock(falso)).status, 'órfão'); aceito(await d.addBlock(pai.bytes)); } else { aceito(await d.addBlock(pai.bytes)); recusado(await d.addBlock(falso), /assinatura/); }
    aceito(await d.addBlock(H.bytes)); aceito(await c.addBlock(H.bytes)); assert.equal(d.tipHex, c.tipHex);
  }
});

await t('Bitcoin, 2010 e 2012 (BIP 30 e 34): recompensa com o mesmo número de outra não apaga moedas', async () => {
  const { c } = await base(1), e = c.tip, cb = e.txs[0].bytes, H = await bloco(c), h = decodeBlock(H.bytes, { raiz: true });
  const header = { ...h.header, merkle: await merkleRoot([e.txs[0].txid]) };
  let r; for (let n = 0; n < 400; n++) { header.nonce = new Uint8Array(8); header.nonce[7] = n & 255; header.nonce[6] = n >> 8; r = await c.addBlock(encodeBlock(header, [cb])); if (!/prova de trabalho/.test(r.reason)) break; }
  recusado(r, /altura errada/);
});

await t('Mt. Gox, 2014: ninguém muda o número de um pagamento sem a chave', async () => {
  const { c, ms: [m, n] } = await base(2), p = await pagar([m], [await simples(540, 50 * COIN)]), q = await gastarRaiz([n], [saidaRaiz(R, 50 * COIN)]);
  for (const x of [p, q]) for (let i = 0; i < x.bytes.length; i += 7) {
    const b = x.bytes.slice(); b[i] ^= 1 << (i % 8);
    const r = await c.addTx(b); assert.notEqual(r.status, 'aceita', `byte ${i}`);
  }
  assert.equal(c.mempool.size, 0); assert.equal((await c.addTx(p.bytes)).status, 'aceita'); assert.equal((await c.addTx(q.bytes)).status, 'aceita');
});

await t('recompensa: nem 1 kostab a mais, nem gasto antes da hora, mesmo depois de a cadeia mudar de ramo', async () => {
  const { c } = await base(1), k = await chave(550), premio = blockReward(c.height + 1, NET);
  recusado(await minerar(c, { cb: [{ value: premio + 1, addr: k.addr }] }), /recompensa maior/);
  recusado(await minerar(c, { cb: [{ value: premio, addr: k.addr }, { value: 1, addr: k.addr }] }), /recompensa maior/);
  const raiz = c.tip, r = aceito(await minerar(c, { cb: [{ value: premio, addr: k.addr }] })), p = await pagar([{ txid: r.cbId, idx: 0, k }], [await simples(551, premio)]);
  recusado(await minerar(c, { txs: [p.bytes] }), /amadurecimento/); await vazios(c, 2); aceito(await minerar(c, { txs: [p.bytes] }));
  // outro ramo mais comprido, sem aquela recompensa: ela e o gasto dela deixam de existir
  let pai = raiz; for (let i = 0; i < 5; i++) pai = aceito(await minerar(c, { pai })).entry;
  assert.equal([...c.utxo.values()].some((u) => u.addrHex === toHex(k.addr) || u.addrHex === toHex(p.tx.outputs[0].addr)), false);
  assert.equal(soma(c), c.mined);
});

await t('bifurcação sem proteção (Ethereum Classic e Bitcoin Cash): bloco de outra rede não entra', async () => {
  const c = await nova(), outra = await nova({ ...NET, genesisTime: NET.genesisTime + 1 }); const b = await bloco(outra);
  const r = await c.addBlock(b.bytes); assert.notEqual(r.status, 'aceito'); assert.equal(c.height, 0);
});

await t('leitura: 60.000 pagamentos e blocos estragados ao acaso; o que é lido volta idêntico, e nada trava', async () => {
  const { c, ms: [a, b, d] } = await base(3), devolucao = { type: 1, addr: (await chave(560)).addr };
  aceito(await minerar(c, { txs: [(await gastarRaiz([a], [saidaRaiz(R, 20 * COIN), saidaRaiz(R, 30 * COIN)])).bytes] })); await vazios(c, 12);
  const moedas = moedasDaRaiz(c, R), T = await gastarRaiz([b], [saidaRaiz(LOJA, 5 * COIN)], { devolucao }), V2 = await gastarRaiz(moedas, [await simples(561, 50 * COIN)], { multi: true, devolucao });
  c.raizes.set(kLoja, { comum: 512, coinbase: 0 });
  const orfa = await gastarRaiz([moedas[0]], [saidaRaiz(LOJA, 5 * COIN)]);
  const amostras = [(await pagar([d], [await simples(562, 50 * COIN)])).bytes, T.bytes, V2.bytes, (await destravar(moedas[0], orfa)).bytes, (await devolver(T, [b])).bytes, (await segundoDeposito(T, 0, [d])).bytes];
  const B = (await bloco(c, { txs: amostras.slice(0, 1) })).bytes;
  let s = 12345; const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  let lidos = 0, pior = 0;
  for (let i = 0; i < 60_000; i++) {
    const deBloco = i % 7 === 0, m = deBloco ? B : amostras[i % amostras.length]; let x = m.slice();
    for (let k = 1 + rnd(3); k > 0; k--) { const o = rnd(5); const pos = rnd(4) ? rnd(Math.min(x.length, 200)) : rnd(x.length);
      if (o === 0) x = x.slice(0, pos); else if (o === 1) x[pos] = 255; else if (o === 2) x[pos] ^= 1 << rnd(8); else if (o === 3) x[pos] = 0; else { const y = new Uint8Array(x.length + 1); y.set(x.slice(0, pos)); y.set(x.slice(pos), pos + 1); x = y; }
      if (!x.length) x = new Uint8Array(1); }
    const t0 = performance.now();
    try {
      if (deBloco) { const l = decodeBlock(x, { raiz: true }); assert.deepEqual(encodeBlock(l.header, l.txs.map((z) => z.bytes)), x); }
      else { const l = decodeTx(x, 0, { raiz: true }); assert.equal(toHex(encodeTx(l.tx)), toHex(x.slice(0, l.off)), `amostra ${i % amostras.length}: duas escritas para o mesmo conteúdo`); }
      lidos++;
    } catch (e) { if (e.name === 'AssertionError' || !(e instanceof Error) || /undefined|not a function|allocation|Invalid/i.test(e.message)) throw e; }
    pior = Math.max(pior, performance.now() - t0);
  }
  assert.ok(pior < 250, `uma leitura levou ${pior.toFixed(0)} ms`); console.log(`    ${lidos} ainda eram legíveis; a leitura mais lenta levou ${pior.toFixed(1)} ms`);
});
console.log(`\n${feitos} ataques refeitos · 0 falhas`);
