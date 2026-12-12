// Recuperação pelas 17 palavras acha moedas depois de uma lista inteira sem uso (achado da auditoria de 12/12).
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { wotsKeygen } from '../src/core/wots.js';
import { toHex } from '../src/core/bytes.js';

const a = new KeyWallet(memoryKeyStore());
const phrase = await a.createNew();
const k5 = await wotsKeygen(a.master, 5), k180 = await wotsKeygen(a.master, 180);
const chain = { utxo: new Map([['x:0', { addrHex: toHex(k5.address) }], ['y:0', { addrHex: toHex(k180.address) }]]) };
const b = new KeyWallet(memoryKeyStore());
const t0 = Date.now();
await b.restore(phrase, chain);
const achados = Object.values(b.state.keys).filter((k) => k.label === 'recuperada').map((k) => k.index).sort((x, y) => x - y);
assert.deepEqual(achados, [5, 180], `achou ${achados}`);
assert.ok(b.state.nextKey >= 181, 'endereços novos começam depois do último usado');
console.log(`✓ recuperação acha a moeda do endereço 180, depois de 174 endereços sem uso (${Math.round((Date.now() - t0) / 1000)} s)`);
