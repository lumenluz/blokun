import assert from 'node:assert/strict';
import { addressFromText } from '../src/core/address.js';
import { toHex } from '../src/core/bytes.js';
import { exportarEnderecosDeMineracao, LIMITE_RESTAURACAO } from '../src/ui/mining-addresses.js';

function wallet(id = 1) {
  const state = { keys: {}, nextKey: 0 };
  return {
    state,
    save() {},
    async newAddress(label) {
      const index = state.nextKey++;
      const addr = new Uint8Array(32);
      addr[0] = id;
      new DataView(addr.buffer).setUint32(1, index);
      state.keys[toHex(addr)] = { index, label };
      return addr;
    },
  };
}

const chain = { best: [], entries: new Map(), allOutputs: new Map() };
const w = wallet();
const [primeira, deNovo] = await Promise.all([
  exportarEnderecosDeMineracao(w, chain),
  exportarEnderecosDeMineracao(w, chain),
]);
assert.deepEqual(primeira, deNovo);
assert.equal(new Set(primeira).size, 300);
assert.equal(w.state.nextKey, 300);
const outra = await exportarEnderecosDeMineracao(wallet(2), chain);
assert.ok(outra.every(endereco => !primeira.includes(endereco)), 'os endereços pertencem apenas à carteira que exportou');

const pago = await addressFromText(primeira[0]);
const outputs = [{ addr: pago }];
chain.best.push('bloco');
chain.entries.set('bloco', { txs: [{ tx: { outputs } }] });
chain.allOutputs.set('tx', outputs);
const segunda = await exportarEnderecosDeMineracao(w, chain);
assert.ok(segunda.every(endereco => !primeira.includes(endereco)));
const inicio = w.state.keys[toHex(await addressFromText(segunda[0]))].index;
assert.equal(inicio, 300);
assert.ok(inicio - w.state.keys[toHex(pago)].index <= 500, 'o primeiro pagamento do novo arquivo fica ao alcance da recuperação');
assert.deepEqual(await exportarEnderecosDeMineracao(w, chain), segunda);
assert.equal(w.state.nextKey, 600);

// Um pagamento observado fora da cadeia principal não pode liberar outra
// emissão além da distância que uma carteira restaurada alcançaria.
chain.best.length = 0;
const pagoNoRamo = await addressFromText(segunda[0]);
chain.allOutputs.set('tx-ramo', [{ addr: pagoNoRamo }]);
await assert.rejects(() => exportarEnderecosDeMineracao(w, chain), { message: LIMITE_RESTAURACAO });
assert.equal(w.state.nextKey, 600, 'bloqueio não deixa um novo buraco de derivação');
console.log('✓ endereços do minerador: reuso, renovação, isolamento de carteiras e janela de restauração');
