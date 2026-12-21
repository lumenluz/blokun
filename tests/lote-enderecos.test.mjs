// Lotes de endereços: mesmas chaves de newAddress, sempre gravadas antes de sair, e recuperáveis pelas 17 palavras.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KeyWallet, memoryKeyStore, RECOVERY_GAP } from '../src/core/keys.js';
import { wotsLookupAddress } from '../src/core/wots.js';
import { watchWalletBalance } from '../src/core/wallet-sync.js';
import { toHex } from '../src/core/bytes.js';

const chainCom = (addr) => {
  const outs = [{ addr, value: 5e8 }];
  return { height: 10, tipHex: 'aa', best: ['aa'], entries: new Map([['aa', { txs: [{ tx: { outputs: outs } }] }]]), onChange: () => () => {},
    utxo: new Map([['t:0', { addrHex: toHex(addr), value: 5e8, height: 1 }]]), allOutputs: new Map([['t', outs]]), mempool: new Map() };
};

await test('o lote deriva as mesmas chaves de newAddress e grava em blocos de 25', async () => {
  const a = new KeyWallet(memoryKeyStore()); const phrase = await a.createNew();
  const b = new KeyWallet(memoryKeyStore()); await b.restore(phrase);
  const um = []; for (let i = 0; i < 30; i++) um.push(toHex(await a.newAddress('minerar-pc')));
  let gravacoes = 0; const save = b.save.bind(b); b.save = () => { gravacoes++; save(); };
  const passos = [];
  const lote = (await b.newAddresses(30, 'minerar-pc', { onProgress: (d) => passos.push(d) })).map(toHex);
  assert.deepEqual(lote, um); assert.deepEqual(b.state.keys, a.state.keys); assert.equal(b.state.nextKey, 30);
  assert.equal(gravacoes, 2); assert.deepEqual(passos, [25, 30]);
});

await test('dois pedidos ao mesmo tempo não repetem chave', async () => {
  const w = new KeyWallet(memoryKeyStore()); await w.createNew();
  const [x, y, z] = await Promise.all([w.newAddresses(40, 'a'), w.newAddresses(40, 'b'), w.newAddress('c')]);
  assert.equal(new Set([...x, ...y, z].map(toHex)).size, 81);
  assert.deepEqual(Object.values(w.state.keys).map((k) => k.index).sort((m, n) => m - n), Array.from({ length: 81 }, (_, i) => i));
});

await test('fechar a sessão no meio interrompe sem entregar endereço', async () => {
  const w = new KeyWallet(memoryKeyStore()); await w.createNew();
  await assert.rejects(w.newAddresses(200, 'a', { onProgress: (d) => { if (d === 50) w.closeSession(); } }));
  assert.ok(Object.keys(w.state.keys).length >= 50);
});

await test('as 17 palavras acham um pagamento comum depois de um lote de 2.000, e a busca volta ao normal', async () => {
  const a = new KeyWallet(memoryKeyStore()); const phrase = await a.createNew();
  const chain = chainCom(await wotsLookupAddress(a.master, 2001));
  const b = new KeyWallet(memoryKeyStore()); await b.restore(phrase, chain); await b.setPin('750413');
  const sync = watchWalletBalance(b, chain, { isActive: () => true, isCaughtUp: () => true, delay: 0, onChange() {} });
  sync.resume();
  const fim = Date.now() + 180_000;
  while ((sync.updating || b.state.needsRescan) && Date.now() < fim) await new Promise((r) => setTimeout(r, 50));
  assert.equal(b.state.needsRescan, false);
  assert.ok(Object.values(b.state.keys).some((k) => k.index === 2001), 'achou o endereço 2001');
  assert.equal(b.state.nextKey, 2002, 'nenhuma chave usada volta a ser entregue');
  assert.ok(b.state.rescannedUpTo < 2002 + RECOVERY_GAP, 'as próximas aberturas não refazem a busca funda');
});
