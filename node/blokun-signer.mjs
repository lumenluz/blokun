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
//   blokun-signer export-fixed -dir=D -network=mainnet -count=100 [-out=fixed.json] [-threads=2]   (Root Address proposal)
//   blokun-signer export-project -dir=D -purpose=pool-fee -batch=pool-001 -out=pool-001.txt
//   blokun-signer recover-project -dir=D -in=pool-001.txt
//   blokun-signer sign     -dir=D -network=mainnet -in=unsigned.json -out=signed.json [-maxfee=0.1] [-yes] [-dryrun]
//   blokun-signer reconcile -dir=D -network=mainnet -in=reservations.json   (after init -restorephrasefile)
//
// The fee shown and checked is computed here from the previous transactions in the package (prevtxs), each hashed
// against its outpoint: a compromised online node cannot hide a fee. The change output is proven by deriving its key;
// everything else is listed as PAYMENT and summed. A signer restored from its phrase signs nothing
// until reconcile loads the node's key reservations (blokun_signerreservations), so no one-time key signs twice.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { installRuntime } from './lib/runtime.mjs';
import { Journal, writeFileAtomic } from './lib/storage.mjs';
import { seal, open as openBox } from './lib/secretbox.mjs';
import { deriveAddress, sign } from './lib/wots-native.mjs';
import { encodeAddress, decodeAddress, isFixed } from './lib/addr.mjs';
import { attachRootProofs } from './lib/root-proofs.mjs';
import { RootWorkers } from './lib/root-workers.mjs';
import { networkParams } from './lib/networks.mjs';
import { amountText, parseAmount } from './lib/amount.mjs';
import { encodeProjectBatch, projectBatch, readProjectBatch } from './lib/project-addresses.mjs';

installRuntime();
const { deriveMaster, seedToPhrase, phraseToSeed } = await import('../src/core/seed.js');
const { decodeTx, encodeTx, txidOf, sighash } = await import('../src/core/tx.js');
const { toHex, fromHex } = await import('../src/core/bytes.js');
const { abrirRaiz, sighashRaiz } = await import('../src/core/raiz.js');
const { montarRaiz } = await import('../src/core/raiz-criar.js');

const [cmd, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => { const s = a.replace(/^-+/, ''); const i = s.indexOf('='); return i < 0 ? [s, '1'] : [s.slice(0, i), s.slice(i + 1)]; }));
const die = (m) => { console.error(`error: ${m}`); process.exit(1); };
if (!opt.dir) die('-dir=<signer directory> is required');
const journal = new Journal(join(opt.dir, 'signer.log'));
await journal.acquireWriter().catch(error => die(error.message));
const ROOT_TYPE = 3; // 1,024 keys
// used: one-time key index → txid. usedFixed: 'type:account:key' → txid. fixed: account → { a, nos }, already computed.
const state = { box: null, used: new Map(), usedFixed: new Map(), fixed: new Map(), exportedFixed: 0, exported: 0, restored: false, reconciled: false };
const projectBatches = new Map();
for (const r of journal.read()) {
  if (r.t === 'init') { state.box = r.box; state.restored = !!r.restored; }
  if (r.t === 'reconciled') state.reconciled = true;
  if (r.t === 'export') state.exported = Math.max(state.exported, r.to);
  if (r.t === 'export' && r.project) projectBatches.set(r.project.id, r.project);
  if (r.t === 'fixed') state.fixed.set(r.n, { a: r.a, nos: r.nos });
  if (r.t === 'exportfixed') state.exportedFixed = Math.max(state.exportedFixed, r.to);
  if (r.t === 'sign') {
    for (const [map, list] of [[state.used, r.keys], [state.usedFixed, r.fixed ?? []]]) for (const i of list) {
      if (map.has(i) && map.get(i) !== r.txid) die('signer journal contains conflicting reservations');
      map.set(i, r.txid);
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
const net = () => {
  const [inicio, janela, limiar] = (opt.regtestraiz ?? '').split(',').map(Number);
  return networkParams(opt.network ?? 'mainnet', opt.network === 'regtest' ? { genesisTime: Number(opt.regtestgenesis ?? 1), raiz: opt.regtestraiz ? { inicio, janela, limiar } : null } : {});
};

if (cmd === 'init') {
  if (state.box) die('already initialised');
  const seed = opt.restorephrasefile ? await phraseToSeed(readFileSync(opt.restorephrasefile, 'utf8')) : new Uint8Array(randomBytes(32));
  journal.appendSync({ t: 'init', box: seal(seed, passphrase()), restored: opt.restorephrasefile ? true : undefined, c: Date.now() });
  console.log('Signer created. Write down the phrase (blokun-signer phrase) and keep it offline.');
  if (opt.restorephrasefile) console.log('Restored: before signing, load the node\'s key reservations: blokun-cli blokun_signerreservations > r.json, then blokun-signer reconcile -in=r.json');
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
} else if (cmd === 'export-fixed') {
  const n = net(), count = Number(opt.count ?? 100), from = opt.from !== undefined ? Number(opt.from) : state.exportedFixed, threads = Number(opt.threads ?? availableParallelism());
  if (!n.raiz) die('fixed addresses are not available on this network yet');
  if (!Number.isSafeInteger(count) || count < 1 || count > 100_000 || !Number.isSafeInteger(from) || from < 0) die('-count must be 1..100000 and -from a whole number');
  if (!Number.isSafeInteger(threads) || threads < 1 || threads > 256) die('-threads must be 1..256');
  const { master } = await unlock(), workers = new RootWorkers(threads);
  for (let i = from; i < from + count; i++) {
    if (state.fixed.has(i)) continue;
    // Each one costs about 11 s of one core, computed twice by different threads. Journaled: a stop resumes here.
    const r = await montarRaiz({ semente: master, tipo: ROOT_TYPE, conta: i, executores: workers.executores() });
    journal.appendSync({ t: 'fixed', n: i, a: r.addr, nos: r.nos });
    state.fixed.set(i, { a: r.addr, nos: r.nos });
    if (opt.out) console.log(`  ${i - from + 1} of ${count}`);
  }
  await workers.close();
  // held: it may already belong to a customer (exported before, or by the signer this phrase comes from). The node
  // watches it and hands it out only after blokun_assignfixed.
  const list = Array.from({ length: count }, (_, k) => ({ address: encodeAddress(n, fromHex(state.fixed.get(from + k).a), ROOT_TYPE), account: from + k, nodes: state.fixed.get(from + k).nos, ...(state.restored || from + k < state.exportedFixed ? { held: true } : {}) }));
  journal.appendSync({ t: 'exportfixed', from, to: from + count, c: Date.now() });
  const text = JSON.stringify(list);
  if (opt.out) writeFileAtomic(opt.out, text, 0o644); else console.log(text);
  if (opt.out) console.log(`exported ${count} fixed addresses (account ${from}..${from + count - 1}) to ${opt.out}. Import with blokun_importsignerkeys.`);
} else if (cmd === 'export-project') {
  if (!opt.out) die('-out=<new public address file> is required');
  if (existsSync(opt.out)) die('output file already exists; choose a new path to download the same batch again');
  const n = net();
  const previous = projectBatches.get(opt.batch);
  if (state.restored && !projectBatches.size) die('recover all previously exported project files before creating another batch');
  const batch = projectBatch(n.id, opt.purpose, opt.batch, previous?.from ?? state.exported);
  if (previous && (previous.purpose !== batch.purpose || previous.network !== batch.network)) {
    die('batch name is already reserved for another purpose or network');
  }
  const { master } = await unlock();
  const text = encodeProjectBatch(n, master, batch);
  // Reserve the range before publishing the file. Repeating the same batch name
  // reproduces the file after a failed write without allocating another range.
  if (!previous) journal.appendSync({ t: 'export', from: batch.from, to: batch.to, project: batch, c: Date.now() });
  writeFileSync(opt.out, text, { flag: 'wx', mode: 0o644 });
  console.log(`exported ${batch.to - batch.from} public addresses for ${batch.purpose} to ${opt.out}`);
} else if (cmd === 'recover-project') {
  if (!opt.in) die('-in=<public address file> is required');
  const { master } = await unlock();
  const { batch } = readProjectBatch(net(), opt.in, master);
  const previous = projectBatches.get(batch.id);
  if (previous && (previous.from !== batch.from || previous.purpose !== batch.purpose || previous.network !== batch.network)) {
    die('batch name is already reserved for a different batch');
  }
  for (const other of projectBatches.values()) {
    if (other.id !== batch.id && batch.from < other.to && other.from < batch.to) die('batch overlaps a previously reserved range');
  }
  if (!previous) journal.appendSync({ t: 'export', from: batch.from, to: batch.to, project: batch, c: Date.now() });
  console.log(`verified ${batch.to - batch.from} addresses and reserved indexes ${batch.from}..${batch.to - 1}`);
} else if (cmd === 'reconcile') {
  if (!opt.in) die('-in=reservations.json is required (from blokun_signerreservations on the watch-only node)');
  const r = JSON.parse(readFileSync(opt.in, 'utf8'));
  const n = net();
  if (r.format !== 'blokun-signer-reservations-v1') die('not a blokun-signer-reservations-v1 file');
  if (r.network !== n.id) die(`file is for ${r.network}, signer runs ${n.id}`);
  if (!Array.isArray(r.entries)) die('entries missing');
  const byTx = new Map();
  for (const e of r.entries) {
    if (!Number.isSafeInteger(e?.index) || e.index < 0 || e.index > 0xffffffff || typeof e.txid !== 'string' || !/^([0-9a-f]{64}|external)$/.test(e.txid)) die(`bad entry ${JSON.stringify(e)}`);
    const bound = state.used.get(e.index);
    if (bound && bound !== e.txid) die(`key ${e.index}: the signer bound it to ${bound}, the node to ${e.txid}. Two transactions for one one-time key: stop and investigate before signing anything.`);
    if (bound) continue;
    if (!byTx.has(e.txid)) byTx.set(e.txid, []);
    byTx.get(e.txid).push(e.index);
  }
  const fixedByTx = new Map(), fixedList = r.fixed ?? [];
  if (!Array.isArray(fixedList)) die('bad list of fixed address keys');
  for (const e of fixedList) {
    if (![e?.account, e?.type, e?.key].every((v) => Number.isSafeInteger(v) && v >= 0) || typeof e.txid !== 'string' || !/^[0-9a-f]{64}$/.test(e.txid)) die(`bad entry ${JSON.stringify(e)}`);
    const id = `${e.type}:${e.account}:${e.key}`, bound = state.usedFixed.get(id);
    if (bound && bound !== e.txid) die(`key ${e.key} of fixed address ${e.account}: the signer bound it to ${bound}, the node to ${e.txid}. Two transactions for one one-time key: stop and investigate before signing anything.`);
    if (!bound) fixedByTx.set(e.txid, [...(fixedByTx.get(e.txid) ?? []), id]);
  }
  for (const [txid, keys] of byTx) journal.appendSync({ t: 'sign', txid, keys, reconciled: true, c: Date.now() });
  for (const [txid, fixed] of fixedByTx) journal.appendSync({ t: 'sign', txid, keys: [], fixed, reconciled: true, c: Date.now() });
  journal.appendSync({ t: 'reconciled', height: Number.isSafeInteger(r.height) ? r.height : null, keys: r.entries.length + fixedList.length, c: Date.now() });
  console.log(`reconciled: ${r.entries.length + fixedList.length} reserved keys (${[...byTx.values(), ...fixedByTx.values()].reduce((s, k) => s + k.length, 0)} new) at node height ${r.height}. Signing enabled.`);
} else if (cmd === 'sign') {
  if (!opt.in || !opt.out) die('-in=unsigned.json and -out=signed.json are required');
  if (state.restored && !state.reconciled) die('this signer was restored from its phrase: run blokun-signer reconcile with the node\'s blokun_signerreservations first (otherwise a one-time key could sign twice)');
  const pkg = JSON.parse(readFileSync(opt.in, 'utf8'));
  const n = net();
  if (!['blokun-unsigned-v1', 'blokun-unsigned-v2'].includes(pkg.format)) die('not a blokun-unsigned file');
  if (pkg.network !== n.id) die(`file is for ${pkg.network}, signer runs ${n.id}`);
  const bytes = fromHex(pkg.unsigned);
  const reads = { raiz: !!n.raiz }, { tx, off } = decodeTx(bytes, 0, reads);
  if ((tx.version === 2 ? 'blokun-unsigned-v2' : 'blokun-unsigned-v1') !== pkg.format || (tx.version ?? 1) > 2) die('the file format does not match the transaction version');
  if (off !== bytes.length || tx.coinbase) die('malformed transaction');
  const id = await txidOf(tx);
  if (toHex(id) !== pkg.txid) die('txid does not match the transaction');
  if (pkg.inputs.length !== tx.inputs.length) die('input list does not match the transaction');
  const { master } = await unlock();
  // Every input must be one of our keys, at the index the node claims, and unused (or bound to this txid).
  const indexes = new Set(), fixedInputs = [], open = new Map(), workers = new RootWorkers(2);
  for (const [i, inp] of pkg.inputs.entries()) {
    if (tx.inputs[i].chave === undefined) continue;
    // Coin of a fixed address: the chain chose the key. Proven to be ours below, with the seed.
    const a = decodeAddress(n, inp.address), f = pkg.fixed?.[inp.address];
    if (a.error || !isFixed(a.type) || typeof f?.nodes !== 'string' || !Number.isSafeInteger(f.account) || f.account < 0) die(`input ${i}: the package has no data for fixed address ${inp.address}`);
    if (inp.key !== tx.inputs[i].chave) die(`input ${i}: the key in the list is not the key in the transaction`);
    if (`${toHex(tx.inputs[i].prevTxid)}:${tx.inputs[i].prevIndex}` !== inp.outpoint) die(`input ${i}: outpoint mismatch`);
    const id = `${a.type}:${f.account}:${inp.key}`, bound = state.usedFixed.get(id);
    if (bound && bound !== pkg.txid) die(`key ${inp.key} of ${inp.address} already signed ${bound}; refusing to sign a different transaction (one-time key)`);
    if (fixedInputs.some((x) => x.id === id)) die(`input ${i}: key ${inp.key} of ${inp.address} appears twice`);
    fixedInputs.push({ i, id, addrHex: a.hex, type: a.type, chave: inp.key, conta: f.account, nos: f.nodes });
  }
  for (const a of new Set(fixedInputs.map((x) => x.addrHex))) {
    const mine = fixedInputs.filter((x) => x.addrHex === a), [{ type, conta, nos }] = mine;
    try { open.set(a, await abrirRaiz(master, { tipo: type, conta, addr: a, nos }, mine.map((x) => x.chave), { folhas: (...x) => workers.folhas(...x) })); } catch (e) { die(`fixed address ${encodeAddress(n, fromHex(a), type)} does not belong to this signer (${e.message})`); }
  }
  for (const [i, inp] of pkg.inputs.entries()) {
    if (tx.inputs[i].chave !== undefined) continue;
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
  // Value of every input, proven from the transaction that created it (never from the package's own numbers).
  if (!pkg.prevtxs || typeof pkg.prevtxs !== 'object') die('package has no prevtxs: update blokund (0.6.0 or later) so the signer can compute the fee itself');
  let totalIn = 0n;
  for (const [i, inp] of tx.inputs.entries()) {
    const ptxid = toHex(inp.prevTxid);
    const hex = pkg.prevtxs[ptxid];
    if (typeof hex !== 'string') die(`input ${i}: previous transaction ${ptxid} missing from prevtxs`);
    let prev;
    try { const b = fromHex(hex); const d = decodeTx(b, 0, reads); if (d.off !== b.length) throw new Error('trailing bytes'); prev = d.tx; } catch (e) { die(`input ${i}: previous transaction does not decode (${e.message})`); }
    if (toHex(await txidOf(prev)) !== ptxid) die(`input ${i}: previous transaction does not hash to ${ptxid}`);
    const out = prev.outputs[inp.prevIndex];
    if (!out) die(`input ${i}: previous transaction has no output ${inp.prevIndex}`);
    const owner = decodeAddress(n, pkg.inputs[i].address);
    if (toHex(out.addr) !== owner.hex || out.type !== owner.type) die(`input ${i}: the output belongs to another address`);
    totalIn += BigInt(out.value);
  }
  const totalOut = tx.outputs.reduce((sum, o) => sum + BigInt(o.value), 0n);
  if (totalOut > totalIn) die('outputs exceed inputs');
  const fee = totalIn - totalOut;
  if (pkg.fee != null && BigInt(pkg.fee) !== fee) die(`the package says fee ${amountText(pkg.fee)} BLUN, the transaction pays ${amountText(fee)} BLUN: refusing`);
  let maxFee;
  try { maxFee = parseAmount(opt.maxfee ?? '0.1', { allowZero: true }); } catch { die('-maxfee must be a BLUN amount'); }
  if (fee > maxFee) die(`fee ${amountText(fee)} BLUN is above -maxfee=${amountText(maxFee)}: refusing (raise -maxfee only if intended)`);
  const oneTime = pkg.inputs.filter((x, i) => tx.inputs[i].chave === undefined), ours = new Set(oneTime.map((x) => decodeAddress(n, x.address).hex));
  for (const o of tx.outputs) if (ours.has(toHex(o.addr))) die(`an output pays ${encodeAddress(n, o.addr, o.type)}, an input address: its one-time key is being spent now, so that output would be stuck (refusing)`);
  console.log(`Transaction ${pkg.txid}\n  inputs  ${amountText(totalIn)} BLUN (${tx.inputs.length}, values proven from prevtxs)\n  fee     ${amountText(fee)} BLUN\n  outputs:`);
  // Change is recognised by deriving the key here; the package only suggests which index to try.
  const own = new Map();
  for (const index of Array.isArray(pkg.change) ? pkg.change.slice(0, 16) : []) if (Number.isSafeInteger(index) && index >= 0) own.set(toHex(deriveAddress(master, index)), index);
  // If this payment can never confirm, its one-time coins can only go to the return address signed here: it must be ours.
  const back = tx.devolucao ?? null;
  if (oneTime.length && !back && (tx.version === 2 || tx.outputs.some((o) => isFixed(o.type)))) die('the transaction has no return address: its coins could be stuck (refusing)');
  if (back) {
    const index = pkg.return;
    if (back.type !== 1 || !Number.isSafeInteger(index) || index < 0 || index > 0xffffffff || toHex(deriveAddress(master, index)) !== toHex(back.addr)) die('the return address does not belong to this signer (refusing)');
    if (state.used.has(index) || ours.has(toHex(back.addr))) die(`the return address is key ${index}, which already signed or signs now (refusing)`);
  }
  let leaving = 0n;
  for (const o of tx.outputs) {
    const index = o.type === 1 ? own.get(toHex(o.addr)) : undefined;
    if (index === undefined) leaving += BigInt(o.value);
    else if (state.used.has(index)) die(`the change goes to key ${index}, which already signed: that output would be stuck (refusing)`);
    console.log(`    ${amountText(o.value).padStart(20)} BLUN → ${encodeAddress(n, o.addr, o.type)}  ${index === undefined ? 'PAYMENT' : `change, verified: signer key ${index}`}`);
  }
  if (back) console.log(`  return address, verified: signer key ${pkg.return} (used only if this payment can never confirm)`);
  console.log(`  total leaving this wallet: ${amountText(leaving)} BLUN + fee ${amountText(fee)} BLUN`);
  if (opt.dryrun) { console.log('dry run: nothing signed'); journal.close(); process.exit(0); }
  if (!opt.yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('Sign? Type "sign" to confirm: ');
    rl.close();
    if (answer.trim() !== 'sign') die('cancelled');
  }
  // Durable before signing: from here on each key belongs to this txid.
  const keys = oneTime.map((x) => x.index), fixed = fixedInputs.map((x) => x.id);
  if (keys.some((k) => state.used.get(k) !== pkg.txid) || fixed.some((k) => state.usedFixed.get(k) !== pkg.txid)) journal.appendSync({ t: 'sign', txid: pkg.txid, keys, ...(fixed.length ? { fixed } : {}), c: Date.now() });
  attachRootProofs(tx, fixedInputs, open);
  const byInput = new Map(fixedInputs.map((x) => [x.i, x]));
  for (const [i, e] of tx.inputs.entries()) {
    const f = byInput.get(i);
    e.sig = f ? sign(open.get(f.addrHex).mestra, f.chave, await sighashRaiz(id, i, e.prevTxid, e.prevIndex, f.type, fromHex(f.addrHex), f.chave)) : sign(master, pkg.inputs[i].index, await sighash(id, i));
    e.sigs = [e.sig];
  }
  await workers.close();
  const signed = encodeTx(tx);
  writeFileAtomic(opt.out, JSON.stringify({ format: 'blokun-signed-v1', network: n.id, txid: pkg.txid, hex: toHex(signed) }), 0o644);
  console.log(`signed → ${opt.out}. Submit with: blokun-cli blokun_submitsigned ${pkg.txid} <hex>`);
} else {
  die('commands: init | phrase | export | export-fixed | export-project | recover-project | sign | reconcile');
}
journal.close();
if (!existsSync(opt.dir)) die('signer directory missing');
