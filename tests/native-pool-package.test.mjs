import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { addressToText } from '../src/core/address.js';
import { MINING_ADDRESS_COUNT, poolZipWithAddresses } from '../src/ui/native-pool-download.js';

const archive = process.argv[2] || 'dist/blokun-minerador-pool-windows-x64.zip';
const output = process.argv[3] || 'dist/blokun-minerador-pool-teste.zip';
const base = new Uint8Array(await readFile(archive));
const expected = (await readFile(archive + '.sha256', 'utf8')).split(' ')[0];
assert.equal(createHash('sha256').update(base).digest('hex'), expected);
assert.throws(() => poolZipWithAddresses(new Uint8Array(64), []), /inválido/);

assert.equal(MINING_ADDRESS_COUNT, 2000);
const addresses = await Promise.all(Array.from({ length: MINING_ADDRESS_COUNT }, (_, index) => {
  const address = createHash('sha256').update('fixture-offline-' + index).digest();
  return addressToText(address);
}));
const zip = poolZipWithAddresses(base, addresses);
await writeFile(output, new Uint8Array(await zip.arrayBuffer()));
