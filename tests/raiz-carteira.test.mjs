// Endereço Raiz · parte 3: a carteira (docs/ENDERECO-RAIZ.md, seção 10). Decisões de 23/12/2026: troco em endereço de
// uso único, livre na hora; raiz de 1.024 na carteira comum; recuperação em etapas, sem esconder o que falta procurar.
// Rode com: node tests/raiz-carteira.test.mjs
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { criarRaiz, resumirRaiz, abrirRaiz, multiprova } from '../src/core/raiz.js';
import { decodeTx } from '../src/core/tx.js';
import { wotsLookupAddress } from '../src/core/wots.js';
import { deriveMaster } from '../src/core/seed.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { COIN, NET, ATIVA_EM, nova, chave, minerar, vazios, moedaSimples, pagar, saidaRaiz } from './raiz-util.mjs';

let passed = 0;
async function test(name, fn) { const t0 = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); }
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const carteira = async () => { const w = new KeyWallet(memoryKeyStore()); await w.createNew(); return w; };
const total = (w, c) => { const b = w.balance(c); return b.spendable + b.immature + b.incoming; };
const incluir = async (c, bytes) => { const r = await c.addTx(bytes); assert.equal(r.status, 'aceita', r.reason); const t = await c.template((await chave(900)).addr); aceito(await minerar(c, { txs: t.txs.slice(1), taxas: t.fees })); };
const ler = (b) => decodeTx(b, 0, { raiz: true }).tx;
let serie = 1000;
/** Paga `valores` ao endereço de raiz da carteira, num bloco. */
async function receber(c, r, valores) {
  const m = await moedaSimples(c, serie++); await vazios(c, 3);
  const resto = m.value - valores.reduce((s, v) => s + v, 0);
  aceito(await minerar(c, { txs: [(await pagar([m], [...valores.map((v) => saidaRaiz(r, v)), ...(resto ? [{ value: resto, addr: (await chave(901)).addr }] : [])])).bytes] }));
}
const alvo = (r) => ({ tipo: r.tipo, endereco: fromHex(r.addr) });

await test('resumo da raiz: 1 KB, sem segredo, e abre qualquer chave recalculando só 32', async () => {
  const m = await deriveMaster(new Uint8Array(32).fill(9)), R = await criarRaiz(m, 3), z = resumirRaiz(R);
  assert.ok(JSON.stringify(z).length < 2200); assert.ok(!JSON.stringify(z).includes(toHex(R.mestra)));
  const a = await abrirRaiz(m, JSON.parse(JSON.stringify(z)), [0, 31, 32, 777]);
  for (const i of [0, 31, 32, 777]) assert.deepEqual(a.caminho(i), R.caminho(i));
  assert.deepEqual(multiprova(a, [0, 31, 32, 777]), multiprova(R, [0, 31, 32, 777]));
  await assert.rejects(abrirRaiz(new Uint8Array(32), z, [0]), /não é desta carteira/);
});

await test('antes da ativação: nenhuma raiz, troco como hoje', async () => {
  const c = await nova({ ...NET, raiz: null }), w = await carteira();
  aceito(await minerar(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] })); await vazios(c, 5);
  assert.equal(await w.garantirRaiz(c), null); assert.equal(w.state.raizes, undefined);
  const n = w.state.nextKey, p = await w.pay(c, (await chave(902)).addr, 1 * COIN);
  assert.equal(w.state.nextKey, n + 1, 'troco usa a próxima chave da lista'); assert.equal(ler(p.bytes).version, undefined);
});

let c, w, frase;
await test('receber na raiz e gastar: 12 blocos de espera na entrada, troco livre na hora', async () => {
  c = await nova(); w = await carteira(); frase = w.phrase;
  await vazios(c, ATIVA_EM - 1);
  const r = await w.garantirRaiz(c);
  assert.equal(r.tipo, 3); assert.deepEqual(await w.garantirRaiz(c), r, 'não cria outra à toa');
  await receber(c, alvo(r), [30 * COIN, 10 * COIN]);
  assert.equal(w.balance(c).spendable, 0); assert.equal(total(w, c), 40 * COIN, 'aparece antes de poder ser gasto');
  await assert.rejects(w.pay(c, (await chave(903)).addr, COIN), /Saldo disponível insuficiente/);
  await vazios(c, 11);
  assert.equal(w.balance(c).spendable, 40 * COIN);
  const n = w.state.nextKey, p = await w.pay(c, (await chave(903)).addr, 35 * COIN, 1000);
  const tx = ler(p.bytes);
  assert.equal(tx.version, 2); assert.equal(tx.inputs.length, 2); assert.equal(tx.outputs[1].type, 1);
  assert.equal(w.state.nextKey, n, 'o troco não gasta a lista');
  await incluir(c, p.bytes);
  assert.equal(w.balance(c).spendable, 5 * COIN - 1000, 'troco livre no bloco seguinte');
  const q = await w.pay(c, (await chave(904)).addr, 1 * COIN, 1000); // gasta o troco
  await incluir(c, q.bytes);
  assert.equal(total(w, c), 4 * COIN - 2000);
});

await test('pagar para uma raiz: o mesmo endereço recebe duas vezes; o de uso único continua recusado', async () => {
  const outra = await carteira(), r = await outra.garantirRaiz(c);
  await receber(c, alvo(await w.garantirRaiz(c)), [20 * COIN, 20 * COIN]); await vazios(c, 12);
  for (let i = 0; i < 2; i++) { const p = await w.pay(c, fromHex(r.addr), 2 * COIN, 1000, { toType: r.tipo }); await incluir(c, p.bytes); }
  assert.equal(total(outra, c), 4 * COIN);
  await assert.rejects(w.pay(c, (await chave(903)).addr, COIN), /já recebeu um pagamento/);
});

await test('dois aparelhos: o mesmo pedido dá os mesmos bytes; o segundo pagamento nunca reassina a mesma chave', async () => {
  await vazios(c, 12);
  const b = new KeyWallet(memoryKeyStore()); await b.restore(frase, c); await b.recuperarRaizes(c);
  assert.equal(total(b, c), total(w, c));
  const dest = (await chave(905)).addr;
  const pa = await w.pay(c, dest, 3 * COIN, 1000), pb = await b.pay(c, dest, 3 * COIN, 1000);
  assert.deepEqual(pa.bytes, pb.bytes);
  await incluir(c, pa.bytes);
  const antes = new Set(ler(pa.bytes).inputs.map((i) => `${toHex(i.prevTxid)}:${i.prevIndex}`));
  const p2 = await b.pay(c, (await chave(906)).addr, 1 * COIN, 1000);
  for (const i of ler(p2.bytes).inputs) assert.ok(!antes.has(`${toHex(i.prevTxid)}:${i.prevIndex}`));
  await incluir(c, p2.bytes);
  await w.sincronizarRaizes(c); await b.sincronizarRaizes(c); // a tela chama a cada bloco
  assert.equal(total(b, c), total(w, c), 'o outro aparelho acompanha pela cadeia, inclusive o troco');
});

await test('recuperação só com as 17 palavras: acha tudo, avisa enquanto procura e retoma do ponto em que parou', async () => {
  const novo = new KeyWallet(memoryKeyStore()); await novo.restore(frase, c);
  assert.equal(novo.procurandoRaizes, true);
  assert.ok(total(novo, c) < total(w, c), 'ainda falta procurar');
  await assert.rejects(novo.recuperarRaizes(c, { onProgress: ({ fracao }) => { if (fracao > 0.3) throw new Error('app fechado'); } }), /app fechado/);
  assert.equal(novo.procurandoRaizes, true);
  await novo.recuperarRaizes(c);
  assert.equal(novo.procurandoRaizes, false);
  assert.equal(total(novo, c), total(w, c)); assert.equal(novo.balance(c).spendable, w.balance(c).spendable);
  const p = await novo.pay(c, (await chave(907)).addr, 1 * COIN, 1000); await incluir(c, p.bytes); await w.sincronizarRaizes(c);
  assert.equal(total(novo, c), total(w, c));
  // carteira que nunca usou raiz: termina e não inventa nada
  const vaziaOutra = await carteira(), v = new KeyWallet(memoryKeyStore()); await v.restore(vaziaOutra.phrase, c); await v.recuperarRaizes(c);
  assert.equal(total(v, c), 0); assert.equal(v.procurandoRaizes, false);
});

await test('raiz pela metade: cria a próxima, a antiga continua gastável, e a recuperação acha as duas', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1);
  const r0 = await x.garantirRaiz(d);
  await receber(d, alvo(r0), Array(200).fill(1000)); assert.equal((await x.garantirRaiz(d)).conta, 0);
  await receber(d, alvo(r0), Array(56).fill(1000));
  const r1 = await x.garantirRaiz(d); assert.equal(r1.conta, 1); assert.notEqual(r1.addr, r0.addr);
  await receber(d, alvo(r1), [7 * COIN]); await vazios(d, 12);
  const y = new KeyWallet(memoryKeyStore()); await y.restore(x.phrase, d); await y.recuperarRaizes(d);
  assert.equal(total(y, d), 256 * 1000 + 7 * COIN); assert.equal((await y.garantirRaiz(d)).conta, 1);
  // quando bastam, junta as pequenas
  const q = await y.pay(d, (await chave(909)).addr, 30_000, 0); assert.equal(ler(q.bytes).inputs.length, 30); await incluir(d, q.bytes);
  // 40 moedas pequenas não bastam: usa as maiores, em vez de dizer que falta saldo
  const p = await y.pay(d, (await chave(908)).addr, 6 * COIN, 0); assert.equal(ler(p.bytes).inputs.length, 1); await incluir(d, p.bytes);
  assert.equal(total(y, d), 256 * 1000 + 1 * COIN - 30_000);
});

await test('reorganização funda: a carteira não reassina, destrava sozinha e gasta depois', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1);
  const r = alvo(await x.garantirRaiz(d));
  const a = await moedaSimples(d, 950), b = await moedaSimples(d, 951); await vazios(d, 3);
  const tA = await pagar([a], [saidaRaiz(r, 1 * COIN), { value: 49 * COIN, addr: (await chave(952)).addr }]), tB = await pagar([b], [saidaRaiz(r, 50 * COIN)]);
  const desvio = d.tip;
  aceito(await minerar(d, { txs: [tA.bytes] })); aceito(await minerar(d, { txs: [tB.bytes] }));
  await vazios(d, 11);
  const p = await x.pay(d, (await chave(953)).addr, 1 * COIN); aceito(await minerar(d, { txs: [p.bytes] })); // chave 0
  let pai = desvio; for (const txs of [[tB.bytes], [tA.bytes], ...Array(16).fill([])]) pai = aceito(await minerar(d, { pai, txs })).entry;
  assert.equal(d.tipHex, pai.hex);
  const outroAparelho = new KeyWallet(memoryKeyStore()); await outroAparelho.restore(x.phrase, d); await outroAparelho.recuperarRaizes(d);
  for (const k of [x, outroAparelho]) {
    const s = k.balance(d); assert.equal(s.spendable, 1 * COIN, 'os 50 BLUN presos não são oferecidos'); assert.equal(s.travado, 50 * COIN);
    await assert.rejects(k.pay(d, (await chave(954)).addr, 40 * COIN), /insuficiente/);
  }
  const [v3] = await x.destravarPresas(d); const [v3b] = await outroAparelho.destravarPresas(d);
  assert.deepEqual(v3, v3b); await incluir(d, v3);
  assert.equal((await x.destravarPresas(d)).length, 0);
  await vazios(d, 11);
  assert.equal(x.balance(d).spendable, 51 * COIN - 50 * COIN / 10_000);
  const q = await x.pay(d, (await chave(954)).addr, 40 * COIN); await incluir(d, q.bytes);
});

await test('moeda parada: continua à vista, é recuperada sozinha, também no aparelho que só tem as 17 palavras', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1);
  const r = alvo(await x.garantirRaiz(d)), ms = []; for (let i = 0; i < 3; i++) ms.push(await moedaSimples(d, 970 + i)); await vazios(d, 3);
  const dep = async (i, v) => (await pagar([ms[i]], [saidaRaiz(r, v * COIN), { value: (50 - v) * COIN, addr: (await chave(975 + i)).addr }])).bytes, A = await dep(0, 5), B = await dep(1, 10), E = await dep(2, 1);
  aceito(await minerar(d, { txs: [A] })); const desvio = d.tip; aceito(await minerar(d, { txs: [B] })); aceito(await minerar(d, { txs: [E] })); await vazios(d, 12);
  const p = await x.pay(d, (await chave(980)).addr, 15 * COIN, 1000); assert.equal(ler(p.bytes).inputs.length, 3); aceito(await minerar(d, { txs: [p.bytes], taxas: 1000 }));
  let pai = desvio; for (const txs of [[E], [B], ...Array(18).fill([])]) pai = aceito(await minerar(d, { pai, txs })).entry;
  const so17 = new KeyWallet(memoryKeyStore()); await so17.restore(x.phrase, d); await so17.recuperarRaizes(d);
  const reaberta = new KeyWallet({ load: () => JSON.parse(JSON.stringify(x.state)), save() {}, clear() {} });
  for (const k of [x, so17, reaberta]) { await k.sincronizarRaizes(d); const s = k.balance(d); assert.equal(s.spendable, 0); assert.equal(s.travado, 16 * COIN, 'os 16 BLUN aparecem'); }
  const v = await x.destravarPresas(d); assert.equal(v.length, 3); assert.deepEqual(await so17.destravarPresas(d), v, 'os dois aparelhos fazem igual'); assert.deepEqual(await reaberta.destravarPresas(d), v);
  for (const b of v) assert.equal((await d.addTx(b)).status, 'aceita'); assert.equal(total(x, d), 16 * COIN - 160_000, 'na fila, aparece como a receber');
  const t = d.template((await chave(981)).addr); aceito(await minerar(d, { txs: (await t).txs.slice(1), taxas: (await t).fees })); await vazios(d, 12);
  assert.equal(x.balance(d).spendable, 16 * COIN - 160_000); await incluir(d, (await x.pay(d, (await chave(982)).addr, 15 * COIN, 1000)).bytes);
});

await test('pagamento que ainda vale: a moeda aparece como aguardando, e a carteira não tenta destravar', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1); await receber(d, alvo(await x.garantirRaiz(d)), [30 * COIN]); await vazios(d, 12);
  await x.pay(d, (await chave(985)).addr, 10 * COIN, 1000); // assinado, nunca enviado
  const s = x.balance(d); assert.deepEqual([s.spendable, s.travado, s.aguardando], [0, 0, 30 * COIN]); assert.equal((await x.destravarPresas(d)).length, 0);
});

await test('nada é assinado para um destino que a rede recusaria: valor abaixo do mínimo, raiz cheia, contando a fila', async () => {
  const d = await nova(), x = await carteira(), outra = await criarRaiz(new Uint8Array(32).fill(3), 3); await vazios(d, ATIVA_EM - 1);
  const m = await moedaSimples(d, 995), n = await moedaSimples(d, 996); await receber(d, alvo(await x.garantirRaiz(d)), [30 * COIN]); await vazios(d, 12);
  const paga = (v) => x.pay(d, outra.endereco, v, 1000, { toType: 3 }), k = `3:${toHex(outra.endereco)}`, intacta = () => { assert.equal(x.balance(d).spendable, 30 * COIN); assert.deepEqual(x.state.paymentIntents ?? [], []); assert.deepEqual(x.state.chavesDeRaiz ?? {}, {}); };
  await assert.rejects(paga(COIN / 100 - 1), /pelo menos 0,01 BLUN/); intacta();
  { const y = await pagar([m], [saidaRaiz(outra, COIN / 100 - 1), { value: 49 * COIN, addr: (await chave(986)).addr }]), r = await d.addTx(y.bytes); assert.equal(r.status, 'inválida'); assert.match(r.reason, /abaixo do mínimo/); }
  d.raizes.set(k, { comum: 512, coinbase: 0 }); await assert.rejects(paga(COIN), /já recebeu todos os pagamentos/); intacta();
  d.raizes.set(k, { comum: 510, coinbase: 0 }); for (const y of [m, n]) assert.equal((await d.addTx((await pagar([y], [saidaRaiz(outra, 50 * COIN)])).bytes)).status, 'aceita');
  await assert.rejects(paga(COIN), /já recebeu todos os pagamentos/); intacta();
  d.raizes.set(k, { comum: 509, coinbase: 0 }); assert.equal((await d.addTx((await paga(COIN / 100)).bytes)).status, 'aceita');
});

await test('histórico: o destravamento aparece com o valor que voltou, não como envio de zero', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1); const r = alvo(await x.garantirRaiz(d)), a = await moedaSimples(d, 997); await vazios(d, 3);
  const dep = await pagar([a], [saidaRaiz(r, 50 * COIN)]); aceito(await minerar(d, { txs: [dep.bytes] })); await vazios(d, 12);
  const outra = await criarRaiz(new Uint8Array(32).fill(3), 3); await x.pay(d, outra.endereco, 20 * COIN, 1000, { toType: 3 }); d.raizes.set(`3:${toHex(outra.endereco)}`, { comum: 512, coinbase: 0 });
  assert.equal(x.balance(d).travado, 50 * COIN); const [v] = await x.destravarPresas(d); await incluir(d, v);
  const h = x.history(d).find((y) => y.kind === 'destravado'); assert.deepEqual([h.value, h.fee], [50 * COIN - 500_000, 500_000]); assert.equal(x.history(d).some((y) => y.kind === 'enviado'), false);
});

await test('escolha das moedas: um tipo só sempre que basta; mistura só quando precisa, e nunca falta saldo por isso', async () => {
  const d = await nova(), x = await carteira(); await vazios(d, ATIVA_EM - 1); await receber(d, alvo(await x.garantirRaiz(d)), [20 * COIN, 10 * COIN]);
  const m = await moedaSimples(d, 990); await vazios(d, 3); aceito(await minerar(d, { txs: [(await pagar([m], [{ value: 15 * COIN, addr: (await x.receiveAddresses(d, 1))[0] }, { value: 35 * COIN, addr: (await chave(991)).addr }])).bytes] })); await vazios(d, 12);
  const tipos = async (v) => { const y = new KeyWallet(memoryKeyStore()); y.state = JSON.parse(JSON.stringify(x.state)); y.master = x.master; return ler((await y.pay(d, (await chave(992)).addr, v * COIN, 1000)).bytes).inputs.map((i) => (i.chave === undefined ? 'comum' : 'raiz')).sort().join(); };
  assert.equal(await tipos(5), 'comum'); assert.equal(await tipos(14), 'comum'); assert.equal(await tipos(25), 'raiz,raiz'); assert.equal(await tipos(40), 'comum,raiz,raiz');
});

await test('queda no meio: pagamento guardado antes de assinar é retomado com os mesmos bytes', async () => {
  await vazios(c, 12); await receber(c, alvo(await w.garantirRaiz(c)), [9 * COIN]); await vazios(c, 12);
  const loja = memoryKeyStore(); loja.save(w.state);
  const igual = new KeyWallet(loja), dest = (await chave(960)).addr;
  let gravacoes = 0; const salvar = loja.save; loja.save = (o) => { if (++gravacoes > 1) throw new Error('caiu'); salvar(o); };
  await assert.rejects(igual.pay(c, dest, 8 * COIN, 500, { channel: 'internet' }), /caiu/);
  loja.save = salvar;
  const depois = new KeyWallet(loja), [pend] = depois.pendingPayments('internet');
  const p = await depois.resumePayment(c, pend.txidHex, 'internet');
  assert.deepEqual(p.bytes, (await w.pay(c, dest, 8 * COIN, 500, { channel: 'internet' })).bytes);
  await incluir(c, p.bytes);
});

await test('nada secreto no armazenamento: a chave gravada não assina sozinha, e com senha a carteira paga e destranca igual', async () => {
  const s = JSON.parse(JSON.stringify(w.state)), trocos = Object.entries(s.keys).filter(([, k]) => k.troco);
  assert.ok(trocos.length > 0);
  for (const [addr, k] of trocos) for (const i of [0, 1]) assert.notEqual(toHex(await wotsLookupAddress(fromHex(k.troco), i)), addr, 'o gravado seria a chave secreta');
  const loja = memoryKeyStore(), t = new KeyWallet(loja); t.state = s; t.master = fromHex(s.masterHex);
  await t.setPin('123456'); const mestra = toHex(w.master); t.closeSession();
  assert.ok(!JSON.stringify(loja.load()).includes(mestra));
  await assert.rejects(t.pay(c, (await chave(961)).addr, COIN), /trancada/); await assert.rejects(t.destravarPresas(c), /trancada/);
  await t.unlock('123456'); const p = await t.pay(c, (await chave(961)).addr, 1000); await incluir(c, p.bytes);
});

console.log(`\n${passed} testes do Endereço Raiz (parte 3, carteira) passaram`);
