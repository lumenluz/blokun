// Endereço Raiz, parte 8: endereço de devolução. Uma moeda de uso único que assinou um pagamento morto volta para o
// endereço que o próprio dono assinou naquele pagamento (docs/ENDERECO-RAIZ.md, seção 7-A).
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { ATIVA_EM, bloco, chave, COIN, devolver, gastarRaiz, minerar, moedaSimples, moedasDaRaiz, nova, pagar, resumo, saidaRaiz, soma, vazios } from './raiz-util.mjs';

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const recusado = (r, m) => { assert.equal(r.status, 'inválido'); assert.match(r.reason, m); };
const carteira = async () => { const w = new KeyWallet(memoryKeyStore()); await w.createNew(); return w; };
const ler = (b) => decodeTx(b, 0, { raiz: true }).tx;
const incluir = async (c, bytes) => { const r = await c.addTx(bytes); assert.equal(r.status, 'aceita', r.reason); const t = await c.template((await chave(900)).addr); assert.ok(t.txs.length > 1); return aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); };
const LOJA = await criarRaiz(new Uint8Array(32).fill(5), 3), kLoja = `3:${toHex(LOJA.endereco)}`;
const encherLoja = async (c, ms, falta) => { const txs = []; for (const [i, m] of ms.entries()) { const q = Math.min(falta, 254); falta -= q; if (q) txs.push((await pagar([m], Array.from({ length: q }, () => saidaRaiz(LOJA, 1)).concat([{ value: m.value - q, addr: (await chave(800 + i)).addr }]))).bytes); } return aceito(await minerar(c, { txs })); };

await test('o ataque medido em 23/12/2026: 50 BLUN de uso único, a loja enche antes do bloco, e o dono recupera', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1);
  aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] })); const at = []; for (let i = 0; i < 2; i++) at.push(await moedaSimples(c, 10 + i)); await vazios(c, 5);
  c.raizes.set(kLoja, { comum: 256, coinbase: 0 });
  const p = await w.pay(c, LOJA.endereco, 20 * COIN, 1000, { toType: 3 }); assert.equal((await c.addTx(p.bytes)).status, 'aceita');
  assert.equal(w.balance(c).travado, 0); assert.equal((await w.destravarPresas(c)).length, 0, 'enquanto o pagamento vale, nada a recuperar');
  await encherLoja(c, at, 256);
  assert.equal(w.balance(c).travado, 50 * COIN, 'os 50 BLUN continuam à vista');
  const volta = await w.destravarPresas(c); assert.equal(volta.length, 1); await incluir(c, volta[0]);
  assert.equal(w.balance(c).spendable, 50 * COIN - 500_000, 'volta tudo, menos 0,01%, e já pode ser gasto');
  const h = w.history(c).find((y) => y.kind === 'destravado'); assert.deepEqual([h.value, h.fee], [50 * COIN - 500_000, 500_000]);
  await incluir(c, (await w.pay(c, (await chave(820)).addr, 49 * COIN, 1000)).bytes);
});

const simples = async (i, value) => ({ value, addr: (await chave(i)).addr });
const devolucaoEm = async (i) => ({ type: 1, addr: (await chave(i)).addr });
/** Pagamento de `n` moedas comuns para a loja, com devolução, e a loja ainda com lugar. */
async function cenario(n = 2, base = 100) {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const ms = []; for (let i = 0; i < n; i++) ms.push(await moedaSimples(c, base + i)); await vazios(c, 3);
  const T = await gastarRaiz(ms, [saidaRaiz(LOJA, 20 * COIN), await simples(base + 50, (n * 50 - 20) * COIN)], { devolucao: await devolucaoEm(base + 60) });
  return { c, ms, T, encher: () => c.raizes.set(kLoja, { comum: 512, coinbase: 0 }) };
}

await test('codificação: ida e volta, a devolução entra no txid, e todo corte ou posição fora do lugar é recusado', async () => {
  const { ms, T } = await cenario(3), V = await devolver(T, ms), l = decodeTx(V.bytes, 0, { raiz: true });
  assert.deepEqual(encodeTx(l.tx), V.bytes); assert.equal(l.off, V.bytes.length); assert.equal(toHex(await txidOf(l.tx)), V.id);
  assert.deepEqual(ler(T.bytes).devolucao, T.tx.devolucao); assert.deepEqual(encodeTx(ler(T.bytes)), T.bytes);
  const outra = await txidOf({ ...T.tx, devolucao: await devolucaoEm(199) }), sem = await txidOf({ ...T.tx, devolucao: null });
  assert.equal(new Set([T.id, toHex(outra), toHex(sem)]).size, 3, 'trocar ou tirar a devolução muda o que foi assinado');
  for (let i = 0; i < V.bytes.length; i += 41) assert.throws(() => decodeTx(V.bytes.slice(0, i), 0, { raiz: true }));
  for (const p of [[0, 0, 1], [1, 0, 2], [0, 1, 9]]) { const b = V.bytes.slice(); b.set(p, 2); assert.throws(() => decodeTx(b, 0, { raiz: true }), /Entrada da devolução inválida/); }
  const mista = await gastarRaiz([{ ...ms[0], raiz: LOJA, chave: 3 }, ms[1]], [await simples(150, 1)], { devolucao: await devolucaoEm(151) }), vm = await devolver(mista, [ms[1]]), so = vm.bytes.slice(); assert.equal(decodeTx(so, 0, { raiz: true }).off, so.length); so[2] = 0; assert.throws(() => decodeTx(so, 0, { raiz: true }), /Entrada da devolução inválida/, 'moeda de raiz não entra na devolução');
  assert.throws(() => decodeTx(V.bytes, 0, { raiz: false }), /Versão/); assert.throws(() => encodeTx({ ...T.tx, devolucao: { type: 3, addr: new Uint8Array(32) } }), /devolução inválido/);
  const tipo3 = T.bytes.slice(), pos = encodeTx(T.tx, false).length - 33 + 3 * 1120; assert.equal(tipo3[pos], 1); tipo3[pos] = 3; assert.throws(() => decodeTx(tipo3, 0, { raiz: true }), /devolução inválido/);
});

await test('enquanto o pagamento vale, ninguém o derruba; morto, só volta para o endereço assinado, inteiro e uma vez', async () => {
  const { c, ms, T, encher } = await cenario(3), V = await devolver(T, ms);
  c.raizes.set(kLoja, { comum: 511, coinbase: 0 }); recusado(await minerar(c, { txs: [V.bytes] }), /ainda pode valer/); assert.match((await c.addTx(V.bytes)).reason, /ainda pode valer/);
  encher(); recusado(await minerar(c, { txs: [T.bytes] }), /raiz cheia/);
  const tenta = async (moedas, motivo, mexer) => { const x = await devolver(T, moedas, mexer); recusado(await minerar(c, { txs: [x.bytes] }), motivo); const r = await c.addTx(x.bytes); assert.equal(r.status, 'inválida'); assert.match(r.reason, motivo); };
  await tenta(ms.slice(0, 2), /todas as moedas/); await tenta([ms[2]], /todas as moedas/);
  const ladrao = (await chave(190)).addr;
  await tenta(ms, /destino ou valor/, (t) => { t.outputs[0].addr = ladrao; }); await tenta(ms, /destino ou valor/, (t) => { t.outputs[0].type = 2; });
  await tenta(ms, /destino ou valor/, (t) => { t.outputs[0].value -= 1; }); await tenta(ms, /destino ou valor|do nada/, (t) => { t.outputs[0].value += 1; });
  // corpo trocado para desviar a devolução: a assinatura não confere
  await tenta(ms, /assinatura inválida/, (t) => { t.morta = encodeTx({ ...T.tx, devolucao: { type: 1, addr: ladrao } }, false); t.outputs[0].addr = ladrao; });
  await tenta(ms, /assinatura inválida/, (t) => { t.inputs[1].sigs = [t.inputs[1].sigs[0].slice()]; t.inputs[1].sigs[0][7] ^= 1; });
  await tenta(ms, /assinatura inválida/, (t) => { [t.inputs[0].sigs, t.inputs[1].sigs] = [t.inputs[1].sigs, t.inputs[0].sigs]; });
  const antes = soma(c), r = await c.addTx(V.bytes); assert.equal(r.status, 'aceita', r.reason); assert.equal(r.fee, 1_500_000);
  assert.equal((await c.addTx(T.bytes)).status, 'inválida', 'o pagamento morto não volta à fila');
  const t = await c.template((await chave(191)).addr); aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); assert.equal(soma(c), antes + 50 * COIN, 'nada criado, nada perdido');
  recusado(await minerar(c, { txs: [V.bytes] }), /todas as moedas|inexistente/);
  const volta = { txid: V.id, idx: 0, value: 150 * COIN - 1_500_000, k: await chave(160) }; aceito(await minerar(c, { txs: [(await pagar([volta], [await simples(192, volta.value)])).bytes] }));
});

await test('pagamento sem devolução, ou de formato antigo: continua como hoje, e ninguém mexe na moeda', async () => {
  const { c, ms, encher } = await cenario(1), S = await gastarRaiz(ms, [saidaRaiz(LOJA, 50 * COIN)]); encher();
  const x = await devolver(S, ms); recusado(await minerar(c, { txs: [x.bytes] }), /não traz endereço/); assert.match((await c.addTx(x.bytes)).reason, /não traz endereço/);
});

await test('pagamento misto: a moeda comum volta pela devolução, a de raiz pelo destravamento, em qualquer ordem', async () => {
  const { destravar } = await import('./raiz-util.mjs'), R = await criarRaiz(new Uint8Array(32).fill(6), 3);
  for (const ordem of [0, 1]) {
    const c = await nova(); await vazios(c, ATIVA_EM - 1); const m = await moedaSimples(c, 200), d = await moedaSimples(c, 201); await vazios(c, 3);
    aceito(await minerar(c, { txs: [(await pagar([d], [saidaRaiz(R, 50 * COIN)])).bytes] })); await vazios(c, 12); const [a] = moedasDaRaiz(c, R);
    const T = await gastarRaiz([a, m], [saidaRaiz(LOJA, 100 * COIN)], { devolucao: await devolucaoEm(202) }); c.raizes.set(kLoja, { comum: 512, coinbase: 0 });
    recusado(await minerar(c, { txs: [(await devolver(T, [a, m], (t) => { t.inputs = [t.inputs[1]]; }).then(async (x) => encodeTx({ ...x.tx, outputs: [{ ...x.tx.outputs[0], value: 100 * COIN - 1_000_000 }] })))] }), /destino ou valor/);
    const V = await devolver(T, [m]), D = await destravar(a, T), antes = soma(c);
    if (ordem) aceito(await minerar(c, { txs: [D.bytes, V.bytes], taxas: 1_000_000 })); else { aceito(await minerar(c, { txs: [V.bytes], taxas: 500_000 })); aceito(await minerar(c, { txs: [D.bytes], taxas: 500_000 })); }
    assert.equal(soma(c), antes + (ordem ? 50 : 100) * COIN);
  }
});

await test('moeda que sumiu numa reorganização: voltam só as que existem; recompensa imatura espera amadurecer', async () => {
  const { c, ms, T } = await cenario(2); const some = await gastarRaiz([ms[0]], [await simples(150, 50 * COIN)]); void some;
  // outra assinatura da mesma chave (aparelho antigo) gastou a primeira moeda: T morreu, a segunda volta
  aceito(await minerar(c, { txs: [(await pagar([ms[0]], [await simples(151, 50 * COIN)])).bytes] }));
  recusado(await minerar(c, { txs: [(await devolver(T, ms)).bytes] }), /todas as moedas/); aceito(await minerar(c, { txs: [(await devolver(T, [ms[1]])).bytes] }));
  const e = await cenario(1, 220), k = await chave(230), r = aceito(await minerar(e.c, { cb: [{ value: 50 * COIN, addr: k.addr }] })), nv = { txid: r.cbId, idx: 0, value: 50 * COIN, k };
  const I = await gastarRaiz([nv], [saidaRaiz(LOJA, 50 * COIN)], { devolucao: await devolucaoEm(231) }), V = await devolver(I, [nv]); e.encher();
  recusado(await minerar(e.c, { txs: [V.bytes] }), /amadurecimento/); await vazios(e.c, 2); aceito(await minerar(e.c, { txs: [V.bytes] }));
});

await test('dois aparelhos (2FA): voltam com as duas assinaturas', async () => {
  const { twoFactorAddress, sighash } = await import('../src/core/tx.js'), { wotsKeygen, wotsSign } = await import('../src/core/wots.js');
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const s = new Uint8Array(32).fill(8), [A, B] = [await wotsKeygen(s, 0), await wotsKeygen(s, 1)], dono = await twoFactorAddress(A.address, B.address);
  const r = aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: dono, type: 2 }] })); await vazios(c, 3);
  const tx = { version: 2, coinbase: null, grupos: [], devolucao: { type: 2, addr: dono }, inputs: [{ prevTxid: fromHex(r.cbId), prevIndex: 0, sigs: [new Uint8Array(1120), new Uint8Array(1120)] }], outputs: [saidaRaiz(LOJA, 50 * COIN)] }, id = await txidOf(tx), dg = await sighash(id, 0);
  tx.inputs[0].sigs = [await wotsSign(s, 0, dg), await wotsSign(s, 1, dg)]; c.raizes.set(kLoja, { comum: 512, coinbase: 0 });
  const V = await devolver({ tx }, [{ txid: r.cbId, idx: 0, value: 50 * COIN }]); assert.deepEqual(encodeTx(ler(V.bytes)), V.bytes); aceito(await minerar(c, { txs: [V.bytes] }));
});

await test('quem monta o bloco: se um pai do pagamento antigo está na fila, a devolução espera, e o bloco nunca se perde', async () => {
  const { c, ms } = await cenario(2, 240), pai = await pagar([ms[0]], [await simples(260, 50 * COIN)]), filho = { txid: pai.id, idx: 0, value: 50 * COIN, k: await chave(260) };
  const T = await gastarRaiz([filho, ms[1]], [await simples(261, 100 * COIN)], { devolucao: await devolucaoEm(262) }), V = await devolver(T, [ms[1]]);
  assert.equal((await c.addTx(V.bytes)).status, 'aceita', 'o pai não existe aqui'); assert.equal((await c.addTx(pai.bytes)).status, 'aceita');
  recusado(await minerar(c, { txs: [pai.bytes, V.bytes] }), /ainda pode valer/);
  const t = await c.template((await chave(263)).addr); assert.equal(t.txs.length, 2, 'só o pai'); aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); assert.match((await c.addTx(V.bytes)).reason, /ainda pode valer/);
  assert.equal((await c.addTx(T.bytes)).status, 'aceita', 'e o pagamento original segue');
  const d = await cenario(2, 270), p2 = await pagar([d.ms[0]], [await simples(290, 50 * COIN)]), f2 = { txid: p2.id, idx: 0, value: 50 * COIN, k: await chave(290) };
  const T2 = await gastarRaiz([f2, d.ms[1]], [await simples(291, 100 * COIN)], { devolucao: await devolucaoEm(292) }), V2 = await devolver(T2, [d.ms[1]]);
  assert.equal((await d.c.addTx(p2.bytes)).status, 'aceita'); assert.match((await d.c.addTx(V2.bytes)).reason, /ainda pode valer/, 'o pai chegou antes: a devolução nem entra na fila');
});

await test('antes da ativação e na rede oficial: versão 4 recusada', async () => {
  const { ms, T } = await cenario(1), V = await devolver(T, ms), { NETWORKS } = await import('../src/core/params.js'); assert.equal(NETWORKS.principal.raiz, null); assert.equal(NETWORKS.teste.raiz, null);
  const c = await nova(); await vazios(c, 3); assert.match((await c.addTx(V.bytes)).reason, /ainda não está ativo/); recusado(await minerar(c, { txs: [V.bytes] }), /./); assert.throws(() => decodeTx(V.bytes), /Versão/);
});

await test('carteira: sem devolução antes da ativação; depois, sempre que há moeda de uso único', async () => {
  const c = await nova(), w = await carteira(), addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); await vazios(c, 4);
  const v1 = new KeyWallet(memoryKeyStore()); v1.state = JSON.parse(JSON.stringify(w.state)); v1.master = w.master; assert.equal(ler((await v1.pay(c, (await chave(300)).addr, COIN, 1000)).bytes).version, undefined);
  await vazios(c, ATIVA_EM); const dois = new KeyWallet(memoryKeyStore()); dois.state = JSON.parse(JSON.stringify(w.state)); dois.master = w.master;
  const p = await w.pay(c, (await chave(300)).addr, COIN, 1000), t = ler(p.bytes); assert.equal(t.version, 2); assert.equal(t.devolucao.type, 1); assert.deepEqual((await dois.pay(c, (await chave(300)).addr, COIN, 1000)).bytes, p.bytes, 'outro aparelho faz igual');
  const v = toHex(t.devolucao.addr); assert.notEqual(v, toHex(t.outputs[1].addr)); assert.ok(w.isMine(v)); assert.equal(p.bytes.length - 1239, 34, 'custo em bytes');
});

await test('carteira só com as 17 palavras: acha a moeda devolvida e a gasta', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] })); await vazios(c, 5);
  const p = await w.pay(c, LOJA.endereco, 20 * COIN, 1000, { toType: 3 }); void p; c.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await incluir(c, (await w.destravarPresas(c))[0]);
  const x = new KeyWallet(memoryKeyStore()); await x.restore(w.phrase, c); await x.recuperarRaizes(c); assert.equal(x.balance(c).spendable, 50 * COIN - 500_000); await incluir(c, (await x.pay(c, (await chave(310)).addr, 49 * COIN, 1000)).bytes);
});

await test('reorganização funda: pagamento confirmado sai da cadeia e morre; recuperam o aparelho que pagou, um só com as 17 palavras e um com o registro antigo', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] })); const at = [await moedaSimples(c, 20), await moedaSimples(c, 21), await moedaSimples(c, 22)]; await vazios(c, 5);
  await encherLoja(c, at.slice(0, 2), 508); const base = c.tip; const p = await w.pay(c, LOJA.endereco, 20 * COIN, 1000, { toType: 3 }); aceito(await minerar(c, { txs: [p.bytes], taxas: 1000 })); await vazios(c, 2);
  const outro = new KeyWallet(memoryKeyStore()); await outro.restore(w.phrase, c); await outro.recuperarRaizes(c); const antigo = new KeyWallet(memoryKeyStore()); antigo.state = JSON.parse(JSON.stringify(outro.state)); antigo.master = outro.master; let marcadas = 0; for (const k of Object.values(antigo.state.keys)) if (k.used) { k.used = true; marcadas++; } assert.ok(marcadas);
  let pai = base; const enche = (await pagar([at[2]], [...Array.from({ length: 4 }, () => saidaRaiz(LOJA, 1)), await simples(320, 50 * COIN - 4)])).bytes; for (const txs of [[enche], [], [], [], []]) pai = aceito(await minerar(c, { pai, txs })).entry; assert.equal(c.tipHex, pai.hex);
  let bytes = null; for (const k of [w, outro, antigo]) { const v = await k.destravarPresas(c); assert.equal(k.balance(c).travado, 50 * COIN); assert.equal(v.length, 1); if (bytes) assert.deepEqual(v[0], bytes); bytes = v[0]; }
  await incluir(c, bytes); for (const k of [w, outro, antigo]) { await k.sincronizarRaizes(c); assert.equal(k.balance(c).spendable, 50 * COIN - 500_000); }
});

await test('carteira: nunca assina um corpo guardado que foi alterado; várias moedas voltam juntas', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); for (let i = 0; i < 3; i++) aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] })); await vazios(c, 5);
  const p = await w.pay(c, LOJA.endereco, 120 * COIN, 1000, { toType: 3 }); c.raizes.set(kLoja, { comum: 512, coinbase: 0 }); assert.equal(w.balance(c).travado, 150 * COIN); assert.equal(w.taxaDasTravadas(c), 1_500_000);
  const certo = w.state.gastosDeRaiz[p.txidHex], b = Buffer.from(certo, 'base64'); b[b.length - 1] ^= 1; w.state.gastosDeRaiz[p.txidHex] = b.toString('base64'); assert.equal((await w.destravarPresas(c)).length, 0);
  w.state.gastosDeRaiz[p.txidHex] = certo; const v = await w.destravarPresas(c); assert.equal(v.length, 1); assert.equal(ler(v[0]).inputs.length, 3); await incluir(c, v[0]); assert.equal(w.balance(c).spendable, 150 * COIN - 1_500_000);
});

await test('sorteio: ramos que ganham e perdem, lojas que enchem; reconstrução completa e incremental sempre iguais, e o total fecha', async () => {
  const SEMENTES = Number(process.env.RAIZ_SEMENTES ?? 3); let devolvidas = 0, reorgs = 0, negadas = 0, pagas = 0;
  for (let s = 1; s <= SEMENTES; s++) {
    let x = s * 2654435761 >>> 0; const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const A = await nova(), B = await nova(); B.incrementalReorg = true; B.undoDepth = 3 + Math.floor(rnd() * 30);
    const dar = async (op) => { const b = await bloco(A, op), antes = A.tipHex, [ra, rb] = [await A.addBlock(b.bytes), await B.addBlock(b.bytes)]; assert.equal(ra.status, rb.status); assert.equal(ra.reason, rb.reason); assert.equal(resumo(A), resumo(B)); if (ra.status === 'aceito' && op.pai && op.pai.hex !== antes && A.tipHex === ra.hex) reorgs++; return { ...ra, cbId: b.cbId, entry: A.entries.get(ra.hex) }; };
    const livres = [], feitos = []; let k = 0; const cb = async () => { const c = await chave(400 + (k++ % 60)); return { c, saida: [{ value: 50 * COIN, addr: c.addr }] }; };
    const minha = async (r, c) => { if (r.status === 'aceito') livres.push({ txid: r.cbId, idx: 0, value: 50 * COIN, k: c }); };
    const temMoeda = (m) => A.utxo.has(`${m.txid}:${m.idx}`) && A.height + 1 - A.utxo.get(`${m.txid}:${m.idx}`).height >= 3;
    for (let i = 0; i < 110; i++) {
      if (rnd() < 0.08 && A.height > ATIVA_EM + 12) { const fundo = 1 + Math.floor(rnd() * 8); let pai = A.entryAt(A.height - fundo); for (let n = 0; n <= fundo; n++) { const z = await cb(), r = await dar({ pai, cb: z.saida }); if (r.status !== 'aceito') break; await minha(r, z.c); pai = r.entry; } continue; }
      const txs = [], prontas = livres.filter(temMoeda), z = await cb(); let V = null;
      if (A.height + 1 >= ATIVA_EM) {
        const antigo = feitos[Math.floor(rnd() * feitos.length)], vivas = antigo?.ms.filter((m) => A.utxo.has(`${m.txid}:${m.idx}`)) ?? [];
        if (vivas.length && rnd() < 0.7) { V = await devolver(antigo.T, vivas); txs.push(V.bytes); }
        else if (prontas.length > 2 && rnd() < 0.8) {
          const ms = prontas.sort(() => rnd() - 0.5).slice(0, 1 + Math.floor(rnd() * 3)), v = ms.length * 50 * COIN; for (const m of ms) livres.splice(livres.indexOf(m), 1);
          const T = await gastarRaiz(ms, [...Array.from({ length: 100 }, () => saidaRaiz(LOJA, 1000)), await simples(480, v - 100_000)], { devolucao: await devolucaoEm(481 + (feitos.length % 30)) }); feitos.push({ T, ms }); if (rnd() < 0.7) txs.push(T.bytes);
        }
      }
      const total = soma(A), r = await dar({ txs, cb: z.saida }); if (r.status === 'aceito') { await minha(r, z.c); if (V) devolvidas++; else if (txs.length) pagas++; assert.ok(soma(A) <= total + 50 * COIN); } else negadas++;
    }
    A._rebuildFull(); assert.equal(resumo(A), resumo(B)); assert.ok(soma(A) <= A.mined);
  }
  console.log(`    ${reorgs} reorganizações, ${pagas} pagamentos, ${devolvidas} devoluções, ${negadas} blocos recusados nos dois lados`); assert.ok(devolvidas > 3 && negadas > 3 && pagas > 3 && reorgs > 3);
});

console.log(`\n${passed} testes do Endereço Raiz (parte 8, devolução) passaram`);
