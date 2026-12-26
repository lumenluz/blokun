// Cold storage and the Root Address proposal (dormant): a watch-only node without keys and blokun-signer as a separate
// program. Recovering stuck coins needs no signer: it repeats signatures the node already has.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';

installRuntime();
const { networkParams } = await import('../lib/networks.mjs');
const { encodeAddress, decodeAddress } = await import('../lib/addr.mjs');
const { trackOutputAddresses } = await import('../lib/chainview.mjs');
const { ExchangeWallet } = await import('../lib/wallet.mjs');
const { History } = await import('../lib/history.mjs');
const { Chain, memoryChainStore } = await import('../../src/core/chain.js');
const { criarRaiz, resumirRaiz } = await import('../../src/core/raiz.js');
const { decodeTx, encodeTx, txidOf } = await import('../../src/core/tx.js');
const { toHex, fromHex } = await import('../../src/core/bytes.js');
const { ATIVA_EM, COIN, chave, minerar, moedaSimples, pagar, vazios } = await import('../../tests/raiz-util.mjs');
const { startNode, startRelay, waitFor, GENESIS } = await import('./harness.mjs');

let n = 0;
const t = async (name, fn) => { if (process.env.SO && !new RegExp(process.env.SO).test(name)) return; const t0 = performance.now(); await fn(); n++; console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); };
const ok = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; };
const rede = (raiz) => networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 3, raiz });
const net = rede({ inicio: 1, janela: 4, limiar: 4 }), tmp = (p) => mkdtempSync(join(tmpdir(), `blokun-cold-${p}-`));
const falha = (p, re, code) => assert.rejects(p, (e) => { assert.match(e.message, re); if (code) assert.equal(e.code, code); return true; });
const env = { ...process.env, BLOKUN_SIGNER_PASSPHRASE: 'signer passphrase for tests' }, prog = new URL('../blokun-signer.mjs', import.meta.url).pathname;
const RAIZ = '-regtestraiz=1,4,4';
const cru = (dir, ...a) => spawnSync(process.execPath, ['--no-warnings', prog, ...a, `-dir=${dir}`, '-network=regtest', ...(a.includes('-semraiz') ? [] : [RAIZ])], { env, encoding: 'utf8' });
const rodar = (dir, ...a) => { const r = cru(dir, ...a); assert.equal(r.status, 0, r.stderr); return r.stdout; };
console.log('blokund · cold storage tests');

// One signer exported once; each test signs with its own copy of its journal.
const MODELO = tmp('signer');
rodar(MODELO, 'init'); rodar(MODELO, 'export', '-count=40', `-out=${join(MODELO, 'keys.json')}`); rodar(MODELO, 'export-fixed', '-count=3', `-out=${join(MODELO, 'fixed.json')}`);
const CHAVES = JSON.parse(readFileSync(join(MODELO, 'keys.json'), 'utf8')), FIXOS = JSON.parse(readFileSync(join(MODELO, 'fixed.json'), 'utf8'));
const copia = () => { const d = tmp('s'); cpSync(join(MODELO, 'signer.log'), join(d, 'signer.log')); return d; };
const LOJA = await criarRaiz(new Uint8Array(32).fill(5), 3), kLoja = `3:${toHex(LOJA.endereco)}`;

async function no({ file = join(tmp('n'), 'wallet.log'), cadeia = null, policy = {}, importar = true, params = net } = {}) {
  const chain = cadeia ?? new Chain(memoryChainStore(), { net: params, clock: () => 2_100_000_000 }), seen = trackOutputAddresses(chain); if (!cadeia) await chain.init();
  const w = new ExchangeWallet({ net: params, file, chain, seenAddresses: seen, policy: { spendMinConf: 1, ...policy } }); await w.open({ watchOnly: true });
  if (importar) await w.importSigner([...CHAVES, ...(params.raiz ? FIXOS : [])]);
  const enviar = async (bytes) => { const r = await chain.addTx(bytes); assert.ok(['aceita', 'duplicada'].includes(r.status), r.reason); return r; };
  const bloco = async () => { const m = await chain.template((await chave(900)).addr); return ok(await minerar(chain, { txs: m.txs.slice(1), taxas: m.fees })); };
  return { chain, w, file, enviar, bloco, s: copia(), h: new History({ chain, net: params, wallet: w, decodeTxBytes: (b) => decodeTx(b, 0, { raiz: true }) }) };
}
const ativo = async (o) => { const x = await no(o); await vazios(x.chain, Math.max(0, ATIVA_EM - x.chain.height - 1)); return x; };
const alvo = (a) => { const d = decodeAddress(net, a); assert.ok(!d.error, d.error); return { addr: d.addr, type: d.type, hex: d.hex }; };
const comum = async (i, valor) => { const a = (await chave(i)).addr; return { addrHex: toHex(a), type: 1, value: BigInt(valor), text: encodeAddress(net, a) }; };
const loja = (valor) => ({ addrHex: toHex(LOJA.endereco), type: 3, value: BigInt(valor), text: encodeAddress(net, LOJA.endereco, 3) });
let troco = 920;
const depositar = async (x, moeda, itens, conf = 13) => { const total = itens.reduce((s, [, v]) => s + v, 0), p = await pagar([moeda], [...itens.map(([a, value]) => ({ value, addr: alvo(a).addr, type: alvo(a).type })), ...(moeda.value > total ? [{ value: moeda.value - total, addr: (await chave(troco++)).addr }] : [])]); ok(await minerar(x.chain, { txs: [p.bytes] })); if (conf > 1) await vazios(x.chain, conf - 1); return p; };
const moeda = async (x, i) => { const m = await moedaSimples(x.chain, 700 + i); await vazios(x.chain, 3); return m; };
const unico = async (x) => (await x.w.newAddress()).text;
const assinar = (x, pkg, ...a) => { const d = tmp('p'), i = join(d, 'u.json'), o = join(d, 's.json'); writeFileSync(i, JSON.stringify(pkg)); const r = cru(x.s, 'sign', `-in=${i}`, `-out=${o}`, '-yes', ...a); return { ...r, out: existsSync(o) ? JSON.parse(readFileSync(o, 'utf8')) : null }; };
const sacar = async (x, outputs, requestId = null) => { const pkg = await x.w.createUnsigned({ outputs, requestId }), r = assinar(x, pkg); assert.equal(r.status, 0, r.stderr); await x.w.acceptSigned(pkg.txid, fromHex(r.out.hex)); return { pkg, ...r, bytes: fromHex(r.out.hex) }; };
const lerTx = (b) => decodeTx(b, 0, { raiz: true }).tx;
const estados = (x) => { x.w.coinsCache = null; return x.w.coins().map((c) => [c.value / COIN, c.status]).sort((a, b) => a[0] - b[0]); };

await t('networks without the proposal: same package as today, and no fixed address leaves the signer', async () => {
  const x = await no({ params: rede(null) }), m = await moeda(x, 1); await depositar(x, m, [[await unico(x), 10 * COIN]]); const pkg = await x.w.createUnsigned({ outputs: [await comum(30, 4 * COIN)] });
  assert.equal(pkg.format, 'blokun-unsigned-v1'); assert.equal(pkg.unsigned.slice(0, 2), '01'); assert.deepEqual(Object.keys(pkg), ['format', 'network', 'txid', 'fee', 'unsigned', 'inputs', 'prevtxs', 'change']);
  const r = assinar(x, pkg, '-semraiz'); assert.equal(r.status, 0, r.stderr); await x.w.acceptSigned(pkg.txid, fromHex(r.out.hex)); await x.enviar(fromHex(r.out.hex)); await x.bloco(); assert.ok(x.chain.txLoc.has(pkg.txid));
  const e = cru(copia(), 'export-fixed', '-count=1', '-semraiz'); assert.notEqual(e.status, 0); assert.match(e.stderr, /not available on this network/); await falha(x.w.importSigner(FIXOS), /not available|unsupported/);
});

await t('one fixed address per customer without any key online; restart; a one-time address is also kept', async () => {
  const x = await ativo(), a = await x.w.depositAddress('ana'), b = await x.w.depositAddress('bia'); assert.ok(a.fixed && b.fixed); assert.equal(a.address, FIXOS[0].address); assert.equal(b.address, FIXOS[1].address); await x.w.depositAddress('caio');
  const d = await x.w.depositAddress('duda'); assert.deepEqual([d.fixed, d.reason], [false, 'import-needed']); x.w.close(); const y = await no({ file: x.file, cadeia: x.chain, importar: false }); assert.equal((await y.w.depositAddress('ana')).address, a.address); assert.equal((await y.w.depositAddress('duda')).address, d.address, 'one-time: the same until it receives');
  await falha(y.w.importSigner([{ ...FIXOS[0], nodes: FIXOS[1].nodes }]), /does not match|not of/); const outro = { ...FIXOS[0], address: encodeAddress(net, LOJA.endereco, 3) }; await falha(y.w.importSigner([outro]), /does not match/); assert.equal(await y.w.importSigner(FIXOS), 0);
  const r = resumirRaiz(LOJA); await falha(y.w.importSigner([{ address: outro.address, account: 0, nodes: r.nos }]), /another signer/);
});

await t('withdrawal mixing fixed and one-time coins to a fixed address: signed offline, exact totals, return address proven', async () => {
  const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), a = await x.w.depositAddress('ana'), b = await x.w.depositAddress('bia'), u = await unico(x); await depositar(x, m, [[a.address, 10 * COIN], [a.address, 5 * COIN], [b.address, 7 * COIN], [u, 8 * COIN]], 5);
  assert.equal(x.w.balances().watchOnly, BigInt(30 * COIN)); await falha(x.w.createUnsigned({ outputs: [loja(20 * COIN)] }), /Insufficient/); await vazios(x.chain, 8);
  const { pkg, stdout, bytes } = await sacar(x, [loja(25 * COIN), await comum(30, 4 * COIN)]), tx = lerTx(bytes); assert.equal(pkg.format, 'blokun-unsigned-v2'); assert.equal(tx.version, 2); assert.equal(tx.inputs.length, 4); assert.equal(tx.grupos.length, 1); assert.ok(tx.devolucao);
  assert.match(stdout, /return address, verified: signer key \d+/); assert.match(stdout, /change, verified/); assert.match(stdout, /total leaving this wallet: 29 BLUN/); await x.enviar(bytes); await x.bloco(); assert.ok(x.chain.txLoc.has(pkg.txid)); assert.equal(x.w.balances().watchOnly, BigInt(COIN));
  assert.equal(x.h.listTransactions('*', 100, 0).filter((l) => l.category === 'receive' && ['ana', 'bia'].includes(l.label)).length, 3);
  await depositar(x, m2, [[a.address, 3 * COIN]]); const s = await sacar(x, [await comum(31, 3 * COIN)]); assert.equal(lerTx(s.bytes).devolucao, null, 'only fixed coins: they return to their own address'); assert.ok(lerTx(s.bytes).inputs[0].nos); await x.enviar(s.bytes); await x.bloco(); assert.ok(x.chain.txLoc.has(s.pkg.txid));
});

await t('a compromised online node: every altered package is refused and nothing is signed', async () => {
  const x = await ativo(), m = await moeda(x, 1), a = await x.w.depositAddress('ana'), u = await unico(x); await depositar(x, m, [[a.address, 10 * COIN], [u, 8 * COIN]]); const pkg = await x.w.createUnsigned({ outputs: [loja(17 * COIN)] }), antes = readFileSync(join(x.s, 'signer.log'), 'utf8');
  const refeito = async (mexer) => { const tx = lerTx(fromHex(pkg.unsigned)); mexer(tx); return { ...pkg, unsigned: toHex(encodeTx(tx)), txid: toHex(await txidOf(tx)) }; }, raizN = pkg.inputs.findIndex((i) => i.key !== undefined), fixo = pkg.fixed[a.address];
  const casos = { 'return to a stranger': [await refeito((tx) => { tx.devolucao = { type: 1, addr: new Uint8Array(32).fill(7) }; }), /return address/], 'no return address': [await refeito((tx) => { tx.devolucao = null; }), /return address/],
    'return without index': [{ ...pkg, return: null }, /return address/], 'other key in the list': [{ ...pkg, inputs: pkg.inputs.map((i, k) => (k === raizN ? { ...i, key: 1 } : i)) }, /key/], 'other account': [{ ...pkg, fixed: { [a.address]: { ...fixo, account: 1 } } }, /does not belong/],
    'altered nodes': [{ ...pkg, fixed: { [a.address]: { ...fixo, nodes: FIXOS[1].nodes } } }, /does not belong/], 'no fixed data': [{ ...pkg, fixed: {} }, /fixed address/], 'false fee': [{ ...pkg, fee: pkg.fee + 1 }, /fee/], 'other value': [{ ...pkg, prevtxs: {} }, /missing/],
    'old format': [{ ...pkg, format: 'blokun-unsigned-v1' }, /format/], 'one-time as fixed': [{ ...pkg, inputs: pkg.inputs.map((i, k) => (k === raizN ? { ...i, key: undefined, index: 3 } : i)) }, /key|index/] };
  for (const [nome, [p, re]] of Object.entries(casos)) { const r = assinar(x, p); assert.notEqual(r.status, 0, nome); assert.match(r.stderr, re, nome); assert.equal(r.out, null, nome); } assert.equal(readFileSync(join(x.s, 'signer.log'), 'utf8'), antes);
  const v1 = lerTx(fromHex(pkg.unsigned)), so = { coinbase: null, inputs: [{ ...v1.inputs[1 - raizN], sig: new Uint8Array(1120) }], outputs: [{ value: 8 * COIN, type: 3, addr: LOJA.endereco }] }, p1 = { ...pkg, format: 'blokun-unsigned-v1', unsigned: toHex(encodeTx(so)), txid: toHex(await txidOf(so)), inputs: [pkg.inputs[1 - raizN]], fee: 0 }; assert.match(assinar(x, p1).stderr, /return address/, 'version 1 to a fixed address has no way back');
  const certo = assinar(x, pkg); assert.equal(certo.status, 0, certo.stderr); const outro = await refeito((tx) => { tx.outputs[0].value -= 5000; }); assert.match(assinar(x, { ...outro, fee: null }).stderr, /of rblk1\S+ already signed/); assert.equal(assinar(x, pkg).out.hex, certo.out.hex, 'the same package signs the same bytes again');
});

await t('a damaged signed file is refused and does not block the good one', async () => {
  const x = await ativo(), m = await moeda(x, 1), a = await x.w.depositAddress('ana'); await depositar(x, m, [[a.address, 10 * COIN]]); const pkg = await x.w.createUnsigned({ outputs: [await comum(32, 9 * COIN)] }), hex = assinar(x, pkg).out.hex, b = fromHex(hex); b[200] ^= 1;
  await falha(x.w.acceptSigned(pkg.txid, b), /signature/i); assert.equal(x.w.intents.get(pkg.txid).signedHex, null); await falha(x.w.acceptSigned(pkg.txid, fromHex(pkg.unsigned)), /./); await x.w.acceptSigned(pkg.txid, fromHex(hex)); await x.enviar(fromHex(hex)); await x.bloco(); assert.ok(x.chain.txLoc.has(pkg.txid));
});

await t('the destination fills up: fixed and one-time coins come back without the signer', async () => {
  const x = await ativo(), m = await moeda(x, 1), a = await x.w.depositAddress('ana'), u = await unico(x); await depositar(x, m, [[a.address, 10 * COIN], [a.address, 6 * COIN], [u, 8 * COIN]]); const { bytes } = await sacar(x, [loja(23 * COIN)]); await x.enviar(bytes); assert.deepEqual(await x.w.recover(x.enviar), []);
  x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); await x.bloco(); assert.deepEqual(estados(x), [[6, 'recoverable'], [8, 'recoverable'], [10, 'recoverable']]); const l = await x.w.recover(x.enviar); assert.deepEqual(l.map((r) => [r.kind, r.amount, r.error]).sort((p, q) => p[1] - q[1]), [['unlock', 6 * COIN - 60_000, undefined], ['return', 8 * COIN - 80_000, undefined], ['unlock', 10 * COIN - 100_000, undefined]]);
  await x.bloco(); await vazios(x.chain, 12); assert.equal(x.w.balances().watchOnly, BigInt(24 * COIN - 240_000)); assert.equal(x.h.listTransactions('*', 100, 0).filter((q) => q.category === 'receive').length, 3, 'returned coins are not new deposits');
  const f = await sacar(x, [await comum(33, 23 * COIN)]); await x.enviar(f.bytes); await x.bloco(); assert.ok(x.chain.txLoc.has(f.pkg.txid), 'the returned coins can be withdrawn');
  const y = await no({ cadeia: x.chain }), res = await y.w.signerReservations(), morto = toHex(await txidOf(lerTx(bytes))); assert.ok(res.entries.some((q) => q.txid === morto)); assert.equal(res.fixed.filter((q) => q.txid === morto).length, 2, 'a rebuilt node binds the keys to the payment they signed, not to the return'); writeFileSync(join(x.s, 'res.json'), JSON.stringify(res)); rodar(x.s, 'reconcile', `-in=${join(x.s, 'res.json')}`);
});

await t('it filled up before being signed: the node asks for that signature, then recovers', async () => {
  const x = await ativo(), m = await moeda(x, 1), a = await x.w.depositAddress('ana'); await depositar(x, m, [[a.address, 10 * COIN]]); const pkg = await x.w.createUnsigned({ outputs: [loja(9 * COIN)] }); x.chain.raizes.set(kLoja, { comum: 512, coinbase: 0 }); x.w.coinsCache = null;
  const [r] = await x.w.recover(x.enviar); assert.equal(r.txid, null); assert.match(r.error, /sign/); assert.equal(r.of, pkg.txid); assert.deepEqual(x.w.unsignedPackage(pkg.txid), pkg); const s = assinar(x, pkg); await x.w.acceptSigned(pkg.txid, fromHex(s.out.hex)); const [v] = await x.w.recover(x.enviar); assert.equal(v.kind, 'unlock'); assert.ok(v.txid); await x.bloco(); assert.ok(x.chain.txLoc.has(v.txid));
});

await t('second deposit at a one-time address that already paid: recovered without the signer', async () => {
  const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), u = await unico(x); await depositar(x, m, [[u, 8 * COIN]]); const s = await sacar(x, [await comum(34, 7 * COIN)]); await x.enviar(s.bytes); await x.bloco(); await depositar(x, m2, [[u, 20 * COIN]], 2);
  const [r] = await x.w.recover(x.enviar); assert.deepEqual([r.kind, r.amount], ['second-deposit', 20 * COIN - 200_000]); await x.bloco(); assert.ok(x.chain.txLoc.has(r.txid)); assert.equal(x.w.balances().watchOnly, BigInt(21 * COIN - 200_000));
});

await t('a reorganisation gives a signed key to another deposit: refused by both programs, unlocked without the signer', async () => {
  for (const varias of [false, true]) {
    const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), a = await x.w.depositAddress('ana'), base = x.chain.tip; const pa = await pagar([m], varias ? [{ value: 30 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 20 * COIN, addr: alvo(a.address).addr, type: 3 }] : [{ value: 50 * COIN, addr: alvo(a.address).addr, type: 3 }]), pb = await pagar([m2], [{ value: 20 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 30 * COIN, addr: (await chave(945)).addr }]);
    ok(await minerar(x.chain, { txs: [pa.bytes] })); await vazios(x.chain, 12); const s = await sacar(x, [await comum(35, 45 * COIN)]); assert.equal(lerTx(s.bytes).grupos.length, varias ? 1 : 0);
    let pai = base; for (let i = 0; i < 16; i++) pai = ok(await minerar(x.chain, { pai, txs: i === 0 ? [pb.bytes] : i === 1 ? [pa.bytes] : [] })).entry; assert.equal(x.chain.tipHex, pai.hex); x.w.coinsCache = null;
    const presas = x.w.coins().filter((c) => c.type === 3 && c.status === 'recoverable').map((c) => c.value / COIN).sort((p, q) => p - q); assert.deepEqual(presas, varias ? [20, 30] : [20]); const l = await x.w.recover(x.enviar); assert.ok(l.every((r) => r.kind === 'unlock' && r.txid && !r.error), JSON.stringify(l)); await x.bloco(); for (const r of l) assert.ok(x.chain.txLoc.has(r.txid));
    await vazios(x.chain, 12); assert.equal(x.w.balances().watchOnly, BigInt(70 * COIN - presas.reduce((q, v) => q + v * 10_000, 0))); const f = await sacar(x, [await comum(36, 69 * COIN)]); await x.enviar(f.bytes); await x.bloco(); assert.ok(x.chain.txLoc.has(f.pkg.txid));
  }
});

await t('node rebuilt from nothing and signer restored from its phrase: used keys known from the chain, customers never mixed', async () => {
  const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), a = await x.w.depositAddress('ana'), b = await x.w.depositAddress('bia'), u = await unico(x); await depositar(x, m, [[a.address, 10 * COIN], [a.address, 6 * COIN], [u, 8 * COIN]]); const s = await sacar(x, [await comum(37, 23 * COIN)]); await x.enviar(s.bytes); await x.bloco();
  const dir = tmp('r'); writeFileSync(join(dir, 'f.txt'), rodar(x.s, 'phrase').trim()); rodar(dir, 'init', `-restorephrasefile=${join(dir, 'f.txt')}`); rodar(dir, 'export', '-count=40', `-out=${join(dir, 'k.json')}`); rodar(dir, 'export-fixed', '-count=3', `-out=${join(dir, 'x.json')}`); const k2 = JSON.parse(readFileSync(join(dir, 'k.json'), 'utf8')), f2 = JSON.parse(readFileSync(join(dir, 'x.json'), 'utf8'));
  assert.deepEqual(f2.map((q) => q.address), FIXOS.map((q) => q.address)); assert.ok(f2.every((q) => q.held)); const y = await no({ cadeia: x.chain, importar: false }); y.s = dir; await y.w.importSigner([...k2, ...f2]);
  const nv = await y.w.depositAddress('novo'); assert.equal(nv.fixed, false, 'bia has the second address, without a deposit yet: it must not go to somebody else'); assert.equal(y.w.rootUsed.size, 2); assert.equal(y.w.used.size, 1);
  assert.equal(y.w.imported.get(toHex(lerTx(s.bytes).devolucao.addr)).reserved, 'return', 'not free for a customer'); const res = await y.w.signerReservations(); assert.deepEqual(res.fixed.map((q) => [q.account, q.key, q.txid]), [[0, 0, s.pkg.txid], [0, 1, s.pkg.txid]]); assert.deepEqual(res.entries.map((q) => q.txid), [s.pkg.txid]); assert.match(assinar(y, s.pkg).stderr, /reconcile/); writeFileSync(join(dir, 'res.json'), JSON.stringify(res)); rodar(dir, 'reconcile', `-in=${join(dir, 'res.json')}`);
  const tx = lerTx(fromHex(s.pkg.unsigned)); tx.outputs[0].value -= 5000; assert.match(assinar(y, { ...s.pkg, unsigned: toHex(encodeTx(tx)), txid: toHex(await txidOf(tx)), fee: null }).stderr, /of rblk1\S+ already signed/);
  await depositar(y, m2, [[u, 5 * COIN], [b.address, 4 * COIN]]); const [r] = await y.w.recover(y.enviar); assert.deepEqual([r.kind, r.amount, r.error], ['second-deposit', 5 * COIN - 50_000, undefined], 'repeats the signature found on the chain'); await y.bloco(); assert.ok(y.chain.txLoc.has(r.txid));
  assert.deepEqual(await y.w.assignFixed({ [a.address]: 'ana', [b.address]: 'bia' }, { release: true }), { assigned: 2, released: 1 }); assert.equal((await y.w.depositAddress('bia')).address, b.address); assert.equal((await y.w.depositAddress('novo')).address, FIXOS[2].address);
});

await t('rebuilt node: a fixed coin whose key signed a payment found only on the chain is unlocked with that signature', async () => {
  const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), a = await x.w.depositAddress('ana'), b = await x.w.depositAddress('bia'), base = x.chain.tip; const pa = await pagar([m], [{ value: 14 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 16 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 9 * COIN, addr: alvo(b.address).addr, type: 3 }, { value: 11 * COIN, addr: alvo(b.address).addr, type: 3 }]), pb = await pagar([m2], [{ value: 20 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 30 * COIN, addr: (await chave(946)).addr }]);
  ok(await minerar(x.chain, { txs: [pa.bytes] })); await vazios(x.chain, 12); const s = await sacar(x, [await comum(38, 49 * COIN)]); assert.equal(lerTx(s.bytes).grupos.length, 2); await x.enviar(s.bytes); await x.bloco(); let pai = base; for (let i = 0; i < 18; i++) pai = ok(await minerar(x.chain, { pai, txs: i === 0 ? [pb.bytes] : [] })).entry; assert.equal(x.chain.tipHex, pai.hex); x.chain.mempool.clear();
  const y = await no({ cadeia: x.chain, importar: false }); await y.w.importSigner([...CHAVES, ...FIXOS].reverse()); assert.equal(y.w.rootUsed.size, 4, 'seen in the branch that is gone'); await falha(y.w.createUnsigned({ outputs: [await comum(39, COIN)] }), /Insufficient/); const [r] = await y.w.recover(y.enviar); assert.deepEqual([r.kind, r.amount, r.error], ['unlock', 20 * COIN - 200_000, undefined]); await y.bloco(); assert.ok(y.chain.txLoc.has(r.txid)); assert.equal((await y.w.depositAddress('caio')).address, FIXOS[1].address, 'imported out of order: handed out in order, without the one that already received');
});

await t('a payment only the relays still have: its key is not used again; a false one is ignored', async () => {
  for (const falsa of [false, true]) {
    const x = await ativo(), m = await moeda(x, 1), m2 = await moeda(x, 2), a = await x.w.depositAddress('ana'), base = x.chain.tip; await depositar(x, m, [[a.address, 40 * COIN], [a.address, 10 * COIN]]); const s = await sacar(x, [await comum(38, 49 * COIN)]);
    const pb = await pagar([m2], [{ value: 20 * COIN, addr: alvo(a.address).addr, type: 3 }, { value: 30 * COIN, addr: (await chave(947)).addr }]); let pai = base; for (let i = 0; i < 18; i++) pai = ok(await minerar(x.chain, { pai, txs: i === 0 ? [pb.bytes] : [] })).entry;
    const y = await no({ cadeia: x.chain }), b = Uint8Array.from(s.bytes); if (falsa) b[300] ^= 1; let k = 0; y.w.findOrphans = async (p) => { k++; assert.equal(p[0].marcas[0], alvo(a.address).hex); assert.deepEqual(p[0].chaves, [0]); return { transacoes: [b, new Uint8Array(9)], desde: 0 }; };
    if (falsa) { assert.ok((await y.w.createUnsigned({ outputs: [await comum(39, COIN)] })).txid); assert.equal(k, 1); continue; }
    await falha(y.w.createUnsigned({ outputs: [await comum(39, COIN)] }), /already used|Insufficient/); assert.equal(k, 1); const [r] = await y.w.recover(y.enviar); assert.deepEqual([r.kind, r.error], ['unlock', undefined]); await y.bloco(); assert.ok(y.chain.txLoc.has(r.txid));
  }
});

await t('over RPC, real processes: import, two deposits, offline withdrawal, recovery call', async () => {
  const relay = await startRelay({ ratePerMinute: 100_000, raiz: ['blokun-regtest'] }), args = ['-regtestraiz=1,4,4', '-spendunverified=1', '-spendminconf=1', '-verifythreads=2'], cold = await startNode({ relays: [relay.url], args: [...args, '-watchonly'], name: 'cold' }), b = await startNode({ relays: [relay.url], args, name: 'b' }), x = { s: copia() };
  try {
    await b.rpc('blokun_generate', 25); await waitFor(async () => (await cold.rpc('getblockcount')) === 25, { what: 'sync' }); assert.equal((await cold.rpc('blokun_importsignerkeys', [...CHAVES, ...FIXOS])).imported, 43); const d = await cold.rpc('blokun_getdepositaddress', 'user-9'); assert.ok(d.fixed);
    for (const [v, id] of [['1.5', 'x1'], ['2.25', 'x2']]) await b.rpc('blokun_send', { [d.address]: v }, id); await waitFor(async () => (await cold.rpc('getrawmempool')).length === 2, { what: 'deposits' }); await b.rpc('blokun_generate', 13); await waitFor(async () => (await cold.rpc('getblockcount')) === 38, { what: 'blocks' });
    const i = await cold.rpc('getaddressinfo', d.address); assert.deepEqual([i.ismine, i.iswatchonly, i.solvable, i.blokun_fixed, i.blokun_deposits], [false, true, true, true, 2]); const linhas = (await cold.rpc('listsinceblock', '', 1, true, true)).transactions.filter((q) => q.category === 'receive'); assert.deepEqual(linhas.map((q) => q.label), ['user-9', 'user-9']);
    const pkg = await cold.rpc('blokun_createunsigned', { [await b.rpc('getnewaddress')]: '3.7' }, 'w1'); assert.equal((await cold.rpc('blokun_getunsigned', pkg.txid)).unsigned, pkg.unsigned); const r = assinar(x, pkg); assert.equal(r.status, 0, r.stderr); assert.equal((await cold.rpc('blokun_submitsigned', pkg.txid, r.out.hex)).state, 'mempool');
    await waitFor(async () => (await b.rpc('getrawmempool')).includes(pkg.txid), { what: 'withdrawal' }); await b.rpc('blokun_generate', 1); await waitFor(async () => (await cold.rpc('gettransaction', pkg.txid)).confirmations === 1, { what: 'confirmation' }); assert.deepEqual((await cold.rpc('blokun_recover')).recovered, []); void GENESIS;
  } finally { await cold.stop(); await b.stop(); await relay.close(); }
});

console.log(`\n${n} cold storage tests passed`);
process.exit(0);
