// Transparência · contas do painel da rede: halving pela mesma regra do consenso, séries e distribuição.
import assert from 'node:assert/strict';
import { proximoHalving, seriesDaRede, distribuicao } from '../src/ui/scan-network.js';
import { blockReward, NET } from '../src/core/params.js';
import { targetToCompact, compactToTarget, workOf } from '../src/core/block.js';

const net = { ...NET, halvingInterval: 210_000 };
// O halving cai no primeiro bloco com recompensa menor, conforme blockReward (consenso).
for (const alt of [0, 1, 1096, 209_999, 210_000, 210_001, 419_999, 420_000, 420_001]) {
  const hv = proximoHalving(alt, net);
  assert.ok(hv.altura > alt, `altura ${alt}`);
  assert.ok(blockReward(hv.altura, net) < blockReward(hv.altura - 1, net) || hv.altura - 1 === 0, `queda em ${hv.altura}`);
  for (let a = Math.max(1, alt + 1); a < hv.altura && a < alt + 5; a++) assert.equal(blockReward(a, net), blockReward(alt + 1 || 1, net));
}
assert.deepEqual([proximoHalving(1096, net).altura, proximoHalving(210_000, net).altura, proximoHalving(210_001, net).altura], [210_001, 210_001, 420_001]);

// Cadeia simulada: bloco a cada 600 s com alvo fixo → intervalo 600, força = trabalho/600, dificuldade constante.
const bits = targetToCompact(compactToTarget(0x1e00ffff) ?? 1n);
const w = workOf(compactToTarget(bits));
const entradas = [];
let acum = 0n;
for (let i = 0; i <= 50; i++) { acum += i ? w : 0n; entradas.push({ height: i, header: { time: 1_800_000_000 + i * 600, bits }, work: acum }); }
const chain = { entryAt: (i) => entradas[i], height: 50 };
const s = seriesDaRede(chain, 1, 50);
assert.equal(s[0].altura, 13, 'começa quando há janela completa');
assert.ok(s.every((p) => p.intervalo === 600));
assert.ok(s.every((p) => Math.abs(p.forca - Number(w) / 600) < 1e-6));
assert.ok(s.every((p) => p.dificuldade === Number(w)));

// Distribuição: agrupa por endereço, soma, ordena e calcula as fatias.
const A = new Uint8Array(32).fill(1), B = new Uint8Array(32).fill(2), C = new Uint8Array(32).fill(3);
const hex = (u) => Buffer.from(u).toString('hex');
const utxo = new Map([['t1:0', { value: 500, addr: A, addrHex: hex(A) }], ['t1:1', { value: 300, addr: B, addrHex: hex(B) }],
  ['t2:0', { value: 100, addr: A, addrHex: hex(A) }], ['t3:0', { value: 100, addr: C, addrHex: hex(C) }]]);
const d = distribuicao({ utxo, allOutputs: new Map() });
assert.equal(d.total, 1000); assert.equal(d.enderecos, 3);
assert.equal(d.lista[0].valor, 600); assert.equal(d.top1, 0.6); assert.equal(d.top10, 1);
assert.deepEqual(distribuicao({ utxo: new Map(), allOutputs: new Map() }).top1, 0);
console.log('✓ Painel da rede: halving igual ao consenso, séries e distribuição');
