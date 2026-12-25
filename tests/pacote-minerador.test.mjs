// Todo arquivo que o minerador importa está na lista do pacote? Roda sem montar o pacote.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const py = readFileSync('scripts/build-native-pool.py', 'utf8');
const minerador = [...py.match(/MINER_FILES = [([]([\s\S]*?)[)\]]\n/)[1].matchAll(/"([^"]+)"/g)].map((m) => 'miner/' + m[1]);
const listas = [...py.matchAll(/"src" \/ "(transport|vendor)" \/ name for name in \(([^)]*)\)/g)];
assert.equal(listas.length, 4, 'transporte e bibliotecas, no Windows e no Linux');
const nomes = (pasta, i) => new Set([...listas.filter((l) => l[1] === pasta)[i][2].matchAll(/"([^"]+)"/g)].map((m) => `src/${pasta}/${m[1]}`));
for (const [i, sistema] of ['Windows', 'Linux'].entries()) {
  const permitidos = new Set([...minerador, ...nomes('transport', i), ...nomes('vendor', i)]);
  const vistos = new Set(), fila = minerador.filter((f) => /\.m?js$/.test(f));
  for (let f; (f = fila.pop());) {
    if (vistos.has(f)) continue;
    vistos.add(f);
    assert.ok(permitidos.has(f) || /^src\/(core|pool)\/[^/]+\.js$/.test(f), `${sistema}: o pacote não leva ${f}`);
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+\.m?js)['"]/g)) fila.push(normalize(join(dirname(f), m[1])).replaceAll('\\', '/'));
  }
  assert.ok(vistos.has('src/transport/nostr.js') && vistos.size > 15);
  console.log(`  ✓ ${sistema}: ${vistos.size} arquivos importados, todos no pacote`);
}
