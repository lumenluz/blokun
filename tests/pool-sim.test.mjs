// Simulação curta da pool a cada npm test: conservação, taxa exata, ritmo de 30 s e nenhuma parte honesta recusada.
import assert from 'node:assert/strict';
import { simular } from '../sim/pool-simulador.mjs';
for (const nome of ['normal', 'latencia']) {
  const { resumo: r } = await simular({ nome, dias: 0.5, semente: 3, silencioso: true });
  assert.equal(r.conservacao, true, 'nada criado, nada perdido');
  assert.deepEqual(r.recusas, {}, 'nenhuma parte honesta recusada');
  if (r.blocosPool) assert.equal(r.taxaPct, 2);
  assert.ok(Math.abs(r.tempoMedioUltimas - 30) < 3, `ritmo ${r.tempoMedioUltimas} s`);
  console.log(`✓ simulação ${nome}: ${r.partesAceitas} partes, ${r.blocosPool} blocos, ${r.tempoMedioUltimas} s por parte`);
}
const { resumo: longa, linhas } = await simular({ nome: 'dominante', dias: 0.875, semente: 3, silencioso: true });
assert.ok(longa.dias * 24 > 12 && longa.listasPublicadas > 4, 'cauda completa e várias trocas');
assert.equal(linhas[0].hs / (linhas[0].hs + linhas[1].hs), 0.95);
assert.ok(longa.conservacao, 'a simulação preserva o total emitido');
console.log(`Pool · 21 h, minerador com 95% da força: ${longa.blocosPool} blocos, ${longa.listasPublicadas} listas, ${longa.semDonoPorEsgotamentoBLUN} BLUN sem dono por esgotamento, ${longa.semDonoPorPoeiraBLUN} BLUN de poeira`);
assert.equal(longa.semDonoPorEsgotamentoBLUN, 0, 'nenhuma lista esgotou com partes ainda elegíveis');
console.log('\nPool · simulações: passaram.');
