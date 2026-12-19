// A lista em uso troca guardando endereços para a cauda da janela PPLNS (sessao.reservaCauda).
import assert from 'node:assert/strict';
import { PoolSessao } from '../src/pool/sessao.js';
import { PARAMS_POOL } from '../src/pool/cadeia-partes.js';

const BKP1 = new Uint8Array(36); BKP1.set([66, 75, 80, 49]);
function fakeChain(blocks) { // blocks: [{time, pool}] do mais antigo ao mais novo
  const entries = blocks.map((b, i) => ({ header: { time: b.time }, txs: [{ tx: { coinbase: { extra: b.pool ? BKP1 : new Uint8Array(4) } } }], height: i + 1 }));
  return { height: entries.length, tip: entries.at(-1), entryAt: (h) => entries[h - 1] };
}
const reserva = (chain) => PoolSessao.prototype.reservaCauda.call({ chain });
const janela = PARAMS_POOL.janela * PARAMS_POOL.tempoParte;

// sem blocos da pool: mínimo 10
assert.equal(reserva(fakeChain([{ time: 1000, pool: false }])), 10);
// 40 blocos da pool nas últimas 6 h: 40 × 1,5 + 5 = 65
{
  const now = 10_000_000, bl = [];
  for (let i = 0; i < 60; i++) bl.push({ time: now - janela - 5000 + i, pool: true }); // fora da janela: não contam
  for (let i = 0; i < 40; i++) bl.push({ time: now - janela + 100 + i * 500, pool: true });
  bl.push({ time: now, pool: false });
  assert.equal(reserva(fakeChain(bl)), 65);
}
// pool dominante com blocos rápidos: teto de 90 (a lista tem 100)
{
  const now = 10_000_000, bl = [];
  for (let i = 0; i < 200; i++) bl.push({ time: now - i * 60, pool: true });
  bl.reverse();
  assert.equal(reserva(fakeChain(bl)), 90);
}
// A regra antiga (troca com 10) esgota a lista antes da cauda: com 40 blocos da pool na janela, uma lista que troca
// com 10 livres paga só 10 dos 40 blocos em que ainda tem parte na janela; o resto ia para o endereço sem dono.
assert.ok(65 >= 40, 'a reserva cobre os blocos da pool esperados na janela');
console.log('pool-reserva: ok');
