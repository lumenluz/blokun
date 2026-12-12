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
console.log('\nPool · simulação curta: passou.');
