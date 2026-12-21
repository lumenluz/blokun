// Relay desligado não volta pela lista guardada no aparelho; relays que a pessoa acrescentou continuam.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NostrSync, RELAYS } from '../src/transport/nostr.js';
import { POOL_RELAYS } from '../src/pool/transporte.js';
import { DEFAULT_RELAYS } from '../node/lib/networks.mjs';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const chain = await new Chain(memoryChainStore(), { net: NETWORKS.teste }).init();
const abrir = (salvos) => {
  const m = new Map(salvos === undefined ? [] : [['blokun.nostr.relays', JSON.stringify(salvos)]]);
  return new NostrSync(chain, { store: { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) } }).relays;
};
const velho = 'wss://relay2.blokun.org', meu = 'wss://relay.exemplo.org';
for (const lista of [RELAYS, POOL_RELAYS, DEFAULT_RELAYS.mainnet, DEFAULT_RELAYS.testnet]) {
  assert.ok(!lista.includes(velho)); assert.equal(lista[0], 'wss://relay.blokun.org');
}
assert.deepEqual(DEFAULT_RELAYS.mainnet, RELAYS, 'o nó usa a mesma lista do app');
assert.deepEqual(abrir(), RELAYS);
assert.deepEqual(abrir([RELAYS[0], velho, 'wss://nos.lol']), [RELAYS[0], 'wss://nos.lol']);
assert.deepEqual(abrir([velho + '/', 'WSS://Relay2.Blokun.org', meu]), [RELAYS[0], meu], 'variações do endereço saem; o relay da pessoa fica');
assert.deepEqual(abrir([velho]), RELAYS, 'só o desligado salvo: volta à lista padrão');
assert.deepEqual(abrir('lixo'), RELAYS);
console.log('✓ relay desligado sai das listas padrão e das salvas; os relays da pessoa continuam');
process.exit(0);
