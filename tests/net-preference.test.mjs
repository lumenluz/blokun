import assert from 'node:assert/strict';
import { networkOptIn } from '../src/transport/net-preference.js';
const store = (entries) => { const m = new Map(entries); return { get: (k) => m.get(k), set: (k, v) => m.set(k, v) }; };
assert.equal(networkOptIn(store([])), true, 'aparelho novo: internet ligada');
assert.equal(networkOptIn(store([['blokun.net.on', '1']])), true);
assert.equal(networkOptIn(store([['blokun.net.on', '0']])), false, 'desligada pela pessoa: respeita');
assert.equal(networkOptIn({ get: () => { throw Error('sem armazenamento'); } }), true);
console.log('✓ Internet: ligada por padrão, desligar é respeitado');
