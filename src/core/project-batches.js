import { addressFromText } from './address.js';
import { toHex } from './bytes.js';

export const PROJECT_BATCH_SIZE = 5001;
export const PROJECT_BATCH_FORMAT = 'blokun-project-addresses-v1';

// These fixed ranges belong to the site's project wallet. They are outside
// the sequential indexes used for ordinary receiving, change and mining.
export const PROJECT_INDEX_START = 2 ** 31;
const ranges = new Map([
  ['pool-fee', { id: 'carteira-taxa-001', from: PROJECT_INDEX_START }],
  ['donations', { id: 'carteira-doacao-001', from: PROJECT_INDEX_START + PROJECT_BATCH_SIZE }],
]);

export function siteProjectBatch(network, purpose) {
  const range = ranges.get(purpose);
  if (!range) throw new Error('Finalidade de lote inválida');
  return { network, purpose, ...range, to: range.from + PROJECT_BATCH_SIZE };
}

export function projectBatchHeader({ network, purpose, id, from }) {
  return `# ${PROJECT_BATCH_FORMAT} ${network} ${purpose} ${id} ${from}`;
}
/** Public, ordered addresses. Decode the full list only for its owner. */
export function projectPaymentBatch(network, purpose, text) {
  const { from, to } = siteProjectBatch(network, purpose);
  const lines = text.trim().split(/\r?\n/);
  if (lines.length !== to - from) throw new Error('Lote de endereços do projeto incompleto');
  let decoded;
  return {
    purpose, from, first: lines[0],
    addresses() {
      return decoded ??= (async () => {
        const addresses = [];
        for (const text of lines) addresses.push(toHex(await addressFromText(text)));
        return addresses;
      })().catch(error => {
        decoded = undefined;
        throw error;
      });
    },
  };
}
