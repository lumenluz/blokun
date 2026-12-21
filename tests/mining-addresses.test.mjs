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
assert.equal(new Set(primeira).size, 2000);
assert.equal(w.state.nextKey, 2000);
const outra = await exportarEnderecosDeMineracao(wallet(2), chain);
assert.ok(outra.every(endereco => !primeira.includes(endereco)), 'os endereços pertencem apenas à carteira que exportou');

// andamento: chamado a cada 25 e no fim
const passos = [];
await exportarEnderecosDeMineracao(wallet(3), chain, undefined, { onProgress: (d, t) => passos.push([d, t]) });
assert.equal(passos.length, 80); assert.deepEqual(passos.at(-1), [2000, 2000]);

const pagar = async (linhas, nome) => {
  const outs = await Promise.all(linhas.map(async (l) => ({ addr: await addressFromText(l) })));
  chain.best.push(nome); chain.entries.set(nome, { txs: [{ tx: { outputs: outs } }] }); chain.allOutputs.set(nome, outs);
};
// 1 pagamento no começo do lote: um lote novo deixaria um buraco > 500; devolve os 1.999 sem pagamento, sem derivar
await pagar([primeira[0]], 'b1');
const resto = await exportarEnderecosDeMineracao(w, chain);
assert.equal(resto.length, 1999); assert.deepEqual(resto, primeira.slice(1));
assert.equal(w.state.nextKey, 2000, 'reuso não avança nextKey');
// lote consumido até perto do fim (último pago a ≤ 500 de nextKey): renova com 2.000 novos
await pagar(primeira.slice(1, 1600), 'b2');
const novo = await exportarEnderecosDeMineracao(w, chain);
assert.equal(novo.length, 2000); assert.ok(novo.every((e) => !primeira.includes(e)));
assert.equal(w.state.nextKey, 4000);
assert.deepEqual(await exportarEnderecosDeMineracao(w, chain), novo, 'baixar de novo sem pagamento devolve o mesmo');
// pagamento só fora da cadeia principal não conta como âncora: bloqueia em vez de abrir buraco
const w2 = wallet(4); const c2 = { best: [], entries: new Map(), allOutputs: new Map() };
const l2 = await exportarEnderecosDeMineracao(w2, c2);
c2.allOutputs.set('ramo', [{ addr: await addressFromText(l2[0]) }]);
await assert.rejects(() => exportarEnderecosDeMineracao(w2, c2), { message: LIMITE_RESTAURACAO });
assert.equal(w2.state.nextKey, 2000);
console.log('✓ endereços do minerador: 2.000 por lote, andamento, reuso do restante, renovação, isolamento e janela de restauração');
