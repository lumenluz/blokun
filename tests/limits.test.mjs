// Blokun — tetos contra inundação: bloco órfão sem prova de trabalho não ocupa memória.
import assert from 'node:assert/strict';
import { Chain, memoryChainStore, MAX_ORPHANS } from '../src/core/chain.js';

const chain = await new Chain(memoryChainStore()).init();
const genesis = await chain.genesisBlock();
let rejected = 0;
for (let i = 0; i < 50; i++) {
  const fake = genesis.slice();
  crypto.getRandomValues(fake.subarray(1, 33));          // pai desconhecido
  const r = await chain.addBlock(fake);
  if (r.status === 'inválido') rejected++;
}
assert.equal(chain.orphans.size, 0, 'órfão sem prova de trabalho não pode ficar guardado');
assert.ok(rejected >= 49, 'praticamente todos recusados');
assert.ok(MAX_ORPHANS > 0);
console.log('✓ órfãos sem prova de trabalho são recusados e não ocupam memória');
