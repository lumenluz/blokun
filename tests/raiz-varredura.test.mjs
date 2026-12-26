// Blocos que chegam ou mudam de ramo enquanto a carteira procura os próprios trocos (achado 1 do laudo de 26/12/2026):
// depois de sincronizar, dois aparelhos com as mesmas 17 palavras e a mesma ponta têm de mostrar o mesmo saldo.
// Rode com: node tests/raiz-varredura.test.mjs
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { ATIVA_EM, bloco, chave, COIN, nova, vazios } from './raiz-util.mjs';

let ok = 0; const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };
/** Cadeia que troca de versão no meio da leitura: quando a carteira lê o bloco `gatilho`, `depois` passa a valer. */
const trocaAoLer = (passos) => {
  let i = 0; const atual = () => passos[i].c;
  return new Proxy({}, { get: (_, k) => { const c = atual(), v = c[k];
    if (k === 'entries') return new Proxy(v, { get: (m, q) => (q === 'get' ? (hex) => { const e = m.get(hex); if (passos[i].ate && hex === passos[i].ate) i++; return e; } : typeof m[q] === 'function' ? m[q].bind(m) : m[q]) });
    return typeof v === 'function' ? v.bind(c) : v; } });
};
const copia = async (c, ate = c.height) => { const d = await nova(); for (let h = 1; h <= ate; h++) assert.equal((await d.addBlock(c.entryAt(h).bytes)).status, 'aceito'); return d; };
const incluir = async (c, txs) => { const b = await bloco(c, { txs: txs.map((x) => x.bytes) }), r = await c.addBlock(b.bytes); assert.equal(r.status, 'aceito', r.reason); };
const visto = (w, c) => { const b = w.balance(c); return { livre: b.spendable, espera: b.immature, travado: b.travado, moedas: Object.keys(w.state.keys).filter((a) => [...c.utxo.values()].some((u) => u.addrHex === a)).length }; };

// a carteira tem 50 BLUN num endereço de uso único e já conhece a cadeia
const c = await nova(); await vazios(c, ATIVA_EM); const w = new KeyWallet(memoryKeyStore()); await w.createNew();
{ const b = await bloco(c, { cb: [{ value: 50 * COIN, addr: await w.minerAddress() }] }); assert.equal((await c.addBlock(b.bytes)).status, 'aceito'); } await vazios(c, 13);
const outro = async (cadeia) => { const x = new KeyWallet(memoryKeyStore()); await x.restore(w.phrase, cadeia); if (x.procurandoRaizes) await x.recuperarRaizes(cadeia); return x; };
const pagar = async (n, v) => w.pay(c, (await chave(700 + n)).addr, v * COIN, 1000);

await t('um bloco com o meu pagamento chega durante a leitura: o troco aparece, igual a quem restaura do zero', async () => {
  const antes = await copia(c), b = await outro(antes); await vazios(antes, 1); // um bloco a ler
  const depois = await copia(antes); const p = await pagar(1, 20); await incluir(depois, [p]);
  const viva = trocaAoLer([{ c: antes, ate: antes.tipHex }, { c: depois }]);
  await b.sincronizarRaizes(viva); await b.sincronizarRaizes(depois);
  const certo = visto(await outro(depois), depois); assert.equal(certo.livre + certo.espera, 30 * COIN - 1000); assert.deepEqual(visto(b, depois), certo);
  await incluir(c, [p]);
});
await t('o ramo muda durante a leitura: o pagamento que só existe no ramo novo é achado', async () => {
  await vazios(c, 13); const base = await copia(c), b = await outro(base), velho = await copia(base), novo = await copia(base), p = await pagar(2, 5);
  await vazios(velho, 2); await incluir(novo, [p]); await vazios(novo, 3);
  for (const ate of [velho.entryAt(base.height + 1).hex, velho.tipHex]) {
    const x = await outro(base), viva = trocaAoLer([{ c: velho, ate }, { c: novo }]); await x.sincronizarRaizes(viva); await x.sincronizarRaizes(novo);
    assert.deepEqual(visto(x, novo), visto(await outro(novo), novo));
  }
  await b.sincronizarRaizes(velho); await b.sincronizarRaizes(novo); assert.deepEqual(visto(b, novo), visto(await outro(novo), novo), 'troca de ramo entre duas leituras');
  await incluir(c, [p]);
});
await t('chegam vários blocos, um em cada leitura, com pagamento em cima de pagamento', async () => {
  await vazios(c, 13); const base = await copia(c), b = await outro(base), passos = []; let d = await copia(base); await vazios(d, 1); await vazios(c, 1);
  for (let i = 0; i < 6; i++) { const e = await copia(d), p = await pagar(10 + i, 1); await incluir(e, [p]); await incluir(c, [p]); passos.push({ c: d, ate: d.tipHex }); d = e; await vazios(c, 12); const f = await copia(c); passos.push({ c: e, ate: e.tipHex }); d = f; }
  passos.push({ c: d }); await b.sincronizarRaizes(trocaAoLer(passos)); await b.sincronizarRaizes(d); assert.deepEqual(visto(b, d), visto(await outro(d), d));
});
await t('a senha fechou no meio: nada fica anotado como lido sem ter sido', async () => {
  const base = await copia(c), b = await outro(base), d = await copia(base); await vazios(c, 13); const p = await pagar(30, 2), e = await copia(c); await incluir(e, [p]);
  const viva = trocaAoLer([{ c: e, ate: e.tipHex }, { c: e }]), g = b._syncUsedFromChain; let erro = null; const master = b.master;
  const lendo = b.sincronizarRaizes(viva).catch((x) => { erro = x; }); b.master = null; await lendo; b.master = master; void erro; void g; void d;
  await b.sincronizarRaizes(e); assert.deepEqual(visto(b, e), visto(await outro(e), e));
});
await t('endereço aprendido depois: o bloco em que ele foi gasto já tinha sido lido, e o troco aparece mesmo assim', async () => {
  const base = await copia(c), b = await outro(base); { const k = await bloco(c, { cb: [{ value: 40 * COIN, addr: await w.minerAddress() }] }); assert.equal((await c.addBlock(k.bytes)).status, 'aceito'); }
  await vazios(c, 13); const p = await pagar(40, 35); await incluir(c, [p]);
  await b.sincronizarRaizes(c); await b.rescan(c); await b.sincronizarRaizes(c); // a tela lê os trocos antes de a busca de endereços terminar
  assert.deepEqual(visto(b, c), visto(await outro(c), c));
});
console.log(`\n${ok} testes da varredura de trocos passaram`);
