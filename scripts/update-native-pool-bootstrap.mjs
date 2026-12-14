// Exporta uma cópia da cadeia principal, depois de verificar a prova de trabalho e cada bloco.
import { readFile, writeFile } from 'node:fs/promises';
import { Chain } from '../src/core/chain.js';
import { RELAYS } from '../src/transport/nostr.js';
import { blockRecord, verifyBootstrap } from '../miner/chain-bootstrap.mjs';
import { applyRelayHistory, readRelayHistory } from '../miner/relay-history.mjs';

const chain = await new Chain().init();
const snapshot = new URL('../miner/cadeia-inicial.bin', import.meta.url);
const baseline = await readFile(snapshot).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
if (baseline) await verifyBootstrap(chain, baseline);
const previous = chain.tip.work;
const since = chain.entryAt(Math.max(0, chain.height - 300)).header.time;
const events = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')) :
  (await Promise.allSettled(RELAYS.map(relay => readRelayHistory(relay, chain.net.id, since))))
    .flatMap(result => result.status === 'fulfilled' ? result.value : []);
await applyRelayHistory(chain, events);
if (!chain.height || chain.tip.work <= previous) throw new Error('Os relays não forneceram uma cadeia com mais trabalho.');
const records = [];
for (let height = 1; height <= chain.height; height++) {
  records.push(blockRecord(height, chain.entryAt(height).bytes));
}
await writeFile(snapshot, Buffer.concat(records));
console.log('Cadeia pública da Blokun conferida · #' + chain.height + ' · ' + chain.tipHex);
