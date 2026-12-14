import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Chain } from '../src/core/chain.js';
import { blockRecord, readBlockRecords, verifyBootstrap } from '../miner/chain-bootstrap.mjs';

const snapshot = await readFile(new URL('../miner/cadeia-inicial.bin', import.meta.url));
const chain = await new Chain().init();
const { records, consumed } = readBlockRecords(snapshot, chain.net.maxBlockBytes);
assert.equal(snapshot.length, consumed);
assert.ok(records.length >= 724);

const interrupted = Buffer.concat(records.slice(0, 80).map(({ height, bytes }) => blockRecord(height, bytes)));
assert.equal(await verifyBootstrap(chain, interrupted), 80);
assert.equal(chain.height, 80);
assert.equal(await verifyBootstrap(chain, snapshot), records.length);
assert.equal(chain.height, records.length);
assert.equal(await verifyBootstrap(chain, snapshot), records.length);
await assert.rejects(verifyBootstrap(await new Chain().init(), snapshot.subarray(0, snapshot.length - 1)), /incompleta/);

const broken = Buffer.from(blockRecord(1, records[0].bytes));
broken[8] = 0xff; // versão de bloco inválida
await assert.rejects(verifyBootstrap(await new Chain().init(), broken), /recusado/);
console.log('Cadeia pública conferida desde o gênese · retomada de #80 para #' + chain.height + ' · cópia truncada ou inválida recusada');
