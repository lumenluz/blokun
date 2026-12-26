// Endereço Raiz, parte 9: segundo depósito. Outra moeda que chega a um endereço de uso único cuja chave já assinou vai
// para a devolução que o dono assinou naquele pagamento (docs/ENDERECO-RAIZ.md, seção 7-B).
import assert from 'node:assert/strict';
import { criarRaiz } from '../src/core/raiz.js';
import { decodeTx, encodeTx, txidOf } from '../src/core/tx.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { ATIVA_EM, bloco, chave, COIN, gastarRaiz, minerar, moedaSimples, moedasDaRaiz, nova, pagar, resumo, saidaRaiz, segundoDeposito, soma, vazios } from './raiz-util.mjs';

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const recusado = (r, m) => { assert.equal(r.status, 'inválido'); assert.match(r.reason, m); };
const carteira = async () => { const w = new KeyWallet(memoryKeyStore()); await w.createNew(); return w; };
const ler = (b) => decodeTx(b, 0, { raiz: true }).tx;
const simples = async (i, value) => ({ value, addr: (await chave(i)).addr });
const devolucaoEm = async (i) => ({ type: 1, addr: (await chave(i)).addr });
const incluir = async (c, bytes) => { const r = await c.addTx(bytes); assert.equal(r.status, 'aceita', r.reason); const t = await c.template((await chave(900)).addr); assert.ok(t.txs.length > 1); return aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); };
/** Outra pessoa manda `valores` para `addr`: a carteira dela pode não saber que o endereço já foi usado. */
const mandar = async (c, m, addr, valores) => { const p = await pagar([m], [...valores.map((value) => ({ value, addr })), { value: m.value - valores.reduce((s, v) => s + v, 0), addr: (await chave(910)).addr }]); aceito(await minerar(c, { txs: [p.bytes] })); return valores.map((value, idx) => ({ txid: p.id, idx, value })); };

await test('carteira: 10 BLUN chegam num endereço já gasto; o dono vê, recupera 9,999 e gasta', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); const o = await moedaSimples(c, 10); await vazios(c, 5);
  await incluir(c, (await w.pay(c, (await chave(11)).addr, 20 * COIN, 1000)).bytes); const antes = w.balance(c).spendable;
  await mandar(c, o, addr, [10 * COIN]);
  assert.equal(w.balance(c).travado, 10 * COIN, 'o segundo depósito fica à vista'); assert.equal(w.taxaDasTravadas(c), 100_000);
  const v = await w.destravarPresas(c); assert.equal(v.length, 1); await incluir(c, v[0]);
  assert.equal(w.balance(c).travado, 0); assert.equal(w.balance(c).spendable, antes + 10 * COIN - 100_000);
  await incluir(c, (await w.pay(c, (await chave(12)).addr, 39 * COIN, 1000)).bytes);
});

await test('carteira: 1 kostab mandado para o endereço de 50 BLUN não faz a carteira gastar a chave com ele', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); const o = await moedaSimples(c, 10); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.newAddress() }] })); await vazios(c, 5);
  await mandar(c, o, addr, [1]); const t = ler((await w.pay(c, (await chave(11)).addr, 40 * COIN, 1000)).bytes);
  const pago = t.inputs.map((e) => c.utxo.get(`${toHex(e.prevTxid)}:${e.prevIndex}`).value); assert.deepEqual(pago, [50 * COIN], 'nunca a moeda de 1 kostab');
});

/** Pagamento T confirmado (moedas 100 e 101, devolução em 160) e `valores` depositados de novo no endereço 100. */
async function cenario(valores = [10 * COIN, 5 * COIN], devolucao = 160) {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const ms = [await moedaSimples(c, 100), await moedaSimples(c, 101)], o = await moedaSimples(c, 102); await vazios(c, 3);
  const T = await gastarRaiz(ms, [await simples(150, 100 * COIN)], { devolucao: devolucao === null ? null : await devolucaoEm(devolucao) }), extra = await mandar(c, o, (await chave(100)).addr, valores);
  return { c, ms, T, extra };
}

await test('codificação: ida e volta; todo corte, repetição ou ordem trocada é recusado; uma rede sem a proposta não lê', async () => {
  const { T, extra, ms } = await cenario(), V = await segundoDeposito(T, 0, extra), l = decodeTx(V.bytes, 0, { raiz: true });
  assert.deepEqual(encodeTx(l.tx), V.bytes); assert.equal(l.off, V.bytes.length); assert.equal(toHex(await txidOf(l.tx)), V.id);
  for (let i = 0; i < V.bytes.length; i += 23) assert.throws(() => decodeTx(V.bytes.slice(0, i), 0, { raiz: true }));
  const torto = async (moedas, mexer, m) => { const x = await segundoDeposito(T, 0, moedas, mexer); assert.throws(() => decodeTx(x.bytes, 0, { raiz: true }), m); };
  await torto(extra, (t) => { t.inputs.reverse(); }, /fora de ordem/); await torto([extra[0], extra[0]], null, /fora de ordem/);
  await torto([ms[0]], null, /próprio pagamento/); await torto([extra[0], ms[1]], null, /próprio pagamento/); await torto(extra, (t) => { t.posicao = 2; }, /Prova do segundo/);
  assert.throws(() => decodeTx(V.bytes, 0, { raiz: false }), /Versão/); assert.throws(() => decodeTx(Uint8Array.of(6, ...V.bytes.slice(1)), 0, { raiz: true }), /Versão/);
  const raiz = await criarRaiz(new Uint8Array(32).fill(7), 3), mista = await gastarRaiz([{ ...ms[0], raiz, chave: 3 }, ms[1]], [await simples(151, 1)], { devolucao: await devolucaoEm(152) });
  const x = await segundoDeposito(mista, 1, extra); assert.ok(ler(x.bytes)); x.bytes[2 + 33 * extra.length] = 0; assert.throws(() => decodeTx(x.bytes, 0, { raiz: true }), /Prova do segundo/, 'assinatura de raiz não serve de prova');
});

await test('só vai para a devolução assinada, inteiro, com o pagamento valendo ou não; ninguém desvia', async () => {
  for (const confirmado of [false, true]) {
    const { c, ms, T, extra } = await cenario(); if (confirmado) aceito(await minerar(c, { txs: [T.bytes] }));
    const ladrao = (await chave(190)).addr, tenta = async (moedas, motivo, mexer, pos = 0) => { const x = await segundoDeposito(T, pos, moedas, mexer); recusado(await minerar(c, { txs: [x.bytes] }), motivo); const r = await c.addTx(x.bytes); assert.notEqual(r.status, 'aceita'); assert.match(r.reason, motivo); };
    await tenta(extra, /destino ou valor/, (t) => { t.outputs[0].addr = ladrao; }); await tenta(extra, /destino ou valor/, (t) => { t.outputs[0].type = 2; });
    await tenta(extra, /destino ou valor/, (t) => { t.outputs[0].value -= 1; }); await tenta(extra, /destino ou valor/, (t) => { t.outputs[0].value += 1; });
    await tenta(extra, /prova do segundo depósito inválida/, (t) => { t.morta = encodeTx({ ...T.tx, devolucao: { type: 1, addr: ladrao } }, false); t.outputs[0].addr = ladrao; });
    await tenta(extra, /prova do segundo depósito inválida/, (t) => { t.sigs = [t.sigs[0].slice()]; t.sigs[0][9] ^= 1; }); await tenta(extra, /prova do segundo depósito inválida/, null, 1);
    const alheia = await moedaSimples(c, 191); await vazios(c, 3); await tenta([alheia], /prova do segundo depósito inválida/); await tenta([...extra, alheia], /mesmo endereço/);
    const antes = soma(c), V = await segundoDeposito(T, 0, extra), r = await c.addTx(V.bytes); assert.equal(r.status, 'aceita', r.reason); assert.equal(r.fee, 150_000);
    const t = await c.template((await chave(192)).addr); aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); assert.equal(soma(c), antes + 50 * COIN, 'nada criado, nada perdido');
    recusado(await minerar(c, { txs: [V.bytes] }), /inexistente/); if (!confirmado) aceito(await minerar(c, { txs: [T.bytes] })); void ms;
    aceito(await minerar(c, { txs: [(await pagar([{ txid: V.id, idx: 0, value: 15 * COIN - 150_000, k: await chave(160) }], [await simples(193, 15 * COIN - 150_000)])).bytes] }));
  }
});

await test('sem devolução assinada: continua como hoje; devolução para o mesmo endereço: recusada, senão a taxa se repetiria sem fim', async () => {
  for (const [d, m] of [[null, /não traz endereço/], [100, /mesmo endereço/]]) { const { c, T, extra } = await cenario([COIN], d), x = await segundoDeposito(T, 0, extra); recusado(await minerar(c, { txs: [x.bytes] }), m); assert.match((await c.addTx(x.bytes)).reason, m); }
});

await test('moeda de raiz não sai por aqui; recompensa de mineração espera amadurecer; antes da ativação, recusado', async () => {
  const { c, T } = await cenario([COIN]), R = await criarRaiz(new Uint8Array(32).fill(6), 3), d = await moedaSimples(c, 120); await vazios(c, 3); aceito(await minerar(c, { txs: [(await pagar([d], [saidaRaiz(R, 50 * COIN)])).bytes] })); await vazios(c, 12);
  recusado(await minerar(c, { txs: [(await segundoDeposito(T, 0, [moedasDaRaiz(c, R)[0]])).bytes] }), /chave da entrada|tipo de entrada/);
  const r = aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: (await chave(100)).addr }] })), V = await segundoDeposito(T, 0, [{ txid: r.cbId, idx: 0, value: 50 * COIN }]); recusado(await minerar(c, { txs: [V.bytes] }), /amadurec/); await vazios(c, 3); aceito(await minerar(c, { txs: [V.bytes] }));
  const n = await nova(); await vazios(n, 3); assert.match((await n.addTx(V.bytes)).reason, /ainda não está ativo/); recusado(await minerar(n, { txs: [V.bytes] }), /./);
});

await test('255 depósitos de uma vez, com uma assinatura só', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const m = await moedaSimples(c, 100), os = [await moedaSimples(c, 101), await moedaSimples(c, 102)]; await vazios(c, 3); const T = await gastarRaiz([m], [await simples(150, 50 * COIN)], { devolucao: await devolucaoEm(160) });
  const extra = [...await mandar(c, os[0], (await chave(100)).addr, Array(200).fill(10_000)), ...await mandar(c, os[1], (await chave(100)).addr, Array(55).fill(10_000))], V = await segundoDeposito(T, 0, extra); aceito(await minerar(c, { txs: [V.bytes] })); console.log(`    ${V.bytes.length} bytes para 255 depósitos; ${(await segundoDeposito(T, 0, extra.slice(0, 1))).bytes.length} para um`);
});

await test('dois aparelhos (2FA): a prova leva as duas assinaturas', async () => {
  const { twoFactorAddress, sighash } = await import('../src/core/tx.js'), { wotsKeygen, wotsSign } = await import('../src/core/wots.js');
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const s = new Uint8Array(32).fill(8), dono = await twoFactorAddress((await wotsKeygen(s, 0)).address, (await wotsKeygen(s, 1)).address), cb = async () => { const r = aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: dono, type: 2 }] })); return { txid: r.cbId, idx: 0, value: 50 * COIN }; };
  const a = await cb(), b = await cb(); await vazios(c, 3); const tx = { version: 2, coinbase: null, grupos: [], devolucao: await devolucaoEm(160), inputs: [{ prevTxid: fromHex(a.txid), prevIndex: 0, sigs: [new Uint8Array(1120), new Uint8Array(1120)] }], outputs: [await simples(150, 50 * COIN)] }, dg = await sighash(await txidOf(tx), 0);
  tx.inputs[0].sigs = [await wotsSign(s, 0, dg), await wotsSign(s, 1, dg)]; const V = await segundoDeposito({ tx }, 0, [b]); assert.deepEqual(encodeTx(ler(V.bytes)), V.bytes); aceito(await minerar(c, { txs: [V.bytes] }));
});

await test('carteira: depósitos que nunca param; a devolução também recebe duas vezes, e nada fica para trás', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); const os = []; for (let i = 0; i < 4; i++) os.push(await moedaSimples(c, 20 + i)); await vazios(c, 5);
  await incluir(c, (await w.pay(c, (await chave(11)).addr, 49 * COIN, 1000)).bytes); let taxas = 0, entrou = 0;
  const recolher = async () => { for (const b of await w.destravarPresas(c)) { taxas += w.taxaDasTravadas(c); await incluir(c, b); } };
  await mandar(c, os[0], addr, [3 * COIN, 4 * COIN]); entrou += 7 * COIN; await recolher(); await mandar(c, os[1], addr, [5 * COIN]); entrou += 5 * COIN; await recolher();
  assert.equal(w.balance(c).spendable, COIN - 1000 + entrou - taxas, 'duas moedas no mesmo endereço de devolução');
  await incluir(c, (await w.pay(c, (await chave(12)).addr, 6 * COIN, 1000)).bytes); assert.ok(w.balance(c).travado > 4 * COIN, 'a segunda moeda da devolução continua à vista'); await recolher();
  assert.equal(w.balance(c).travado, 0); assert.equal(w.balance(c).spendable, COIN - 2000 + entrou - taxas - 6 * COIN); await incluir(c, (await w.pay(c, (await chave(13)).addr, w.balance(c).spendable - 1000, 1000)).bytes); assert.equal(w.balance(c).spendable, 0);
});

await test('carteira só com as 17 palavras: recupera antes e depois, mesmo se só a devolução (versão 4) mostra o pagamento', async () => {
  const LOJA = await criarRaiz(new Uint8Array(32).fill(5), 3), refeita = async (w, c) => { const x = new KeyWallet(memoryKeyStore()); await x.restore(w.phrase, c); await x.recuperarRaizes(c); await x.sincronizarRaizes(c); return x; };
  for (const morre of [false, true]) {
    const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); const o = await moedaSimples(c, 20); await vazios(c, 5);
    const p = await w.pay(c, LOJA.endereco, 20 * COIN, 1000, { toType: 3 });
    if (morre) { c.raizes.set(`3:${toHex(LOJA.endereco)}`, { comum: 512, coinbase: 0 }); await incluir(c, (await w.destravarPresas(c))[0]); } else await incluir(c, p.bytes);
    await mandar(c, o, addr, [10 * COIN]); delete w.state.gastosDeRaiz[p.txidHex]; // guardado só por 1.000 blocos: a cadeia basta
    const x = await refeita(w, c), a = await x.destravarPresas(c), b = await w.destravarPresas(c); assert.equal(x.balance(c).travado, 10 * COIN); assert.equal(a.length, 1); if (!morre) assert.deepEqual(a, b); await incluir(c, a[0]);
    const y = await refeita(w, c), total = (morre ? 50 * COIN - 500_000 : 30 * COIN - 1000) + 10 * COIN - 100_000; await x.sincronizarRaizes(c); for (const k of [y, x]) assert.equal(k.balance(c).spendable, total, `morre=${morre}`);
  }
});

await test('carteira: corpo guardado alterado nunca é assinado; pagamento de antes da ativação não promete recuperação', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const addr = await w.minerAddress(); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr }] })); const o = await moedaSimples(c, 20); await vazios(c, 5);
  const p = await w.pay(c, (await chave(11)).addr, 20 * COIN, 1000); await incluir(c, p.bytes); await mandar(c, o, addr, [COIN]); const b = Buffer.from(w.state.gastosDeRaiz[p.txidHex], 'base64'); b[b.length - 1] ^= 1; w.state.gastosDeRaiz[p.txidHex] = b.toString('base64'); assert.equal((await w.destravarPresas(c)).length, 0);
  const n = await nova(), v = await carteira(), end = await v.minerAddress(); aceito(await minerar(n, { cb: [{ value: 50 * COIN, addr: end }] })); const q = await moedaSimples(n, 21); await vazios(n, 4); aceito(await minerar(n, { txs: [(await v.pay(n, (await chave(11)).addr, 20 * COIN, 1000)).bytes], taxas: 1000 })); await mandar(n, q, end, [COIN]); await vazios(n, ATIVA_EM); assert.equal(v.balance(n).travado, 0); assert.equal((await v.destravarPresas(n)).length, 0);
});

await test('carteira: taxa mostrada é a cobrada; recompensa verde não atrasa as outras; registro antigo (sem saber qual pagamento) também recupera', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM - 1); const ends = [await w.minerAddress()]; aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: ends[0] }] })); ends.push(await w.newAddress()); aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: ends[1] }] })); const os = [await moedaSimples(c, 20), await moedaSimples(c, 21)]; await vazios(c, 5);
  await incluir(c, (await w.pay(c, (await chave(11)).addr, 90 * COIN, 1000)).bytes); for (const [i, o] of os.entries()) await mandar(c, o, ends[i], [9_999]);
  const antes = w.balance(c).spendable, mostrada = w.taxaDasTravadas(c); for (const k of Object.values(w.state.keys)) if (k.used) k.used = true;
  aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: ends[0] }] })); const v = await w.destravarPresas(c); assert.equal(v.length, 2); let cobrada = 0; for (const b of v) { assert.equal(ler(b).inputs.length, 1, 'a recompensa verde fica para depois'); const r = await c.addTx(b); assert.equal(r.status, 'aceita', r.reason); cobrada += r.fee; }
  assert.equal(cobrada, mostrada); const m = await c.template((await chave(900)).addr); aceito(await minerar(c, { txs: m.txs.slice(1), taxas: m.fees })); await vazios(c, 3); for (const b of await w.destravarPresas(c)) await incluir(c, b);
  assert.equal(w.balance(c).travado, 0); assert.equal(w.balance(c).spendable, antes + 2 * 9_999 - cobrada + 50 * COIN - 500_000);
});

await test('sorteio: depósitos repetidos, ramos que ganham e perdem; reconstrução completa e incremental iguais, e o total fecha', async () => {
  const SEMENTES = Number(process.env.RAIZ_SEMENTES ?? 3); let recuperadas = 0, reorgs = 0, negadas = 0, pagas = 0;
  for (let s = 1; s <= SEMENTES; s++) {
    let x = s * 2654435761 >>> 0; const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const A = await nova(), B = await nova(); B.incrementalReorg = true; B.undoDepth = 3 + Math.floor(rnd() * 30);
    const dar = async (op) => { const b = await bloco(A, op), antes = A.tipHex, ra = await A.addBlock(b.bytes), rb = await B.addBlock(b.bytes); assert.equal(ra.status, rb.status); assert.equal(ra.reason, rb.reason); assert.equal(resumo(A), resumo(B)); if (op.pai && op.pai.hex !== antes && A.tipHex === ra.hex) reorgs++; return { ...ra, cbId: b.cbId, entry: A.entries.get(ra.hex) }; };
    const moedas = [], Ts = new Map(), madura = (m) => { const u = A.utxo.get(`${m.txid}:${m.idx}`); return u && A.height + 1 - u.height >= 3; };
    // só 8 endereços: quase toda recompensa cai num endereço que já recebeu
    const minera = async (op) => { const n = 400 + Math.floor(rnd() * 8) + 8 * s, k = await chave(n), r = await dar({ ...op, cb: [{ value: 50 * COIN, addr: k.addr }] }); if (r.status === 'aceito') moedas.push({ txid: r.cbId, idx: 0, value: 50 * COIN, k, n }); return r; };
    for (let i = 0; i < 110; i++) {
      if (rnd() < 0.08 && A.height > ATIVA_EM + 12) { const fundo = 1 + Math.floor(rnd() * 8); let pai = A.entryAt(A.height - fundo); for (let n = 0; n <= fundo; n++) { const r = await minera({ pai }); if (r.status !== 'aceito') break; pai = r.entry; } continue; }
      const txs = []; let tipo = null; const prontas = moedas.filter(madura);
      if (A.height + 1 >= ATIVA_EM && prontas.length && rnd() < 0.8) {
        const m = prontas[Math.floor(rnd() * prontas.length)], T = Ts.get(m.n);
        if (!T) { const novo = await gastarRaiz([m], [await simples(480, m.value)], { devolucao: await devolucaoEm(490 + m.n % 8) }); Ts.set(m.n, { T: novo, m }); if (rnd() < 0.7) { txs.push(novo.bytes); tipo = 'paga'; } }
        else { const outras = prontas.filter((y) => y.n === m.n && (rnd() < 0.05 || y !== T.m)); if (outras.length) { let V = null; try { V = await segundoDeposito(T.T, 0, outras); decodeTx(V.bytes, 0, { raiz: true }); } catch { V = null; assert.ok(outras.includes(T.m)); } if (V) { if (rnd() < 0.1) V.bytes[V.bytes.length - 1] ^= 1; txs.push(V.bytes); tipo = 'volta'; } } }
      }
      const total = soma(A), r = await minera({ txs }); if (r.status !== 'aceito') { negadas++; continue; } if (tipo === 'volta') recuperadas++; if (tipo === 'paga') pagas++; assert.ok(soma(A) <= total + 50 * COIN);
    }
    A._rebuildFull(); assert.equal(resumo(A), resumo(B)); assert.ok(soma(A) <= A.mined);
  }
  console.log(`    ${reorgs} reorganizações, ${pagas} pagamentos, ${recuperadas} recuperações, ${negadas} blocos recusados nos dois lados`); assert.ok(recuperadas > 3 && negadas > 0 && pagas > 3 && reorgs > 3);
});

console.log(`\n${passed} testes do Endereço Raiz (parte 9, segundo depósito) passaram`);
