import assert from 'node:assert/strict';
import { conferir } from '../tools/conferir-pr.mjs';
const pool = ['src/pool/divisao.js'];
assert.equal(conferir('', ['docs/POOL.md']).ok, true);
for (const corpo of [undefined, '', '## Testes\nok', '## Decisões sobre dinheiro\n\n## Testes\nok', '## Decisões sobre dinheiro\n<!-- explique -->\n', 'fala em Decisões sobre dinheiro no texto']) assert.equal(conferir(corpo, pool).ok, false, corpo);
for (const corpo of ['## Decisões sobre dinheiro\nNenhuma', '# x\r\n## Decisões sobre dinheiro\r\n- pequenos recebem\r\n## Testes\r\nok', '### Decisoes sobre dinheiro\nNenhuma.\n']) assert.equal(conferir(corpo, pool).ok, true, corpo);
for (const a of ['src/core/chain.js', 'miner/minerador.mjs', 'relay/relay.js', 'node/lib/wallet.mjs', 'node/blokun-signer.mjs', 'src/ui/mining-addresses.js']) assert.equal(conferir('', [a]).ok, false, a);
console.log('✓ PR que mexe em dinheiro precisa explicar a decisão');
