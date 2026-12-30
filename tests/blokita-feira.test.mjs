// O mercado entre aparelhos: anúncio, pedido, assinatura e compra por um relay de teste.   node tests/blokita-feira.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { fromHex, toHex, toBase64 } from '../src/core/bytes.js';
import { makeEvent } from '../src/transport/nostr.js';
import { Posse, ancorar } from '../src/monolito/negocio.js';
import { Feira, KIND_ANUNCIO, KIND_CONVERSA, eventoValido } from '../src/monolito/feira.js';
import { COIN, ATIVA_EM, nova, chave, minerar, vazios } from './raiz-util.mjs';
globalThis.nobleSchnorr ??= new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();

let ok = 0; const t = async (nome, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); };
const TAXA = 5000, guardadas = [], abertas = [];
const abrir = async (c, i) => { const l = memoryKeyStore(); if (guardadas[i]) l.save(guardadas[i]); const w = new KeyWallet(l); if (!guardadas[i]) { await w.createNew(); await w.garantirRaiz(c); guardadas[i] = l.load(); } return w; };
const entra = async (c, ...bs) => { for (const b of bs) { const r = await c.addTx(b); assert.equal(r.status, 'aceita', r.reason); } const m = await c.template((await chave(900)).addr), r = await minerar(c, { txs: m.txs.slice(1), taxas: m.fees }); assert.equal(r.status, 'aceito', r.reason); };
/** Relay mínimo: guarda o último anúncio de cada voz e peça, repassa conversas e não confere nada. */
function relay() {
  const socks = new Set(), guardado = new Map(), log = [], bate = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f['#p'] || e.tags.some((x) => x[0] === 'p' && f['#p'].includes(x[1])));
  const R = { log, guardado, perde: () => false, entrega(e) { log.push(e); if (e.kind === KIND_ANUNCIO) { const k = e.pubkey + e.tags[0][1], v = guardado.get(k); if (!v || v.created_at < e.created_at) guardado.set(k, e); } if (R.perde(e)) return; for (const s of socks) for (const [id, f] of s.subs) if (bate(f, e)) s.manda(id, e); } };
  R.WS = class { constructor() { this.subs = new Map(); socks.add(this); setTimeout(() => this.onopen?.(), 1); } manda(id, e) { setTimeout(() => this.onmessage?.({ data: JSON.stringify(['EVENT', id, e]) }), 1); } close() { socks.delete(this); setTimeout(() => this.onclose?.(), 0); }
    send(x) { const [k, a, f] = JSON.parse(x); if (k === 'REQ') { this.subs.set(a, f); for (const e of guardado.values()) if (bate(f, e)) this.manda(a, e); } else R.entrega(a); } };
  return R;
}
const pequena = () => { const m = new Map(); return { get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: (k, v) => m.set(k, JSON.stringify(v)) }; };
const app = async (R, c, w, op = {}) => { const f = new Feira({ wallet: w, chain: c, posse: new Posse({ inicio: ATIVA_EM }), guarda: pequena(), rede: 'teste', relays: ['r'], WS: R.WS, espera: 1500, publicar: async (b) => { const r = await c.addTx(b); assert.equal(r.status, 'aceita', r.reason); }, ...op }); await f.abrir(); abertas.push(f); await pausa(); return f; };
const pausa = (ms = 60) => new Promise((r) => { setTimeout(r, ms); });
const alvo = (r) => ({ value: 50 * COIN, type: r.tipo, addr: fromHex(r.addr) });
async function base() {
  const c = await nova(); await vazios(c, ATIVA_EM - 1); const [ana, bia, caio] = [await abrir(c, 0), await abrir(c, 1), await abrir(c, 2)], rs = []; for (const w of [ana, bia, caio]) rs.push(await w.garantirRaiz(c));
  for (let i = 0; i < 6; i++) await minerar(c, { cb: [alvo(rs[i % 3])] }); await vazios(c, 14); const h = ATIVA_EM, d = await new Posse({ inicio: ATIVA_EM }).atualizar(c); await entra(c, (await ancorar(ana, c, d, h, TAXA)).bytes); await vazios(c, 12);
  const R = relay(); return { c, ana, bia, caio, rs, h, R };
}
const dono = async (c, h) => (await new Posse({ inicio: ATIVA_EM }).atualizar(c)).pecas.get(h).dono;

await t('do anúncio à compra: quem chega depois vê, compra, e o anúncio some quando a peça muda de mão', async () => {
  const { c, ana, bia, h, R, rs } = await base(), A = await app(R, c, ana); await assert.rejects(A.anunciar(h, 999_999), /mínimo/); await assert.rejects(A.anunciar(h + 1, COIN), /não é sua/); await A.anunciar(h, 7 * COIN); await pausa();
  const B = await app(R, c, bia); assert.deepEqual(B.vitrine().map((v) => [v.h, v.preco]), [[h, 7 * COIN]]); const passos = [], a0 = ana.balance(c); await assert.rejects(B.comprar(h, 6 * COIN), /preço mudou/);
  await B.comprar(h, 7 * COIN, (p) => passos.push(p)); assert.deepEqual(passos, ['montando', 'vendedor', 'enviando']); await entra(c); assert.equal(await dono(c, h), `3:${rs[1].addr}`); const x = ana.balance(c), tot = (b) => b.spendable + b.immature + b.aguardando + b.incoming; assert.equal(tot(x) - tot(a0), 7 * COIN);
  await A.bloco(); await B.bloco(); await pausa(); assert.equal(A.minhas.size, 0); assert.deepEqual(B.vitrine(), []);
  // a peça comprada já fala com a voz de quem comprou: pode ser posta à venda sem outro pagamento
  await vazios(c, 12); await B.bloco(); await A.bloco(); await B.anunciar(h, 9 * COIN); await pausa(); await A.bloco(); await pausa(); assert.deepEqual(A.vitrine().map((v) => [v.h, v.preco]), [[h, 9 * COIN]]);
});
await t('preço novo vale, o velho não: nem para quem ainda vê o anúncio antigo', async () => {
  const { c, ana, bia, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia), velho = [...B.anuncios.values()][0]; await A.anunciar(h, 8 * COIN); await pausa(); assert.equal(B.vitrine()[0].preco, 8 * COIN); const v8 = [...R.guardado.values()][0]; await A.anunciar(h, 9 * COIN); await pausa(); B.vistos.clear(); R.entrega(v8); await pausa(); assert.equal(B.vitrine()[0].preco, 9 * COIN, 'anúncio velho que chega atrasado não volta');
  B.anuncios.set(h, velho); await assert.rejects(B.comprar(h, 5 * COIN), /preço mudou/); assert.equal(ana.balance(c).aguardando, 0); await A.retirar(h); await pausa(); B.anuncios.delete(h); await B.bloco(); await pausa(); assert.deepEqual(B.vitrine(), []);
});
await t('anúncio de quem não é dono não aparece, nem com a assinatura certa de outra voz ou texto trocado', async () => {
  const { c, ana, bia, caio, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia), v = await caio.vozDoMercado(), bom = [...R.guardado.values()][0];
  R.entrega(await makeEvent(v.sk, KIND_ANUNCIO, [['d', String(h)], ['t', 'blokita-teste']], JSON.stringify({ preco: COIN, ancora: JSON.parse(bom.content).ancora }), bom.created_at + 50)); const falso = { ...bom, id: 'c'.repeat(64), content: bom.content.replace('500000000', '100000000'), created_at: bom.created_at + 9 }; assert.equal(await eventoValido(falso), false); assert.equal(await eventoValido(bom), true); R.entrega(falso);
  await pausa(); assert.deepEqual(B.vitrine().map((x) => x.preco), [5 * COIN]);
});
await t('vendedor fora do ar: a compra para e nada sai de ninguém', async () => {
  const { c, ana, bia, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); A.fechar(); const B = await app(R, c, bia), antes = JSON.stringify(bia.balance(c)); await assert.rejects(B.comprar(h, 5 * COIN), /Nada saiu/); assert.equal(JSON.stringify(bia.balance(c)), antes); assert.equal(c.mempool.size, 0);
});
await t('estranho não responde no lugar do vendedor', async () => {
  const { c, ana, bia, caio, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia), v = await caio.vozDoMercado(), manda = R.entrega; R.entrega = (e) => { if (e.kind === KIND_CONVERSA && e.content.includes('pedido')) { const id = JSON.parse(e.content).id; void makeEvent(v.sk, KIND_CONVERSA, [['p', B.voz.pub]], JSON.stringify({ tipo: 'nao', id })).then(manda); setTimeout(manda, 80, e); } else manda(e); };
  await B.comprar(h, 5 * COIN);
});
await t('resposta que se perdeu: tentar de novo conclui a mesma compra', async () => {
  const { c, ana, bia, h, R, rs } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia); let n = 0; R.perde = (e) => e.kind === KIND_CONVERSA && e.content.includes('assinado') && !n++; await assert.rejects(B.comprar(h, 5 * COIN), /Nada saiu/); await minerar(c, { cb: [{ ...alvo(rs[1]), value: 20 * COIN }] }); await vazios(c, 12); /* entrou uma moeda que serviria melhor: mesmo assim repete o pedido */ await B.comprar(h, 5 * COIN); await entra(c); assert.equal(await dono(c, h), `3:${rs[1].addr}`);
});
await t('quem aponta a moeda de outra pessoa não consegue travar a venda', async () => {
  const { c, ana, bia, caio, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia), C = await app(R, c, caio);
  // Caio manda o pedido montado com a moeda da Bia, com a prova da própria moeda
  const real = C.w; const { pedirCompra, lerCorpo } = await import('../src/monolito/negocio.js'), corpo = await pedirCompra(bia, c, await C.posse.atualizar(c), { h, preco: 5 * COIN, taxa: TAXA }), minhaMoeda = real.coins(c).spendable.find((u) => u.chave !== undefined).key, v = await real.vozDoMercado();
  for (const prova of [await real.provaDaMoeda(c, minhaMoeda), new Uint8Array(352), new Uint8Array(3)]) R.entrega(await makeEvent(v.sk, KIND_CONVERSA, [['p', A.voz.pub]], JSON.stringify({ tipo: 'pedido', id: 'x' + prova.length, h, preco: 5 * COIN, corpo: toBase64(corpo), prova: toBase64(prova) })));
  await pausa(300); assert.equal(R.log.filter((e) => e.content.includes('assinado')).length, 0); assert.equal(ana.balance(c).aguardando, 0); await B.comprar(h, 5 * COIN); void [toHex, lerCorpo];
});
await t('quem pega a assinatura e some não trava a mesma peça duas vezes', async () => {
  const { c, ana, bia, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia, { publicar: async () => { throw new Error('sumiu'); } }); await assert.rejects(B.comprar(h, 5 * COIN), /sumiu/);
  await entra(c, (await ancorar(ana, c, await A.posse.atualizar(c), h, TAXA)).bytes); await vazios(c, 73); await A.bloco(); assert.equal(A.minhas.size, 0); const V = await app(R, c, null); assert.equal(V.anuncios.size, 1); assert.deepEqual(V.vitrine(), [], 'anúncio da âncora antiga não vale'); await A.anunciar(h, 5 * COIN); await pausa(); await B.bloco(); await pausa(); const n = R.log.filter((e) => e.content.includes('assinado')).length;
  const outro = new KeyWallet(memoryKeyStore()); outro.store.save(guardadas[1]); outro.state = outro.store.load(); outro.master = fromHex(outro.state.masterHex); const B2 = await app(R, c, outro); await assert.rejects(B2.comprar(h, 5 * COIN), /não concluiu/); assert.equal(R.log.filter((e) => e.content.includes('assinado')).length, n);
});
await t('enxurrada de lixo não trava o aparelho nem derruba anúncio bom', async () => {
  const { c, ana, bia, h, R } = await base(), A = await app(R, c, ana); await A.anunciar(h, 5 * COIN); await pausa(); const B = await app(R, c, bia), lixo = Array.from({ length: 3000 }, (_, i) => ({ id: i.toString(16).padStart(64, '0'), kind: KIND_CONVERSA, pubkey: 'a'.repeat(64), sig: 'b'.repeat(128), created_at: Math.floor(Date.now() / 1000), tags: [['p', B.voz.pub]], content: '{"tipo":"pedido"}' }));
  const t0 = performance.now(); for (const e of lixo) R.entrega(e); await pausa(200); await B.fila; assert.ok(performance.now() - t0 < 5000); assert.equal(B.vitrine().length, 1);
});
for (const f of abertas) f.fechar();
console.log(`\n${ok} testes do mercado entre aparelhos passaram`); process.exit(0);
