#!/usr/bin/env node
// blokun-signer · offline (air-gapped) signer for cold wallets.
//
// The online node runs with -watchonly and never holds keys. This tool holds the seed, exports
// addresses with their key index, and signs the unsigned withdrawals the node prepares
// (blokun_createunsigned). It keeps its own journal of which key signed which txid and refuses to
// sign a different transaction with a key that already signed: W-OTS+ keys are one-time.
//
//   blokun-signer init     -dir=D [-restorephrasefile=F]        (passphrase in env BLOKUN_SIGNER_PASSPHRASE)
//   blokun-signer phrase   -dir=D
//   blokun-signer export   -dir=D -network=mainnet -count=1000 [-out=keys.json]
//   blokun-signer sign     -dir=D -network=mainnet -in=unsigned.json -out=signed.json [-yes]

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { installRuntime } from './lib/runtime.mjs';
import { Journal, writeFileAtomic } from './lib/storage.mjs';
import { seal, open as openBox } from './lib/secretbox.mjs';
import { deriveAddress, sign } from './lib/wots-native.mjs';
import { encodeAddress, decodeAddress } from './lib/addr.mjs';
import { networkParams } from './lib/networks.mjs';
import { amountText } from './lib/amount.mjs';

installRuntime();
const { deriveMaster, seedToPhrase, phraseToSeed } = await import('../src/core/seed.js');
const { decodeTx, encodeTx, txidOf, sighash } = await import('../src/core/tx.js');
const { toHex, fromHex } = await import('../src/core/bytes.js');

const [cmd, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => { const s = a.replace(/^-+/, ''); const i = s.indexOf('='); return i < 0 ? [s, '1'] : [s.slice(0, i), s.slice(i + 1)]; }));
const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
if (!opt.dir) die('-dir=<signer directory> is required');
const journal = new Journal(join(opt.dir, 'signer.log'));
await journal.acquireWriter().catch(error => die(error.message));
const state = { box: null, used: new Map(), exported: 0 };
for (const r of journal.read()) {
  if (r.t === 'init') state.box = r.box;
  if (r.t === 'export') state.exported = Math.max(state.exported, r.to);
  if (r.t === 'sign') {
    for (const i of r.keys) {
      if (state.used.has(i) && state.used.get(i) !== r.txid) die('signer journal contains conflicting reservations');
      state.used.set(i, r.txid);
    }
  }
}

function passphrase() {
  const p = process.env.BLOKUN_SIGNER_PASSPHRASE;
  if (!p) die('set the passphrase in BLOKUN_SIGNER_PASSPHRASE');
  return p;
}
async function unlock() {
  if (!state.box) die('signer not initialised (run init)');
  const seed = openBox(state.box, passphrase());
  if (!seed) die('wrong passphrase');
  return { seed, master: await deriveMaster(seed) };
}
const net = () => networkParams(opt.network ?? 'mainnet', opt.network === 'regtest' ? { genesisTime: Number(opt.regtestgenesis ?? 1) } : {});

if (cmd === 'init') {
  if (state.box) die('already initialised');
  const seed = opt.restorephrasefile ? await phraseToSeed(readFileSync(opt.restorephrasefile, 'utf8')) : new Uint8Array(randomBytes(32));
  journal.appendSync({ t: 'init', box: seal(seed, passphrase()), c: Date.now() });
  console.log('Signer created. Write down the phrase (blokun-signer phrase) and keep it offline.');
} else if (cmd === 'phrase') {
  const { seed } = await unlock();
  console.log(await seedToPhrase(seed));
} else if (cmd === 'export') {
  const { master } = await unlock();
  const count = Number(opt.count ?? 1000);
  const from = opt.from !== undefined ? Number(opt.from) : state.exported;
  if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) die('-count must be 1..1000000');
  const n = net();
  const keys = [];
  for (let i = from; i < from + count; i++) keys.push({ address: encodeAddress(n, deriveAddress(master, i)), index: i });
  journal.appendSync({ t: 'export', from, to: from + count, c: Date.now() });
  const text = JSON.stringify(keys);
  if (opt.out) writeFileAtomic(opt.out, text, 0o644); else console.log(text);
  if (opt.out) console.log(`exported ${count} addresses (index ${from}..${from + count - 1}) to ${opt.out}. Import with blokun_importsignerkeys.`);
} else if (cmd === 'sign') {
  if (!opt.in || !opt.out) die('-in=unsigned.json and -out=signed.json are required');
  const pkg = JSON.parse(readFileSync(opt.in, 'utf8'));
  const n = net();
  if (pkg.format !== 'blokun-unsigned-v1') die('not a blokun-unsigned-v1 file');
  if (pkg.network !== n.id) die(`file is for ${pkg.network}, signer runs ${n.id}`);
  const bytes = fromHex(pkg.unsigned);
  const { tx, off } = decodeTx(bytes);
  if (off !== bytes.length || tx.coinbase) die('malformed transaction');
  const id = await txidOf(tx);
  if (toHex(id) !== pkg.txid) die('txid does not match the transaction');
  if (pkg.inputs.length !== tx.inputs.length) die('input list does not match the transaction');
  const { master } = await unlock();
  // Every input must be one of our keys, at the index the node claims, and unused (or bound to this txid).
  const indexes = new Set();
  for (const [i, inp] of pkg.inputs.entries()) {
    if (!Number.isSafeInteger(inp.index) || inp.index < 0 || inp.index > 0xffffffff || indexes.has(inp.index)) {
      die('the withdrawal must use a different valid one-time key for each input');
    }
    indexes.add(inp.index);
    const a = decodeAddress(n, inp.address);
    if (a.error) die(`input ${i}: ${a.error}`);
    if (toHex(deriveAddress(master, inp.index)) !== a.hex) die(`input ${i}: key index ${inp.index} does not own ${inp.address}`);
    if (`${toHex(tx.inputs[i].prevTxid)}:${tx.inputs[i].prevIndex}` !== inp.outpoint) die(`input ${i}: outpoint mismatch`);
    const bound = state.used.get(inp.index);
    if (bound && bound !== pkg.txid) die(`key ${inp.index} already signed ${bound}; refusing to sign a different transaction (one-time key)`);
  }
  const ours = new Set(pkg.inputs.map((x) => decodeAddress(n, x.address).hex));
  console.log(`Transaction ${pkg.txid}\n  fee ${amountText(pkg.fee)} BLUN\n  outputs:`);
  for (const o of tx.outputs) {
    const hex = toHex(o.addr);
    console.log(`    ${amountText(o.value).padStart(20)} BLUN → ${encodeAddress(n, o.addr, o.type)}${ours.has(hex) ? '  (input address!)' : ''}`);
  }
  if (!opt.yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('Sign? Type "sign" to confirm: ');
    rl.close();
    if (answer.trim() !== 'sign') die('cancelled');
  }
  const newKeys = pkg.inputs.map((x) => x.index).filter((i) => state.used.get(i) !== pkg.txid);
  if (newKeys.length) journal.appendSync({ t: 'sign', txid: pkg.txid, keys: pkg.inputs.map((x) => x.index), c: Date.now() });
  for (let i = 0; i < tx.inputs.length; i++) {
    const sig = sign(master, pkg.inputs[i].index, await sighash(id, i));
    tx.inputs[i].sig = sig; tx.inputs[i].sigs = [sig];
  }
  const signed = encodeTx(tx);
  writeFileAtomic(opt.out, JSON.stringify({ format: 'blokun-signed-v1', network: n.id, txid: pkg.txid, hex: toHex(signed) }), 0o644);
  console.log(`signed → ${opt.out}. Submit with: blokun-cli blokun_submitsigned ${pkg.txid} <hex>`);
} else {
  die('commands: init | phrase | export | sign');
}
journal.close();
if (!existsSync(opt.dir)) die('signer directory missing');
