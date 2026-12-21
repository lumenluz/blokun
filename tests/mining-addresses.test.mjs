import assert from 'node:assert/strict';
import { addressFromText, addressToText } from '../src/core/address.js';
import { toHex } from '../src/core/bytes.js';
import { RECOVERY_GAP } from '../src/core/keys.js';
import { derivarListaDaPool, exportarEnderecosDeMineracao, LIMITE_RESTAURACAO } from '../src/ui/mining-addresses.js';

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
    async newAddresses(count, label, { onProgress } = {}) {
      const list = [];
      for (let i = 1; i <= count; i++) { list.push(await this.newAddress(label)); if (i % 25 === 0 || i === count) onProgress?.(i, count); }
      return list;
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

const passos = [];
await exportarEnderecosDeMineracao(wallet(3), chain, undefined, { onProgress: (d, t) => passos.push([d, t]) });
assert.equal(passos.length, 80); assert.deepEqual(passos.at(-1), [2000, 2000]);

const cadeia = () => ({ best: [], entries: new Map(), allOutputs: new Map() });
const pagar = async (linhas, nome, c = chain) => {
  const outs = await Promise.all(linhas.map(async (l) => ({ addr: await addressFromText(l) })));
  c.best.push(nome); c.entries.set(nome, { txs: [{ tx: { outputs: outs } }] }); c.allOutputs.set(nome, outs);
};
// 1 pagamento no começo: outro lote de 2.000 passaria do alcance da recuperação; devolve o restante, sem derivar
await pagar([primeira[0]], 'b1');
assert.deepEqual(await exportarEnderecosDeMineracao(w, chain), primeira.slice(1));
assert.equal(w.state.nextKey, 2000, 'reuso não avança nextKey');
// consumido até perto do fim: renova
await pagar(primeira.slice(1, 1600), 'b2');
const novo = await exportarEnderecosDeMineracao(w, chain);
assert.equal(novo.length, 2000); assert.ok(novo.every((e) => !primeira.includes(e))); assert.equal(w.state.nextKey, 4000);
assert.deepEqual(await exportarEnderecosDeMineracao(w, chain), novo, 'baixar de novo sem pagamento devolve o mesmo');

// nuvem primeiro (lote pequeno), download depois (2.000); e a nuvem aproveita o lote baixado
const w5 = wallet(5); const c5 = cadeia();
const nuvem = await exportarEnderecosDeMineracao(w5, c5, undefined, { quantidade: 300 });
assert.equal(nuvem.length, 300);
assert.deepEqual(await exportarEnderecosDeMineracao(w5, c5, undefined, { quantidade: 300 }), nuvem);
const baixado = await exportarEnderecosDeMineracao(w5, c5);
assert.equal(baixado.length, 2000); assert.equal(w5.state.nextKey, 2300);
assert.deepEqual(await exportarEnderecosDeMineracao(w5, c5, undefined, { quantidade: 300 }), baixado);

// pagamento só fora da cadeia principal não conta como âncora: bloqueia em vez de abrir buraco
const w2 = wallet(4); const c2 = cadeia();
const l2 = await exportarEnderecosDeMineracao(w2, c2);
c2.allOutputs.set('ramo', [{ addr: await addressFromText(l2[0]) }]);
await assert.rejects(() => exportarEnderecosDeMineracao(w2, c2), { message: LIMITE_RESTAURACAO });
assert.equal(w2.state.nextKey, 2000);

// sorteio: com qualquer ordem de pedidos e pagamentos, o trecho sem pagamento nunca passa do alcance da recuperação
let semente = 7; const rnd = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let caso = 0; caso < 12; caso++) {
  const x = wallet(20 + caso); const c = cadeia(); const pagos = new Set();
  for (let passo = 0; passo < 25; passo++) {
    const sorte = rnd();
    try {
      if (sorte < 0.3) await exportarEnderecosDeMineracao(x, c, undefined, { quantidade: 300 });
      else if (sorte < 0.5) await exportarEnderecosDeMineracao(x, c);
      else if (sorte < 0.7) await derivarListaDaPool(x, c, 100);
      else if (x.state.pcMiningAddresses) {
        const n = Math.floor(rnd() * x.state.pcMiningAddresses.length);
        const linha = x.state.pcMiningAddresses[n]; await pagar([linha], `p${passo}`, c);
        pagos.add(x.state.keys[toHex(await addressFromText(linha))].index);
      }
    } catch (e) { assert.equal(e.message, LIMITE_RESTAURACAO); }
    let anterior = -1;
    for (const i of [...pagos].sort((a, b) => a - b)) { assert.ok(i - anterior <= RECOVERY_GAP); anterior = i; }
    assert.ok(x.state.nextKey - anterior <= RECOVERY_GAP, `caso ${caso}, passo ${passo}`);
  }
}
console.log('✓ endereços do minerador: 2.000 no download, 300 na nuvem, reuso, renovação, isolamento e alcance da recuperação (12 carteiras sorteadas)');
