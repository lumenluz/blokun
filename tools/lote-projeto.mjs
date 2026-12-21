// Confere um lote público da rede principal ou prepara os registros para o nó somente observação.
import { networkParams } from '../node/lib/networks.mjs';
import { readProjectBatch } from '../node/lib/project-addresses.mjs';
import { impressaoLista } from '../src/pool/rede.js';
import { TAXA_TEXTO_COMPLETO } from '../src/pool/taxa.js';
import { DOACAO_LISTA } from '../src/ui/donation.js';

const [modo, arquivo] = process.argv.slice(2);
try {
  if (!arquivo || !['validar', 'chaves'].includes(modo)) throw new Error('uso: node tools/lote-projeto.mjs validar|chaves arquivo.txt');
  const { batch, lines } = readProjectBatch(networkParams('mainnet'), arquivo);
  if (modo === 'chaves') {
    console.log(JSON.stringify(lines.map((address, offset) => ({ address, index: batch.from + offset }))));
  } else {
    if (batch.purpose === 'change') throw new Error('lote de uso interno do assinador. Publique apenas lotes de taxa ou doação');
    const { linhas: taxa } = await impressaoLista(TAXA_TEXTO_COMPLETO());
    const publicos = new Set([...taxa, ...DOACAO_LISTA]);
    if (lines.some(address => publicos.has(address))) throw new Error('o lote contém endereços já publicados para a taxa ou para doações');
    const { impressao } = await impressaoLista(lines.join('\n'));
    console.log(JSON.stringify({ finalidade: batch.purpose, lote: batch.id, enderecos: lines.length, impressao }, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
