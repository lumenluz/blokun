import { readFileSync, statSync } from 'node:fs';
import { ADDR_TYPE_WOTS } from '../../src/core/tx.js';
import { PROJECT_BATCH_SIZE, PROJECT_BATCH_FORMAT, projectBatchHeader } from '../../src/core/project-batches.js';
import { decodeAddress, encodeAddress } from './addr.mjs';
import { deriveAddress } from './wots-native.mjs';

export { PROJECT_BATCH_SIZE };
const PURPOSES = { 'pool-fee': PROJECT_BATCH_SIZE, donations: PROJECT_BATCH_SIZE, change: 32 };
const BATCH_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function projectBatch(network, purpose, id, from) {
  if (!Object.hasOwn(PURPOSES, purpose)) throw new Error('-purpose must be pool-fee, donations or change');
  if (!BATCH_ID.test(id ?? '')) throw new Error('-batch must be a lowercase name with up to 48 letters, numbers or hyphens');
  const to = from + PURPOSES[purpose];
  if (!Number.isSafeInteger(from) || from < 0 || to > 2 ** 32) {
    throw new Error('project address index out of range');
  }
  return { network, purpose, id, from, to };
}

function addressAt(net, master, index) {
  return encodeAddress(net, deriveAddress(master, index));
}

export function encodeProjectBatch(net, master, batch) {
  const lines = [projectBatchHeader(batch)];
  for (let index = batch.from; index < batch.to; index++) lines.push(addressAt(net, master, index));
  return lines.join('\n') + '\n';
}

export function readProjectBatch(net, path, master = null) {
  if (statSync(path).size > 512 * 1024) throw new Error('project address file exceeds 512 KiB');
  const [header, ...lines] = readFileSync(path, 'utf8').trimEnd().split(/\r?\n/);
  const [marker, format, network, purpose, id, start, ...extra] = header.split(' ');
  if (marker !== '#' || format !== PROJECT_BATCH_FORMAT || network !== net.id ||
      !/^(0|[1-9][0-9]{0,9})$/.test(start ?? '') || extra.length) {
    throw new Error('invalid project address header or wrong network');
  }
  const batch = projectBatch(network, purpose, id, Number(start));
  if (lines.length !== batch.to - batch.from) throw new Error(`expected ${batch.to - batch.from} addresses`);
  const seen = new Set();
  for (const [offset, address] of lines.entries()) {
    const index = batch.from + offset;
    const parsed = decodeAddress(net, address);
    if (parsed.error || parsed.type !== ADDR_TYPE_WOTS || parsed.text !== address || seen.has(address)) {
      throw new Error(`invalid or repeated address at index ${index}`);
    }
    if (master && addressAt(net, master, index) !== address) {
      throw new Error(`address at index ${index} does not belong to this signer`);
    }
    seen.add(address);
  }
  return { batch, lines };
}
