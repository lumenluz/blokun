import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toBase64 } from '../src/core/bytes.js';
import { KIND_BLOCK, KIND_TX, NostrSync, makeEvent } from '../src/transport/nostr.js';
import { scanMiningWindow, scanPublicationKeys, scanMiningDistribution, scanReplacedBlocks, scanDelayedPayments, leadingMiningSignature } from '../src/ui/scan-mining.js';

const vendor = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${vendor}; return nobleSchnorr;`)();
const now = 180_000;
const target = work => (1n << 256n) / BigInt(work) - 1n;
const block = (height, time, work, id = height, prevHex = null) => ({
  height, hex: id.toString(16).padStart(64, '0'), prevHex, header: { time }, target: target(work), bytes: Uint8Array.of(id),
});
const g = block(0, now - 86_401, 1);
const a = block(1, now - 86_400, 1, 1, g.hex);
const b = block(2, now - 600, 2, 2, a.hex);
const c = block(3, now - 120, 3, 3, b.hex);
const d = block(4, now + 1, 4, 4, c.hex);
const fork = block(3, now - 90, 8, 13, b.hex);
const chain = {
  best: [g.hex, a.hex, b.hex, c.hex, d.hex], height: 4,
  net: { id: 'test', blockTime: 600, maxBlockBytes: 262_144 },
  entries: new Map([g, a, b, c, d, fork].map(row => [row.hex, row])),
  entryAt(height) { return this.entries.get(this.best[height]); },
  onChange() { return () => {}; },
  mempool: new Map([[1, { t: 1000 }], [2, { t: 1001 }]]),
  pendingTx: new Map([[3, { t: 0 }]]),
};
assert.deepEqual(scanMiningWindow(chain, 30), [d, c, b, a]);
assert.deepEqual(scanMiningWindow(chain, 2), [d, c]);
assert.deepEqual(scanMiningWindow(chain, 'day', now), [c, b]);
assert.equal(scanReplacedBlocks(chain, c), 0);
chain.best.splice(3, 2, fork.hex);
chain.height = 3;
assert.equal(scanReplacedBlocks(chain, d), 2);
assert.equal(scanReplacedBlocks(chain, fork), 0);
assert.equal(scanDelayedPayments(chain, 1_201_000), 1);

const labeled = (row, label) => ({
  ...row, txs: [{ tx: { coinbase: { extra: new TextEncoder().encode(label) } } }],
});
const tagged = [labeled(a, 'BlunMiner'), labeled(b, 'BlunMiner'), labeled(c, 'BKP1'), labeled(d, 'Blokun')];
assert.deepEqual(leadingMiningSignature(tagged), { key: 'BlunMiner', share: 30 });
assert.equal(leadingMiningSignature(tagged.slice(2)), undefined);
assert.equal(leadingMiningSignature([]), undefined);

const secret = value => Uint8Array.from({ length: 32 }, () => value);
const sign = (row, who, delay, content = toBase64(row.bytes), network = 'test') =>
  makeEvent(secret(who), KIND_BLOCK, [['t', network], ['x', row.hex], ['h', String(row.height)]], content, row.header.time + delay);
const [b1, b2, b3, c1, c2, d1, d2, a1, a2, other] = await Promise.all([
  sign(b, 1, 10), sign(b, 1, 11), sign(b, 2, 71), sign(c, 2, 10), sign(c, 1, 70),
  sign(d, 3, 20, 'AAAA'), sign(d, 2, 301), sign(a, 1, 0), sign(a, 2, 0, toBase64(a.bytes), 'outra'), sign(d, 3, 20),
]);
const badSignature = { ...other, sig: '00'.repeat(64) };
const keys = await scanPublicationKeys([badSignature, b2, c2, a2, b3, c1, a1, b1, b1, d1, d2], [a, b, c, d], 'test');
assert.deepEqual([...keys].sort(), [[a.hex, a1.pubkey], [b.hex, a1.pubkey]]);
const shares = scanMiningDistribution([a, b, c, d], keys);
assert.deepEqual(shares, {
  attributed: 2, attributedShare: 30, top2: 30, top3: 30, sources: [{ key: a1.pubkey, share: 30 }],
});
const ranked = scanMiningDistribution([a, b, c, d], new Map([[a.hex, a1.pubkey], [b.hex, b3.pubkey], [c.hex, c1.pubkey], [d.hex, other.pubkey]]));
assert.deepEqual(ranked.sources.map(({ share }) => share), [50, 40, 10]);
assert.equal(ranked.top2, 90);
assert.equal(ranked.top3, 100);

const net = new NostrSync(chain, { relays: [] });
const sent = [];
const socket = { url: 'test', state: 'conectado', ws: { send(raw) { sent.push(JSON.parse(raw)); }, close() {} } };
net.running = true;
net.synced = false;
net.conns.set(socket.url, socket);
const response = net.readBlockPublications([b, d]);
const [[req, id, filter]] = sent;
assert.equal(req, 'REQ');
assert.deepEqual(filter['#x'], [b.hex, d.hex]);
assert.deepEqual(filter.kinds, [KIND_BLOCK]);
const incoming = (kind, data, sub = id) => net._onMessage(socket, JSON.stringify([kind, sub, data]));
await incoming('EVENT', c1);
await incoming('EVENT', d2);
await incoming('EVENT', { ...b1, kind: KIND_TX });
await incoming('EVENT', b1);
await incoming('EOSE');
assert.deepEqual(await response, [b1]);
assert.deepEqual(sent.slice(-1), [['CLOSE', id]]);
assert.equal(net.scanRequests.size, 0);
assert.equal(net.synced, false);
assert.equal(net.known.size, 0);

const controller = new AbortController();
const cancelled = net.readBlockPublications([b], controller.signal);
const openId = sent.at(-1)[1];
controller.abort();
assert.deepEqual(await cancelled, []);
assert.deepEqual(sent.at(-1), ['CLOSE', openId]);
assert.equal(net.scanRequests.size, 0);
net.destroy();
console.log('✓ Transparência: janelas, trabalho, anúncios assinados, reorgs, pagamentos e encerramento da consulta');
