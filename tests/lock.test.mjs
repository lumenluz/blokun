// Senha da carteira: cifra, tranca, destranca, recusa senha errada, nada aberto no armazenamento.
import assert from 'node:assert/strict';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
const store = memoryKeyStore();
const w = new KeyWallet(store);
const phrase = await w.createNew();
await w.setPin('482913');
const raw = JSON.stringify(store.load());
assert.ok(!raw.includes(phrase.split(' ')[0]) && !/"masterHex":"[0-9a-f]/.test(raw), 'frase e chave-mestra não ficam abertas no armazenamento');
await w.lock();
assert.equal(w.locked, true); assert.equal(w.ready, false);
const a1 = await w.minerAddress(); assert.equal(a1.length, 32, 'trancada, a mineração continua com chaves preparadas');
await assert.rejects(() => w.unlock('000000'), /Senha errada/);
assert.equal(await w.checkPin('000000'), false);
await w.unlock('482913');
assert.equal(w.ready, true); assert.equal(w.phrase, phrase);
// recarregar o app: começa trancada
const w2 = new KeyWallet(store);
assert.equal(w2.exists, true); assert.equal(w2.locked, true);
await w2.unlock('482913'); assert.equal(w2.phrase, phrase);
await assert.rejects(() => w2.setPin('12'), /6 números/);
console.log('✓ senha: cifra, tranca, destranca, recusa errada, mineração segue trancada');
