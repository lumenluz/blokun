import { addressFromText, addressToText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { MINING_ADDRESS_COUNT } from './native-pool-download.js';

export const LIMITE_RESTAURACAO = 'Aguarde um pagamento confirmado em um endereço já emitido e ainda sem uso antes de gerar outra lista.';
const GAP = 500; // Janela usada por Wallet.rescan.
const filas = new WeakMap();

function naVez(wallet, fn) {
  const owner = wallet.state;
  const pedido = (filas.get(owner) ?? Promise.resolve()).then(fn);
  filas.set(owner, pedido.catch(() => {}));
  return pedido;
}

function exigirCarteira(wallet, owner) {
  if (wallet.locked || wallet.state !== owner) throw new Error('Destrave a carteira primeiro');
}

// Só endereços encontrados na cadeia principal podem fazer a restauração
// avançar com segurança. Pagamentos pendentes e do outro lado de um buraco
// não contam como âncoras para liberar a próxima emissão.
function ultimoIndiceRecuperavel(owner, chain) {
  const indices = new Set();
  for (const hex of chain.best) {
    for (const { tx } of chain.entries.get(hex).txs) {
      for (const out of tx.outputs) {
        const index = owner.keys[toHex(out.addr)]?.index;
        if (Number.isInteger(index)) indices.add(index);
      }
    }
  }
  let ultimo = -1;
  for (const index of [...indices].sort((a, b) => a - b)) {
    if (index - ultimo > GAP) break;
    ultimo = index;
  }
  return ultimo;
}

function exigirInicioRecuperavel(owner, chain) {
  if (owner.nextKey - ultimoIndiceRecuperavel(owner, chain) > GAP) throw new Error(LIMITE_RESTAURACAO);
}

export async function lerEnderecosExportados(owner, chain, lines = owner.pcMiningAddresses) {
  if (!Array.isArray(lines) || !lines.length || new Set(lines).size !== lines.length) return null;
  try {
    const enderecos = await Promise.all(lines.map(async line => toHex(await addressFromText(line))));
    if (!enderecos.every(hex => owner.keys[hex])) return null;
    const semPagamento = new Set(enderecos.filter(hex => !owner.keys[hex].used));
    for (const outs of chain.allOutputs.values()) for (const { addr } of outs) semPagamento.delete(toHex(addr));
    return { enderecos, semPagamento };
  } catch { return null; }
}

async function derivar(wallet, chain, owner, quantidade, label, onProgress = null) {
  exigirCarteira(wallet, owner);
  exigirInicioRecuperavel(owner, chain);
  const enderecos = [];
  for (let i = 0; i < quantidade; i++) {
    enderecos.push(await wallet.newAddress(label));
    // 2.000 chaves W-OTS+: devolve a vez ao navegador a cada 25 para a aba não travar, e mostra o andamento
    if ((i + 1) % 25 === 0 || i + 1 === quantidade) {
      onProgress?.(i + 1, quantidade);
      await new Promise((r) => setTimeout(r, 0));
      exigirCarteira(wallet, owner);
    }
  }
  exigirCarteira(wallet, owner);
  return enderecos;
}

export function derivarListaDaPool(wallet, chain, quantidade) {
  const owner = wallet.state;
  return naVez(wallet, async () => {
    const enderecos = await derivar(wallet, chain, owner, quantidade, 'pool');
    return enderecos.map(addr => ({ tipo: 1, addr }));
  });
}

export function exportarEnderecosDeMineracao(wallet, chain, owner = wallet.state, { onProgress } = {}) {
  return naVez(wallet, async () => {
    exigirCarteira(wallet, owner);
    const anterior = await lerEnderecosExportados(owner, chain);
    exigirCarteira(wallet, owner);
    // nenhum recebeu nada ainda: o mesmo arquivo (baixar duas vezes não gasta chaves)
    if (anterior?.semPagamento.size === MINING_ADDRESS_COUNT) return owner.pcMiningAddresses;
    const ultimo = ultimoIndiceRecuperavel(owner, chain);
    if (owner.nextKey - ultimo > GAP) {
      // Um lote novo deixaria um buraco maior que a janela da restauração (500). Enquanto houver endereços do lote
      // atual sem pagamento, devolve esses, na ordem, sem derivar nada: o minerador continua e nada se perde.
      if (ultimo >= 0 && anterior && anterior.semPagamento.size >= 20) {
        return owner.pcMiningAddresses.filter((_, i) => anterior.semPagamento.has(anterior.enderecos[i]));
      }
      throw new Error(LIMITE_RESTAURACAO);
    }
    const enderecos = await derivar(wallet, chain, owner, MINING_ADDRESS_COUNT, 'minerar-pc', onProgress);
    const lines = await Promise.all(enderecos.map(addr => addressToText(addr)));
    exigirCarteira(wallet, owner);
    owner.pcMiningAddresses = lines;
    wallet.save();
    return lines;
  });
}
