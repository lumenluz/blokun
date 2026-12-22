// Regra 2 da pool: os pequenos que somam menos de 0,1 BLUN são sorteados; nada deles fica sem dono.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dividir, PAGAMENTO_MINIMO, MAX_SAIDAS } from '../src/pool/divisao.js';
import { toHex } from '../src/core/bytes.js';

const BLUN = 100_000_000n, h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const end = (n) => ({ tipo: 1, addr: h32('e' + n) }), taxa = end('taxa'), k = (e) => '01' + toHex(e.addr);
let s = 2463534242; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
const soma = (r) => r.saidas.reduce((a, o) => a + o.value, 0n);

// 1. blocos sorteados: conservação, determinismo, mínimo e igualdade com a regra 1 quando não há o que corrigir
let comPoeira = 0, iguais = 0;
for (let i = 0; i < 20_000; i++) {
  const n = 1 + Math.floor(rnd() * (i % 50 === 0 ? 320 : 14)), total = BigInt(Math.floor(rnd() * 5000)) * 1_000_003n + BigInt(Math.floor(50 / 2 ** Math.floor(rnd() * 9) * 1e8));
  const partes = Array.from({ length: n }, (_, j) => ({ ...end(j), peso: BigInt(1 + Math.floor(10 ** (rnd() * 7))) }));
  const p = { total, partes, autor: partes[Math.floor(rnd() * n)], taxa, semente: h32(i), semDono: rnd() < 0.2 ? BigInt(Math.floor(rnd() * 1e7)) : 0n };
  const r1 = dividir(p), r2 = dividir({ ...p, semDescarte: true }), r2b = dividir({ ...p, partes: [...partes].reverse(), semDescarte: true });
  assert.deepEqual(r2, r2b, 'a ordem das partes não muda nada');
  assert.equal(soma(r2), total); assert.ok(r2.saidas.length <= MAX_SAIDAS);
  const esgotada = (total - total * 2n / 100n) * p.semDono / (partes.reduce((a, x) => a + x.peso, 0n) + p.semDono);
  assert.equal(r2.semDono, esgotada, 'só lista esgotada fica sem dono');
  for (const o of r2.saidas.slice(1)) assert.ok(o.addr.every((b) => b === 0) || o.value >= PAGAMENTO_MINIMO);
  if (r1.semDono === esgotada) { iguais++; assert.deepEqual(r2, r1, 'sem poeira perdida, a divisão é a mesma da regra 1'); }
  else { comPoeira++; const poeira = r1.semDono - esgotada; assert.ok(r2.taxa === r1.taxa + poeira || r2.taxa === r1.taxa + poeira - PAGAMENTO_MINIMO); if (r2.taxa < r1.taxa) assert.ok(r2.taxa >= PAGAMENTO_MINIMO); }
  // quem tem 0,1 ou mais recebe exatamente o mesmo nas duas regras
  const m = new Map(r2.saidas.map((o) => [toHex(o.addr), o.value]));
  for (const o of r1.saidas.slice(1)) if (!o.addr.every((b) => b === 0) && k(o) !== r1.sorteio?.vencedor) assert.equal(m.get(toHex(o.addr)), o.value);
}
assert.ok(comPoeira > 1000 && iguais > 1000);
console.log(`✓ 20.000 divisões: ${comPoeira} com sobra abaixo de 0,1 (nada perdido), ${iguais} iguais à regra 1`);

// 2. justiça: três celulares com 0,03, 0,02 e 0,01 BLUN por bloco
const N = 200_000, grande = { ...end('G'), peso: 48_940_000n * 100n }, cel = [3n, 2n, 1n].map((v, i) => ({ ...end('c' + i), peso: v * 1_000_000n }));
const ganho = [0n, 0n, 0n]; let ganhos = 0, taxaTotal = 0n;
for (let i = 0; i < N; i++) {
  const r = dividir({ total: 50n * BLUN, partes: [grande, ...cel], autor: grande, taxa, semente: h32('j' + i), semDescarte: true });
  taxaTotal += r.taxa; if (r.sorteio.vencedor) { ganhos++; ganho[cel.findIndex((c) => k(c) === r.sorteio.vencedor)] += PAGAMENTO_MINIMO; }
}
const base = dividir({ total: 50n * BLUN, partes: [grande, ...cel], autor: grande, taxa, semente: h32('x') });
const devido = cel.map((c) => 49n * BLUN * c.peso / [grande, ...cel].reduce((a, x) => a + x.peso, 0n));
cel.forEach((c, i) => { const p = Number(devido[i]) / 1e7, sigma = Math.sqrt(N * p * (1 - p)); assert.ok(Math.abs(Number(ganho[i]) / 1e7 - N * p) < 4 * sigma, `celular ${i} dentro de 4 desvios`); });
const desvioTaxa = Math.abs(Number(taxaTotal) / N / 1e8 - 1); assert.ok(desvioTaxa < 0.001);
console.log(`✓ ${N.toLocaleString('pt-BR')} blocos: ${ganhos} sorteios pagos; recebido ÷ devido: ${cel.map((_, i) => (Number(ganho[i]) / Number(devido[i]) / N).toFixed(3)).join(' · ')}; taxa média ${(Number(taxaTotal) / N / 1e8).toFixed(5)} BLUN; regra 1 perderia ${(Number(base.semDono) * N / 1e8).toFixed(0)} BLUN`);

// 3. recompensa pequena no futuro: a taxa nunca cai abaixo de 0,1 e a soma vai para ela
const p = { total: 5n * BLUN, partes: [{ ...end('G'), peso: 1_000_000n }, { ...end('p'), peso: 100n }], autor: end('G'), taxa, semente: new Uint8Array(32), semDescarte: true };
const r = dividir(p); assert.equal(r.semDono, 0n); assert.equal(soma(r), 5n * BLUN); assert.ok(r.taxa >= PAGAMENTO_MINIMO);
console.log('✓ depois de várias reduções da recompensa, nada é descartado e a taxa segue reconhecível');
