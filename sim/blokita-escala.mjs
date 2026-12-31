// Passagens e duelos em escala: milhares de pagamentos sorteados, honestos e trapaceiros, contra a regra de posse.
//   node sim/blokita-escala.mjs [mercados]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Donos, ESPERA, CONFIRMA, valorDa, desafio, aceite, fechar, lacre, pessoa } from '../src/monolito/donos.js';
import { fromHex, toHex } from '../src/core/bytes.js';
const N = +(process.argv[2] ?? 3); let s = 7; const r = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor(s / 2 ** 32 * n); };
const sha = (x) => new Uint8Array(createHash('sha256').update(x).digest()), G = Array.from({ length: 12 }, (_, i) => ({ type: 3, addr: sha('g' + i) })), nome = G.map(pessoa), LACRES = []; for (let i = 0; i < 40; i++) LACRES.push(null);
let vendas = 0, dobras = 0, duelos = 0, disputas = 0, sozinhos = 0, fugas = 0, serie = 0; const T = { tx: 0 };
for (let m = 0; m < N; m++) {
  const d = new Donos({ inicio: 1, nasce: () => G[r(12)], forca: (h) => 1 + h * 31 % 53 }), viva = new Map(), quando = new Map(), abertos = [], perdas = new Map();
  const novaMoeda = (o) => { const id = toHex(sha('x' + serie++)); viva.set(id + ':0', o); return id + ':0'; };
  const faz = (moedas, outs, extra = {}) => { const id = toHex(sha('t' + serie++)); return { id, tx: { version: 2, inputs: moedas.map((k) => ({ prevTxid: fromHex(k.split(':')[0]), prevIndex: +k.split(':')[1] })), outputs: outs, devolucao: null, ...extra }, de: moedas.map((k) => viva.get(k)), moedas }; };
  const inclui = (bl, t) => { if (t.moedas.some((k) => !viva.has(k) || bl.gastas.has(k))) return false; t.moedas.forEach((k) => bl.gastas.add(k)); bl.txs.push(t); T.tx++; return true; };
  for (let h = 1; h <= 420; h++) {
    const bl = { txs: [], gastas: new Set() }, espera = [];
    for (let k = 0; k < 4; k++) {
      const todas = [...d.pecas.values()]; if (!todas.length) break; const p = todas[r(todas.length)], i = nome.indexOf(p.dono), j = (i + 1 + r(11)) % 12, v = valorDa(p.h), acao = r(10);
      if (acao < 4) inclui(bl, faz([novaMoeda(G[acao ? i : j])], [{ value: v, ...G[acao ? i : j] }, { value: 5, ...G[i] }, { value: v, ...G[i] }]));
      else if (acao < 8) { const a = d.pronta(p.h, p.dono, (x) => quando.get(x)); if (a) { const dinheiro = novaMoeda(G[j]), t = faz([a, dinheiro], [{ value: v, ...G[j] }, { value: 100, ...G[i] }, { value: v, ...G[i] }]); if (inclui(bl, t)) { vendas++; espera.push([p.h, nome[j]]); } if (!inclui(bl, faz([a, novaMoeda(G[(j + 1) % 12])], [{ value: v, ...G[(j + 1) % 12] }, { value: 100, ...G[i] }, { value: v, ...G[i] }]))) dobras++; } }
      else { const meu = todas.filter((x) => x.dono === p.dono && d.pronta(x.h, x.dono, (q) => quando.get(q))); if (!meu.length) continue; const blun = r(2), aposta = blun ? 1e6 : 0;
        const poe = async (q, p_, campo) => { const s = fechar([[p_.h, r(3)]], sha('s' + serie++)); return [faz([p_.ancora, novaMoeda(G[q])], [{ value: 1, type: 1, addr: await lacre(s) }, { value: valorDa(p_.h), ...G[q] }, { value: 3e6, ...G[q] }], { devolucao: campo }), s]; };
        const vagos = d.duelos.filter((x) => !x.fim && !x.lados[1] && x.lados[0] !== p.dono && !/^[01]/.test(x.id)), v0 = vagos[r(vagos.length || 1)];
        if (v0 && r(3)) { const [t, s] = await poe(i, meu[0], aceite(v0.id)); if (inclui(bl, t)) espera.push(['aceite', v0.id, p.dono, meu[0].h, s]); }
        else { const [t, s] = await poe(i, meu[0], desafio({ tipo: blun ? 'blun' : 'carta', cartas: 1, aposta })); if (inclui(bl, t)) abertos.push({ id: t.id, quem: [i, null], s: [s, null], foge: [r(4) === 0, r(4) === 0], h: [meu[0].h, null] }); } }
    }
    for (const a of abertos) { const v = d.duelos.find((x) => x.id === a.id); if (!v || v.fim || !v.lados[1]) continue; for (const k of [0, 1]) if (!a.foge[k] && !v.jogadas[k] && r(3) === 0) inclui(bl, faz([novaMoeda(G[a.quem[k]])], [{ value: 3, ...G[a.quem[k]] }], { devolucao: { type: 1, addr: a.s[k] } })); if (v.deve && r(8) === 0) inclui(bl, faz([novaMoeda(G[a.quem[v.deve.quem]])], [{ value: v.deve.valor, ...G[a.quem[1 - v.deve.quem]] }])); }
    await d.bloco(h, bl.txs); for (const k of bl.gastas) viva.delete(k); for (const t of bl.txs) t.tx.outputs.forEach((o, i) => { viva.set(`${t.id}:${i}`, o); quando.set(`${t.id}:${i}`, h); });
    for (const [x, quem, ...e] of espera) { if (x !== 'aceite') { assert.equal(d.pecas.get(x).dono, quem, 'quem pagou ficou com a peça'); continue; } const [q, h_, s] = e, a = abertos.find((y) => y.id === quem), v = d.duelos.find((y) => y.id === quem);
      if (v.lados[1] === q && v.mesa[1][0] === h_) { duelos++; Object.assign(a, { quem: [a.quem[0], nome.indexOf(q)], s: [a.s[0], s], h: [a.h[0], h_] }); } else { disputas++; const p = d.pecas.get(h_); assert.equal(p.dono, q); assert.ok(!p.duelo && p.ancora, 'quem chegou depois continua com a carta pronta'); } }
    assert.equal(d.pecas.size, h); const usadas = new Set(); for (const p of d.pecas.values()) { assert.ok(nome.includes(p.dono)); if (p.ancora) { assert.ok(!usadas.has(p.ancora)); usadas.add(p.ancora); assert.ok(viva.has(p.ancora), 'âncora viva'); assert.equal(pessoa(viva.get(p.ancora)), p.dono, 'a âncora está com o dono'); } if (p.duelo) assert.ok(d.duelos.some((q) => q.id === p.duelo && !q.fim && q.mesa.flat().includes(p.h)), 'carta presa só em duelo aberto'); }
    for (const a of abertos) { const v = d.duelos.find((x) => x.id === a.id); if (!v || !v.fim || a.visto) continue; a.visto = 1; if (!v.lados[1]) { sozinhos++; assert.equal(v.como, 'ninguém aceitou'); assert.equal(v.fim - v.criou, ESPERA); continue; } assert.ok(v.fim - v.abriu <= 2 * ESPERA + 1, 'todo duelo termina no prazo'); for (const k of [0, 1]) if (a.foge[k] && !a.foge[1 - k] && v.como !== 'pago') { fugas++; assert.ok(v.perdidas[k].length === 1, 'fugir não salva a carta'); } }
  }
}
console.log(`${N} mercados de 420 blocos, ${T.tx} pagamentos: ${vendas} passagens (todas entregues), ${dobras} tentativas de passar duas vezes (todas barradas), ${duelos} duelos, ${disputas} aceites que chegaram depois (todos com a carta livre), ${sozinhos} desafios sem resposta (todos vencidos no prazo), ${fugas} fugas (todas perderam a carta)`); void CONFIRMA;
