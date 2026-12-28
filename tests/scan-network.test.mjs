// Transparência · contas do painel da rede: halving pela mesma regra do consenso, séries e médias.
import assert from 'node:assert/strict';
import { proximoHalving, seriesDaRede, ritmoDaRede, pagamentosConfirmados } from '../src/ui/scan-network.js';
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

// Média dos últimos blocos: usa a cadeia que houver e diz quantos blocos entraram na conta.
const r = ritmoDaRede(chain);
assert.equal(r.janela, 49); assert.equal(r.intervalo, 600); assert.ok(Math.abs(r.forca - Number(w) / 600) < 1e-6);
assert.equal(ritmoDaRede(chain, 20).janela, 20);
assert.equal(ritmoDaRede({ ...chain, height: 2 }), null, 'cadeia curta demais: sem número');
assert.equal(pagamentosConfirmados({ height: 3, entryAt: (i) => ({ txs: Array(i).fill(0) }) }), 3, 'a recompensa não conta como pagamento');
console.log('✓ Painel da rede: halving igual ao consenso, séries, médias e pagamentos');
