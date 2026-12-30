// Endereço Raiz · parte 2: as regras no consenso (docs/ENDERECO-RAIZ.md, seções 3 a 9).
// A rede oficial só ativa pela contagem, a partir do bloco 3.200. Aqui a regra liga numa rede de teste.
// Rode com: node tests/raiz-cadeia.test.mjs (sorteio grande: RAIZ_SEMENTES=40)
import assert from 'node:assert/strict';
import { criarRaiz, multiprova, estadoAtivacao, MATURIDADE_RAIZ, SINAL_RAIZ } from '../src/core/raiz.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { decodeBlock, encodeBlock } from '../src/core/block.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { COIN, NET, ATIVA_EM, nova, chave, bloco, minerar, vazios, moedaSimples, pagar, gastarRaiz, destravar, saidaRaiz, moedasDaRaiz, resumo, soma } from './raiz-util.mjs';

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }
const semente = (s) => new TextEncoder().encode(s.padEnd(32, '.'));
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const recusado = (r, motivo) => { assert.equal(r.status, 'inválido', `esperava recusa: ${motivo}`); assert.match(r.reason, motivo); return r; };
const R = await criarRaiz(semente('raiz-consenso'), 3), OUTRA = await criarRaiz(semente('raiz-consenso-2'), 3);
const simples = async (i, value) => ({ value, addr: (await chave(i)).addr });
/** Cadeia com a regra ativa e a ponta na altura pedida. */
async function ativa() { const c = await nova(); await vazios(c, ATIVA_EM - 1); return c; }

await test('rede oficial com a contagem no bloco 3.200; sem a proposta, tipos e versões novas recusados na leitura', async () => {
  assert.deepEqual({ ...NETWORKS.principal.raiz }, { inicio: 3200, janela: 144, limiar: 130 }); assert.equal(NETWORKS.teste.raiz, null);
  const c = await nova({ ...NET, raiz: null });
  await vazios(c, 12);
  recusado(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }), /Tipo de endereço desconhecido/);
  const m = await moedaSimples(c, 1); await vazios(c, 3);
  const v2 = await gastarRaiz([m], [await simples(2, 50 * COIN)]);
  recusado(await minerar(c, { txs: [v2.bytes] }), /Versão de transação desconhecida/);
  assert.equal((await c.addTx(v2.bytes)).status, 'inválida');
  assert.throws(() => decodeTx(v2.bytes, 0, { raiz: false }), /Versão de transação desconhecida/); assert.equal(decodeTx(v2.bytes).tx.version, 2, 'a rede oficial já lê o formato; aceitar depende da ativação');
});

await test('ativação: recusa até o bloco anterior, aceita na altura certa, e concorda com a função de referência', async () => {
  const c = await nova();
  await vazios(c, ATIVA_EM - 2);
  recusado(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }), /ainda não está ativo/);
  await vazios(c, 1);
  aceito(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }));
  // sinal em ramos: cada cadeia sorteada confere com estadoAtivacao
  for (let s = 0; s < 6; s++) {
    const d = await nova({ ...NET, raiz: { inicio: 3, janela: 5, limiar: 4 } }), textos = [];
    for (let h = 1; h <= 32; h++) {
      const texto = (h * 7919 + s * 104729) % 10 < 5 + (s % 4) ? SINAL_RAIZ : 'BlunMiner';
      textos[h] = texto; aceito(await minerar(d, { texto }));
      const ref = estadoAtivacao((x) => textos[x], h + 1, d.net.raiz);
      assert.equal(d.estadoRaiz().estado, ref.estado, `semente ${s}, altura ${h}`);
      assert.equal(d.estadoRaiz().ativaEm, ref.ativaEm);
    }
  }
});

await test('filas: pagamentos comuns 0, 1, 2…; coinbase a partir da metade; uma saída por raiz em cada coinbase', async () => {
  const c = await ativa();
  const m = await moedaSimples(c, 10); await vazios(c, 3);
  const t = await pagar([m], [saidaRaiz(R, 1 * COIN), saidaRaiz(OUTRA, 2 * COIN), saidaRaiz(R, 47 * COIN)]);
  aceito(await minerar(c, { txs: [t.bytes], cb: [saidaRaiz(R, 50 * COIN)] }));
  assert.deepEqual(moedasDaRaiz(c, R).map((x) => [x.chave, x.value / COIN]), [[0, 1], [1, 47], [512, 50]]);
  assert.deepEqual(moedasDaRaiz(c, OUTRA).map((x) => x.chave), [0]);
  recusado(await minerar(c, { cb: [saidaRaiz(R, 25 * COIN), saidaRaiz(R, 25 * COIN)] }), /duas saídas para a mesma raiz na coinbase/);
  aceito(await minerar(c, { cb: [saidaRaiz(R, 25 * COIN), saidaRaiz(OUTRA, 25 * COIN)] }));
  assert.deepEqual(moedasDaRaiz(c, OUTRA).map((x) => x.chave), [0, 512]);
  recusado(await minerar(c, { cb: [saidaRaiz(R, 0)] }), /sem valor/);
});

await test('gasto: maturidade exata de 12, caminho, multiprova com o mesmo txid, e entrada de tipo 1 na mesma transação', async () => {
  const c = await ativa();
  const m = await moedaSimples(c, 20), avulsa = await moedaSimples(c, 21); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(R, 20 * COIN), saidaRaiz(R, 30 * COIN)])).bytes] }));
  const alvo = c.height, moedas = moedasDaRaiz(c, R);
  const t = await gastarRaiz([...moedas, avulsa], [await simples(22, 100 * COIN)]);
  const mp = await gastarRaiz([...moedas, avulsa], [await simples(22, 100 * COIN)], { multi: true });
  assert.equal(t.id, mp.id, 'caminho ou multiprova: mesmo txid'); assert.ok(mp.bytes.length < t.bytes.length);
  await vazios(c, MATURIDADE_RAIZ - 2);
  assert.equal(c.height + 1 - alvo, 11);
  recusado(await minerar(c, { txs: [t.bytes] }), /ainda imatura/);
  await vazios(c, 1);
  const antes = soma(c), ponta = c.tip;
  aceito(await minerar(c, { txs: [t.bytes] }));
  assert.equal(moedasDaRaiz(c, R).length, 0); assert.equal(soma(c), antes + 50 * COIN);
  aceito(await minerar(c, { pai: ponta, txs: [mp.bytes] })); // outro ramo, com a multiprova
});

await test('gasto: toda adulteração é recusada', async () => {
  const c = await ativa();
  const m = await moedaSimples(c, 30), n = await moedaSimples(c, 31); await vazios(c, 3);
  aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(R, 20 * COIN), saidaRaiz(R, 30 * COIN)])).bytes] }));
  await vazios(c, 12);
  const [a, b] = moedasDaRaiz(c, R), dest = [await simples(32, 49 * COIN)];
  const tenta = async (motivo, gastos, op) => recusado(await minerar(c, { txs: [(await gastarRaiz(gastos, dest, op)).bytes] }), motivo);
  await tenta(/assinatura inválida/, [a, b], { mexer: (t) => { t.inputs[0].sigs[0][100] ^= 1; } });
  await tenta(/assinatura inválida/, [a, b], { mexer: (t) => { t.inputs[1].nos[3] = new Uint8Array(32); } });
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.grupos[0].nos.push(new Uint8Array(32)); } });
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.grupos[0].nos.pop(); } });
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.grupos = []; } });
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.grupos.push({ ...t.grupos[0] }); } });
  await tenta(/multiprova/, [a, b], { mexer: (t) => { t.grupos.push({ tipo: 3, addr: R.endereco, nos: multiprova(R, [0]) }); } });
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.grupos.push({ tipo: 3, addr: OUTRA.endereco, nos: [] }); } });
  // caminho e multiprova da mesma raiz na mesma transação
  await tenta(/multiprova/, [a, b], { multi: true, mexer: (t) => { t.inputs[0].nos = R.caminho(a.chave); t.grupos[0].nos = multiprova(R, [b.chave]); } });
  // chave certa da raiz, mas não a que a cadeia deu à moeda
  await tenta(/chave .* não é a da moeda/, [{ ...a, chave: 7 }, b]);
  // moeda simples apresentada como raiz, e moeda de raiz apresentada como simples
  await tenta(/tipo de entrada/, [{ ...n, raiz: R, chave: 0 }]);
  const falsaV1 = await pagar([{ ...a, k: await chave(31) }], [await simples(32, 1 * COIN)]);
  recusado(await minerar(c, { txs: [falsaV1.bytes] }), /tipo de entrada/);
  // a mesma moeda duas vezes na transação
  recusado(await minerar(c, { txs: [(await gastarRaiz([a, a], dest)).bytes] }), /inexistente ou já gasta/);
  assert.throws(() => encodeTx({ version: 2, inputs: [{ prevTxid: new Uint8Array(32), prevIndex: 0, chave: 0, nos: [new Uint8Array(33)], sigs: [new Uint8Array(1120)] }], outputs: dest, grupos: [] }), /32 bytes/);
  aceito(await minerar(c, { txs: [(await gastarRaiz([a, b], dest)).bytes] })); // a certa passa
});

await test('fila cheia: a 513ª saída é recusada; quem monta o bloco adia, e a coinbase continua recebendo', async () => {
  const c = await ativa();
  const ms = []; for (let i = 40; i < 45; i++) ms.push(await moedaSimples(c, i)); await vazios(c, 3);
  const lote = async (m, q) => pagar([m], Array.from({ length: q }, () => saidaRaiz(R, COIN / 100)).concat(q < 255 ? [{ value: m.value - q * COIN / 100, addr: (await chave(99)).addr }] : []));
  const a = await lote(ms[0], 254), b = await lote(ms[1], 254), d = await lote(ms[2], 5), e = await lote(ms[3], 4);
  recusado(await minerar(c, { txs: [a.bytes, b.bytes, d.bytes] }), /raiz cheia/);
  for (const t of [a, b, d, e]) assert.equal((await c.addTx(t.bytes)).status, 'aceita');
  const tpl = await c.template((await chave(98)).addr);
  const ids = await Promise.all(tpl.txs.slice(1).map(async (x) => toHex(await txidOf(decodeTx(x, 0, { raiz: true }).tx))));
  assert.equal(ids.length, 3, 'uma transação fica para depois');
  aceito(await minerar(c, { txs: tpl.txs.slice(1), taxas: 0 }));
  await minerar(c, {}); // a fila comum só enche; a da coinbase não muda
  if (ids.includes(e.id)) recusado(await minerar(c, { txs: [d.bytes] }), /raiz cheia/);
  aceito(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }));
  assert.equal(moedasDaRaiz(c, R).at(-1).chave, 512);
  c.raizes.set(`3:${toHex(R.endereco)}`, { comum: 512, coinbase: 512 });
  recusado(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }), /raiz cheia/);
  assert.match((await c.addTx((await lote(ms[4], 1)).bytes)).reason, /raiz cheia/);
});

/** Reorganização funda: no ramo A a chave 0 gasta 1 BLUN; no ramo B a mesma chave guarda 50 BLUN. */
async function reorganizacaoFunda(c, base, { multi = false } = {}) {
  const pequena = await moedaSimples(c, base), grande = await moedaSimples(c, base + 1); await vazios(c, 3);
  const tP = await pagar([pequena], [saidaRaiz(R, 1 * COIN), await simples(base + 2, 49 * COIN)]);
  const tG = await pagar([grande], [saidaRaiz(R, 50 * COIN)]);
  const desvio = c.tip;
  aceito(await minerar(c, { txs: [tP.bytes] })); aceito(await minerar(c, { txs: [tG.bytes] })); await vazios(c, 12);
  const [zero] = moedasDaRaiz(c, R); assert.equal(zero.value, 1 * COIN);
  const orfa = await gastarRaiz([zero], [await simples(base + 3, 1 * COIN)], { multi });
  aceito(await minerar(c, { txs: [orfa.bytes] }));
  let pai = desvio;
  for (const txs of [[tG.bytes], [tP.bytes], ...Array(16).fill([])]) { const r = aceito(await minerar(c, { pai, txs })); pai = r.entry; }
  assert.equal(c.tipHex, pai.hex, 'o ramo B venceu');
  return orfa;
}

await test('destravamento: move a moeda para a próxima chave, menos 0,01%; a taxa fica com quem minera', async () => {
  for (const multi of [false, true]) {
    const c = await ativa(), orfa = await reorganizacaoFunda(c, 100, { multi });
    const [grande, pequena] = moedasDaRaiz(c, R);
    assert.deepEqual([grande.chave, grande.value, pequena.chave], [0, 50 * COIN, 1]);
    const tenta = async (motivo, mexer, moeda = grande) => recusado(await minerar(c, { txs: [(await destravar(moeda, orfa, 0, mexer)).bytes] }), motivo);
    await tenta(/valor do destravamento/, (t) => { t.outputs[0].value -= 1; });
    await tenta(/valor do destravamento/, (t) => { t.outputs[0].value += 1; });
    await tenta(/destino do destravamento/, (t) => { t.outputs[0].addr = OUTRA.endereco; });
    await tenta(/prova/, (t) => { t.inputs[0].prova.sig = t.inputs[0].prova.sig.slice(); t.inputs[0].prova.sig[50] ^= 1; });
    await tenta(/prova/, (t) => { t.inputs[0].prova.nos[0] = new Uint8Array(32); });
    await tenta(/prova/, (t) => { t.inputs[0].prova.gastoIndice ^= 1; });
    await tenta(/não é o que a chave assinou/, null, { ...pequena }); // a assinatura é da chave 0, não da 1
    // a assinatura de um gasto comum desta mesma moeda não serve de prova
    const gasto = await gastarRaiz([grande], [await simples(150, 50 * COIN)]);
    recusado(await minerar(c, { txs: [(await destravar(grande, gasto)).bytes] }), /ainda pode valer/);

    const d = await destravar(grande, orfa), antes = soma(c);
    assert.equal(d.bytes.length, 1589);
    recusado(await minerar(c, { txs: [d.bytes, d.bytes] }), /repetida/);
    const taxa = 50 * COIN / 10_000;
    aceito(await minerar(c, { txs: [d.bytes], taxas: taxa }));
    assert.equal(soma(c), antes + 50 * COIN, 'nada some');
    const novaMoeda = moedasDaRaiz(c, R).find((x) => x.txid === d.id);
    assert.deepEqual([novaMoeda.chave, novaMoeda.value], [2, 50 * COIN - taxa]);
    recusado(await minerar(c, { txs: [d.bytes] }), /inexistente ou já gasta/);
    await vazios(c, 10);
    const fim = await gastarRaiz([novaMoeda], [await simples(151, novaMoeda.value)]);
    recusado(await minerar(c, { txs: [fim.bytes] }), /ainda imatura/);
    await vazios(c, 1);
    aceito(await minerar(c, { txs: [fim.bytes] }));
  }
});

/** Pagamento que junta duas moedas de R e sai da cadeia. No ramo que vence, `mudar` decide o que acontece com a segunda. */
async function pagamentoPerdido(c, base, mudar) {
  const m = []; for (let i = 0; i < 4; i++) m.push(await moedaSimples(c, base + i)); await vazios(c, 3);
  const dep = (i, v, n = 10 + i) => pagar([m[i]], [saidaRaiz(R, v * COIN), { value: (50 - v) * COIN, addr: new Uint8Array(32).fill(n) }]);
  const A = await dep(0, 5), B = await dep(1, 10), E = await dep(2, 1), S = await pagar([m[3]], [await simples(base + 9, 50 * COIN)]), S2 = await pagar([m[3]], [await simples(base + 8, 50 * COIN)]), B2 = await pagar([m[1]], [await simples(base + 6, 50 * COIN)]);
  aceito(await minerar(c, { txs: [A.bytes] })); const desvio = c.tip; aceito(await minerar(c, { txs: [B.bytes, E.bytes, S.bytes] })); await vazios(c, 12);
  const [a, b] = moedasDaRaiz(c, R), junto = mudar === 'comum' ? { txid: S.id, idx: 0, value: 50 * COIN, k: await chave(base + 9) } : b;
  const T = await gastarRaiz([junto, a], [await simples(base + 7, junto.value + a.value)], { multi: mudar === 'chave' }); aceito(await minerar(c, { txs: [T.bytes] }));
  const ramo = { chave: [E.bytes, B.bytes, S.bytes], sumiu: [E.bytes, B2.bytes, S.bytes], atrasou: [E.bytes, S.bytes], comum: [B.bytes, E.bytes, S2.bytes], nada: [B.bytes, E.bytes, S.bytes] }[mudar];
  let pai = desvio; for (const txs of [ramo, ...Array(18).fill([])]) pai = aceito(await minerar(c, { pai, txs })).entry;
  return { a: moedasDaRaiz(c, R).find((x) => x.chave === 0), T, B, S };
}

await test('moeda parada: o pagamento que ela assinou nunca mais vale, e o dono a recupera; enquanto ele vale, ninguém mexe', async () => {
  for (const mudar of ['chave', 'sumiu', 'comum']) {
    const c = await ativa(), { a, T } = await pagamentoPerdido(c, 500, mudar); assert.equal(a.value, 5 * COIN);
    recusado(await minerar(c, { txs: [T.bytes] }), /chave|inexistente/);
    const tenta = async (motivo, mexer) => recusado(await minerar(c, { txs: [(await destravar(a, T, 1, mexer)).bytes] }), motivo), p = (t) => t.inputs[0].prova;
    await tenta(/ainda pode valer/, (t) => { p(t).morta = null; });
    await tenta(/não é o que a chave assinou/, (t) => { p(t).morta = p(t).morta.slice(); p(t).morta[p(t).morta.length - 2] ^= 1; });
    await tenta(/não é o que a chave assinou/, (t) => { p(t).morta = encodeTx({ version: 2, coinbase: null, grupos: [], inputs: [{ prevTxid: fromHex(a.txid), prevIndex: a.idx, chave: 0, nos: [], sigs: [new Uint8Array(1120)] }], outputs: [{ value: 1, addr: new Uint8Array(32) }] }, false); });
    await tenta(/prova|não é o que/, (t) => { p(t).indice = 0; });
    await tenta(/valor do destravamento/, (t) => { t.outputs[0].value += 1; });
    const d = await destravar(a, T, 1), antes = soma(c), r = await c.addTx(d.bytes); assert.equal(r.status, 'aceita', r.reason);
    const tpl = await c.template((await chave(599)).addr); assert.equal(tpl.txs.length, 2); aceito(await minerar(c, { txs: tpl.txs.slice(1), taxas: tpl.fees }));
    assert.equal(soma(c), antes + 50 * COIN); const nova = moedasDaRaiz(c, R).find((x) => x.txid === d.id); assert.equal(nova.value, 5 * COIN - 50_000);
    await vazios(c, 12); aceito(await minerar(c, { txs: [(await gastarRaiz([nova], [await simples(598, nova.value)])).bytes] }));
  }
  // o pagamento ainda vale: nem na fila, nem em bloco
  const c = await ativa(), { a, T } = await pagamentoPerdido(c, 520, 'nada'), d = await destravar(a, T, 1);
  recusado(await minerar(c, { txs: [d.bytes] }), /ainda pode valer/); assert.equal((await c.addTx(T.bytes)).status, 'duplicada', 'e ele está na fila, esperando o próximo bloco');
  assert.equal((await c.addTx(d.bytes)).status, 'conflito'); c.mempool.delete(T.id); assert.match((await c.addTx(d.bytes)).reason, /ainda pode valer/);
});

await test('moeda parada sem reorganização: o destino é uma raiz que encheu enquanto o pagamento esperava', async () => {
  const c = await ativa(), m = await moedaSimples(c, 540); await vazios(c, 3); aceito(await minerar(c, { txs: [(await pagar([m], [saidaRaiz(R, 50 * COIN)])).bytes] })); await vazios(c, 12);
  const [a] = moedasDaRaiz(c, R), T = await gastarRaiz([a], [saidaRaiz(OUTRA, 20 * COIN), saidaRaiz(OUTRA, 30 * COIN)]), d = await destravar(a, T), k = `3:${toHex(OUTRA.endereco)}`;
  c.raizes.set(k, { comum: 510, coinbase: 0 }); recusado(await minerar(c, { txs: [d.bytes] }), /ainda pode valer/); // cabem as duas
  c.raizes.set(k, { comum: 511, coinbase: 0 }); recusado(await minerar(c, { txs: [T.bytes] }), /raiz cheia/); aceito(await minerar(c, { txs: [d.bytes] }));
});

await test('destravamento e o pagamento que ressuscita no mesmo bloco: quem monta o bloco nunca perde a recompensa', async () => {
  const c = await ativa(), { a, T, B } = await pagamentoPerdido(c, 560, 'atrasou'), d = await destravar(a, T, 1);
  assert.ok(c.mempool.has(B.id)); assert.match((await c.addTx(d.bytes)).reason, /ainda pode valer/, 'o depósito que falta está na fila: espera');
  // no bloco, ele cria a outra moeda numa chave diferente da assinada, então T morreu de vez
  aceito(await minerar(c, { txs: [B.bytes, d.bytes], taxas: 0 }));
  const e = await ativa(), z = await pagamentoPerdido(e, 580, 'comum'), dz = await destravar(z.a, z.T, 1); assert.equal((await e.addTx(dz.bytes)).status, 'aceita');
  // de volta ao ramo em que a moeda comum pode renascer: ela chega à fila DEPOIS do destravamento
  const s = await moedaSimples(e, 595); await vazios(e, 3); const pai = await pagar([s], [await simples(596, 50 * COIN)]), a2 = moedasDaRaiz(e, R).find((x) => x.chave !== 0 && e.height + 1 - x.height >= 12);
  const T2 = await gastarRaiz([{ txid: pai.id, idx: 0, value: 50 * COIN, k: await chave(596) }, a2], [await simples(597, 1000)]), d2 = await destravar(a2, T2, 1);
  assert.equal((await e.addTx(d2.bytes)).status, 'aceita'); assert.equal((await e.addTx(pai.bytes)).status, 'aceita');
  recusado(await minerar(e, { txs: [pai.bytes, d2.bytes] }), /ainda pode valer/);
  const tpl = await e.template((await chave(599)).addr); aceito(await minerar(e, { txs: tpl.txs.slice(1), taxas: tpl.fees }));
  assert.match((await e.addTx(d2.bytes)).reason, /ainda pode valer/, 'depois do pai no bloco, o destravamento não vale mais');
});

await test('destravamento: recompensa imatura espera os 100 blocos dela, e a moeda nova fica na fila da coinbase', async () => {
  const c = await nova({ ...NET, coinbaseMaturity: 20 }); await vazios(c, ATIVA_EM - 1);
  aceito(await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }));
  const [m] = moedasDaRaiz(c, R); assert.equal(m.chave, 512);
  const orfa = await gastarRaiz([{ ...m, txid: '11'.repeat(32) }], [await simples(160, 1)]);
  const d = await destravar(m, orfa);
  await vazios(c, 15);
  recusado(await minerar(c, { txs: [d.bytes] }), /antes do amadurecimento/);
  await vazios(c, 4);
  aceito(await minerar(c, { txs: [d.bytes] }));
  assert.equal(moedasDaRaiz(c, R)[0].chave, 513);
});

await test('destravamento com a fila cheia: usa a outra metade, nas duas direções; pagamento comum continua sem poder', async () => {
  const k = `3:${toHex(R.endereco)}`, falso = async (m) => destravar(m, await gastarRaiz([{ ...m, txid: '11'.repeat(32) }], [await simples(160, 1)]));
  // da fila comum cheia para a metade da coinbase
  const c = await ativa(), g = await moedaSimples(c, 170), h = await moedaSimples(c, 171); await vazios(c, 3); aceito(await minerar(c, { txs: [(await pagar([g], [saidaRaiz(R, 20 * COIN), saidaRaiz(R, 30 * COIN)])).bytes] }));
  const [m, n] = moedasDaRaiz(c, R), d = await falso(m), d2 = await falso(n); c.raizes.set(k, { comum: 511, coinbase: 7 });
  aceito(await minerar(c, { txs: [d.bytes, d2.bytes], cb: [saidaRaiz(R, 50 * COIN)] })); // a 1ª pega a última comum; a 2ª e a recompensa, a outra metade
  const por = (id) => moedasDaRaiz(c, R).find((x) => x.txid === id); assert.equal(por(d.id).chave, 511); assert.equal(por(d2.id).chave, 512 + 7); assert.equal(moedasDaRaiz(c, R).at(-1).chave, 512 + 8);
  assert.deepEqual(c.raizes.get(k), { comum: 512, coinbase: 9 });
  recusado(await minerar(c, { txs: [(await pagar([h], [saidaRaiz(R, 50 * COIN)])).bytes] }), /raiz cheia/);
  await vazios(c, 12); const v = por(d2.id); aceito(await minerar(c, { txs: [(await gastarRaiz([v], [await simples(172, v.value)])).bytes] }));
  // as duas cheias: não há chave
  const w = por(d.id), dw = await falso(w); c.raizes.set(k, { comum: 512, coinbase: 512 }); recusado(await minerar(c, { txs: [dw.bytes] }), /raiz cheia/);
  // da metade da coinbase cheia para a comum
  const e = await nova({ ...NET, coinbaseMaturity: 3 }); await vazios(e, ATIVA_EM - 1); aceito(await minerar(e, { cb: [saidaRaiz(R, 50 * COIN)] })); await vazios(e, 4);
  const [r] = moedasDaRaiz(e, R), dr = await falso(r); e.raizes.set(k, { comum: 5, coinbase: 512 }); aceito(await minerar(e, { txs: [dr.bytes] })); assert.equal(moedasDaRaiz(e, R)[0].chave, 5);
  // quem monta o bloco: nunca toma a última chave da coinbase
  const { tx } = d2, item = { tx, txidHex: 'aa' }; c.raizes.set(k, { comum: 512, coinbase: 511 }); assert.equal(c._semEstourarRaizes([item]).length, 0); c.raizes.set(k, { comum: 512, coinbase: 510 }); assert.equal(c._semEstourarRaizes([item]).length, 1); assert.equal(c._semEstourarRaizes([item, item]).length, 1);
  c.raizes.set(k, { comum: 511, coinbase: 511 }); assert.equal(c._semEstourarRaizes([item, item]).length, 1, 'a 1ª fecha a comum; a 2ª iria para a última da coinbase'); c.raizes.set(k, { comum: 511, coinbase: 0 }); assert.equal(c._semEstourarRaizes([item, item]).length, 2);
});

await test('fila de pagamentos: mínimo dos nós, imatura, chave errada, e o que ela aceita entra em bloco válido', async () => {
  const c = await nova();
  const m = await moedaSimples(c, 200), m2 = await moedaSimples(c, 201); await vazios(c, 3);
  const t = await pagar([m], [saidaRaiz(R, COIN / 100), saidaRaiz(R, 50 * COIN - COIN / 100)]);
  assert.match((await c.addTx(t.bytes)).reason, /ainda não está ativo/);
  await vazios(c, ATIVA_EM);
  assert.match((await c.addTx((await pagar([m2], [saidaRaiz(R, COIN / 100 - 1)])).bytes)).reason, /abaixo do mínimo/);
  assert.equal((await c.addTx(t.bytes)).status, 'aceita');
  const filha = await gastarRaiz([{ txid: t.id, idx: 1, value: 50 * COIN - COIN / 100, raiz: R, chave: 1 }], [await simples(202, 49 * COIN)]);
  assert.match((await c.addTx(filha.bytes)).reason, /imatura/, 'moeda de raiz ainda na fila não pode ser gasta');
  const tpl = await c.template((await chave(203)).addr);
  aceito(await minerar(c, { txs: tpl.txs.slice(1) }));
  await vazios(c, 10);
  assert.match((await c.addTx(filha.bytes)).reason, /imatura/);
  await vazios(c, 1);
  assert.match((await c.addTx((await gastarRaiz([{ txid: t.id, idx: 1, raiz: R, chave: 5 }], [await simples(202, 1)])).bytes)).reason, /chave/);
  assert.equal((await c.addTx(filha.bytes)).status, 'aceita');
  const tpl2 = await c.template((await chave(204)).addr);
  assert.equal(tpl2.txs.length, 2);
  aceito(await minerar(c, { txs: tpl2.txs.slice(1), taxas: tpl2.fees }));
});

await test('codificação: ida e volta de v2 e v3, sobras e números fora do lugar recusados', async () => {
  const g = [{ txid: 'aa'.repeat(32), idx: 1, raiz: R, chave: 3 }, { txid: 'bb'.repeat(32), idx: 2, raiz: R, chave: 9 }, { txid: 'cc'.repeat(32), idx: 0, k: await chave(5) }];
  for (const multi of [false, true]) {
    const t = await gastarRaiz(g, [await simples(6, 10), saidaRaiz(OUTRA, 5)], { multi });
    const lida = decodeTx(t.bytes, 0, { raiz: true });
    assert.equal(lida.off, t.bytes.length); assert.deepEqual(encodeTx(lida.tx), t.bytes);
    assert.equal(toHex(await txidOf(lida.tx)), t.id);
    for (let i = 0; i < t.bytes.length; i += 97) assert.throws(() => decodeTx(t.bytes.slice(0, i), 0, { raiz: true }));
  }
  const d = await destravar({ ...g[0], value: 7 }, await gastarRaiz([g[1]], [await simples(6, 1)]));
  const lida = decodeTx(d.bytes, 0, { raiz: true });
  assert.deepEqual(encodeTx(lida.tx), d.bytes); assert.equal(lida.off, d.bytes.length);
  const mesmo = await gastarRaiz(g, [await simples(6, 1), saidaRaiz(OUTRA, 5)]), dm = await destravar({ ...g[1], value: 7 }, mesmo, 1), lm = decodeTx(dm.bytes, 0, { raiz: true });
  assert.deepEqual(encodeTx(lm.tx), dm.bytes); assert.equal(toHex(await txidOf(lm.tx)), dm.id, 'a prova não entra no txid'); assert.equal(lm.tx.inputs[0].prova.corpo.inputs.length, 3);
  for (let i = 0; i < dm.bytes.length; i += 53) assert.throws(() => decodeTx(dm.bytes.slice(0, i), 0, { raiz: true }));
});

await test('reorganização: reconstrução completa e incremental dão o mesmo estado, com raízes, gastos e destravamentos', async () => {
  let reorgs = 0, gastos = 0, invalidos = 0, destravados = 0, paradas = 0;
  const SEMENTES = Number(process.env.RAIZ_SEMENTES ?? 3); // rodada grande: RAIZ_SEMENTES=40
  for (let s = 1; s <= SEMENTES; s++) {
    let x = s * 2654435761 >>> 0; const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const A = await nova(), B = await nova(); B.incrementalReorg = true; B.undoDepth = 3 + Math.floor(rnd() * 30);
    const orfas = [], livres = [], pagos = [];
    const dar = async (op) => {
      const b = await bloco(A, op), antes = A.tipHex;
      const [ra, rb] = [await A.addBlock(b.bytes), await B.addBlock(b.bytes)];
      assert.equal(ra.status, rb.status); assert.equal(ra.reason, rb.reason);
      assert.equal(resumo(A), resumo(B), `semente ${s}, altura ${A.height}`);
      if (ra.status !== 'aceito') invalidos++;
      else if (op.pai && op.pai.hex !== antes && A.tipHex === ra.hex) reorgs++;
      return { ...ra, cbId: b.cbId, entry: A.entries.get(ra.hex) };
    };
    const coinbaseNova = async (pai, i) => {
      const k = await chave(400 + (i % 40));
      const deRaiz = pai.height + 1 >= ATIVA_EM && rnd() < 0.4;
      return { k, cb: deRaiz ? [saidaRaiz(rnd() < 0.5 ? R : OUTRA, 50 * COIN)] : [{ value: 50 * COIN, addr: k.addr }], deRaiz };
    };
    for (let i = 0; i < 90; i++) {
      if (rnd() < 0.08 && A.height > ATIVA_EM + 20) {
        // Ramo que vence: sai de até 18 blocos atrás e devolve os pagamentos a raízes em outra ordem.
        const fundo = 1 + Math.floor(rnd() * 18); let pai = A.entryAt(A.height - fundo);
        const voltam = pagos.filter((p) => p.altura > pai.height && p.origem + 3 <= pai.height).sort(() => rnd() - 0.5);
        for (let n = 0; n <= fundo; n++) {
          const p = voltam.pop(), { cb } = await coinbaseNova(pai, i + n);
          const r = await dar({ pai, txs: p ? [p.bytes] : [], cb });
          if (r.status !== 'aceito') break;
          if (p) p.altura = r.entry.height;
          pai = r.entry;
        }
        continue;
      }
      const ativo = A.height + 1 >= ATIVA_EM, txs = [];
      if (ativo) {
        const prontas = livres.filter((m) => A.utxo.has(`${m.txid}:0`) && A.height + 1 - A.utxo.get(`${m.txid}:0`).height >= 3);
        for (const m of prontas.slice(0, 2)) {
          livres.splice(livres.indexOf(m), 1);
          const v = 1 + Math.floor(rnd() * 9), bytes = (await pagar([m], [saidaRaiz(R, v * COIN), saidaRaiz(rnd() < 0.5 ? R : OUTRA, (50 - v) * COIN)])).bytes;
          pagos.push({ bytes, altura: A.height + 1, origem: A.utxo.get(`${m.txid}:0`).height }); txs.push(bytes);
        }
        const maduras = moedasDaRaiz(A, R).filter((m) => A.height + 1 - m.height >= (rnd() < 0.05 ? 8 : 12));
        const daOutra = (m) => orfas.find((o) => o.moeda.chave === m.chave && `${o.moeda.txid}:${o.moeda.idx}` !== `${m.txid}:${m.idx}`);
        const mesma = (m) => orfas.find((o) => o.moeda.chave === m.chave && `${o.moeda.txid}:${o.moeda.idx}` === `${m.txid}:${m.idx}`);
        // moeda parada: a de pagamento morto, sempre; a de pagamento que ainda vale, às vezes, para não gastar as rodadas nela
        const morreu = (y) => { const o = mesma(y); return !!o && A._pagamentoMorreu(o.t.tx, `${y.txid}:${y.idx}`, (q) => A.utxo.get(q), (q) => A.raizes.get(q)); };
        const outras = maduras.filter((y) => !mesma(y)), m = maduras.find(daOutra) ?? maduras.find(morreu) ?? (rnd() < 0.3 ? maduras.find(mesma) : null) ?? outras[Math.floor(rnd() * outras.length)];
        if (m && rnd() < 0.6) {
          const presa = daOutra(m), parada = !presa && mesma(m);
          const m2 = rnd() < 0.5 && maduras.find((y) => y !== m && !daOutra(y) && !mesma(y));
          let recuperou = false;
          if (presa) { txs.push((await destravar(m, presa.t, presa.n)).bytes); }
          else if (parada) { recuperou = morreu(m); txs.push(recuperou || rnd() < 0.2 ? (await destravar(m, parada.t, parada.n)).bytes : parada.t.bytes); }
          else { const ms = m2 ? [m, m2] : [m], g = await gastarRaiz(ms, [await simples(300 + (i % 5), ms.reduce((q, y) => q + y.value, 0))], { multi: rnd() < 0.5 }); txs.push(g.bytes); ms.forEach((y, n) => orfas.push({ moeda: y, t: g, n })); gastos++; }
          const { k, cb, deRaiz } = await coinbaseNova(A.tip, i), r = await dar({ txs, cb });
          if (r.status === 'aceito') { if (presa) destravados++; if (recuperou) paradas++; if (!deRaiz) livres.push({ txid: r.cbId, idx: 0, value: 50 * COIN, k }); }
          continue;
        }
      }
      const { k, cb, deRaiz } = await coinbaseNova(A.tip, i), r = await dar({ txs, cb });
      if (r.status === 'aceito' && !deRaiz) livres.push({ txid: r.cbId, idx: 0, value: 50 * COIN, k });
    }
    assert.ok(soma(A) <= A.mined, 'nenhum valor criado do nada');
    A._rebuildFull(); assert.equal(resumo(A), resumo(B), 'refeita do zero, igual');
  }
  console.log(`    ${reorgs} reorganizações, ${gastos} gastos de raiz, ${destravados} destravamentos, ${paradas} moedas paradas recuperadas, ${invalidos} blocos inválidos nos dois lados`);
  assert.ok(reorgs >= 5 && gastos > 50);
  if (SEMENTES >= 12) assert.ok(destravados > 0 && paradas > 0);
});

console.log(`\n${passed} testes do Endereço Raiz (parte 2) passaram`);
