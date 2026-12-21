// Ambiente de medição do arquivo de blocos (etapa 7 da auditoria): quanto o nó gasta de memória, quanto
// demora para reabrir (RTO) e quanto custa uma reorganização à medida que a cadeia cresce. Usa o mesmo
// núcleo do nó (src/core/chain.js + o arquivo em disco do blokund + verificação em threads), em regtest.
// Não muda nada: só mede.
//
//   node --expose-gc node/sim/longchain.mjs --blocks=20000            cadeia só com coinbases
//   node --expose-gc node/sim/longchain.mjs --blocks=120 --txs=150    blocos com pagamentos reais (1 entrada, 1 saída)
//
// Saída: JSON com as medições e a projeção linear para 1 ano de blocos cheios (52.560 blocos × 215 pagamentos).
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRuntime } from '../lib/runtime.mjs';
import { networkParams } from '../lib/networks.mjs';
import { BlockFile } from '../lib/storage.mjs';
import { Chain } from '../../src/core/chain.js';
import { encodeBlock, encodeHeader, hashMeetsTarget, compactToTarget } from '../../src/core/block.js';
import { encodeTx, txidOf, sighash } from '../../src/core/tx.js';
import { toHex, fromHex } from '../../src/core/bytes.js';
import { deriveAddress, sign } from '../lib/wots-native.mjs';
import { deriveMaster } from '../../src/core/seed.js';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split('=')[1]) : d; };
const BLOCKS = arg('blocks', 2000), TXS = arg('txs', 0), THREADS = arg('threads', 1);
installRuntime();
const { installVerifyPool } = await import('../lib/verify-pool.mjs');
const pool = installVerifyPool(THREADS);
const net = networkParams('regtest', { genesisTime: 1_700_000_000, maturity: 10 });
const dir = mkdtempSync(join(tmpdir(), 'longchain-'));
const file = join(dir, 'blocks.dat');
const gc = () => { globalThis.gc?.(); globalThis.gc?.(); };
const mem = () => { gc(); const m = process.memoryUsage(); return { rss_mb: +(m.rss / 2 ** 20).toFixed(1), heap_mb: +(m.heapUsed / 2 ** 20).toFixed(1), external_mb: +((m.external + m.arrayBuffers) / 2 ** 20).toFixed(1) }; };
const ms = (t0) => +(performance.now() - t0).toFixed(0);

const master = await deriveMaster(new Uint8Array(32).fill(7));
let keyIndex = 0;
const newKey = () => { const i = keyIndex++; return { i, addr: deriveAddress(master, i) }; };

const base = mem();
const blocks = new BlockFile(file, net.maxBlockBytes);
const chain = new Chain(blocks.chainStore(), { net, clock: () => 2_000_000_000 });
chain.incrementalReorg = true; // como no blokund
await chain.init();

async function mine(payTo) {
  const tpl = await chain.template(payTo, 'longchain');
  const tip = chain.tip;
  const header = { ...tpl.header, time: Math.max(tip.header.time + net.blockTime, chain.medianTimePast(tip) + 1) };
  const target = compactToTarget(header.bits);
  const hb = encodeHeader(header);
  for (let nonce = 0; ; nonce++) {
    hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
    if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), target)) break;
  }
  const r = await chain.addBlock(encodeBlock({ ...header, nonce: hb.slice(73, 81) }, tpl.txs));
  if (r.status !== 'aceito') throw new Error(`bloco recusado: ${r.reason}`);
  return r;
}
async function signedTx(inputs, outputs) {
  const tx = { coinbase: null, inputs: inputs.map((x) => ({ prevTxid: fromHex(x.txid), prevIndex: x.vout, sig: new Uint8Array(1120) })), outputs: outputs.map((o) => ({ value: o.value, type: 1, addr: o.addr })) };
  const id = await txidOf(tx);
  for (let k = 0; k < inputs.length; k++) tx.inputs[k].sig = sign(master, inputs[k].key.i, await sighash(id, k));
  return { bytes: encodeTx(tx), txid: toHex(id) };
}

// ---------------------------------------------------------------- construção
const t0 = performance.now();
let inputsTotal = 0;
if (!TXS) {
  const k = newKey();
  for (let b = 0; b < BLOCKS; b++) await mine(k.addr);
} else {
  // Coinbases para chaves conhecidas; depois cada bloco leva TXS pagamentos de 1 entrada e 1 saída
  // (o caso típico de 1.198 bytes), financiados por uma transação que espalha uma coinbase em TXS saídas.
  const coinbases = [];
  for (let b = 0; b < BLOCKS + net.coinbaseMaturity; b++) { const k = newKey(); const r = await mine(k.addr); coinbases.push({ k, hex: r.hex }); }
  for (let b = 0; b < BLOCKS; b++) {
    const cb = coinbases[b];
    const entry = chain.entries.get(cb.hex);
    const cbTx = entry.txs[0];
    const value = cbTx.tx.outputs[0].value;
    const outs = Array.from({ length: TXS }, () => ({ key: newKey(), value: Math.floor(value / TXS) - 1 }));
    const fan = await signedTx([{ txid: cbTx.txidHex, vout: 0, key: cb.k }], outs.map((o) => ({ value: o.value, addr: o.key.addr })));
    if ((await chain.addTx(fan.bytes)).status !== 'aceita') throw new Error('fan-out recusado');
    await mine(newKey().addr);
    for (let j = 0; j < TXS; j++) {
      const t = await signedTx([{ txid: fan.txid, vout: j, key: outs[j].key }], [{ value: outs[j].value, addr: newKey().addr }]);
      const r = await chain.addTx(t.bytes);
      if (r.status !== 'aceita') throw new Error(`pagamento recusado: ${r.reason ?? r.status}`);
    }
    await mine(newKey().addr);
    inputsTotal += 1 + TXS;
  }
}
const buildMs = ms(t0);
const height = chain.height;
const txCount = [...chain.best].reduce((n, hex) => n + (chain.entries.get(hex)?.txs.length ?? 0), 0);
const afterBuild = mem();

// ---------------------------------------------------------------- reorganização (recalcula o UTXO do zero)
const tr = performance.now();
chain._rebuildFull(); // reconstrução completa (o que o app faz em toda reorganização)
const rebuildMs = ms(tr);

// Reorganização incremental (blokund): desfaz os 3 blocos do topo (invalidando o 3º de cima para baixo) e mede.
const tipBeforeReorg = chain.height;
chain._invalidate(chain.entries.get(chain.best[tipBeforeReorg - 2]));
const ti = performance.now();
chain._rebuild();
const reorg3Ms = +(performance.now() - ti).toFixed(1);
if (chain.height !== tipBeforeReorg - 3) throw new Error('reorg incremental: altura inesperada');
for (const e of chain.entries.values()) if (e.status === 'invalid') e.status = 'valid';
chain._rebuildFull();
if (chain.height !== tipBeforeReorg) throw new Error('não voltou à ponta');

// ---------------------------------------------------------------- reabrir o nó a partir do disco (RTO)
const size = statSync(file).size;
const tl = performance.now();
let reopened = await new Chain(new BlockFile(file, net.maxBlockBytes).chainStore(), { net, clock: () => 2_000_000_000 }).init();
const reopenMs = ms(tl);
if (reopened.tipHex !== chain.tipHex) throw new Error('reaberto em outra ponta');
// Reabrir confiando no registro dos blocos que o próprio nó validou (verified.json): só as assinaturas são puladas.
const { VerifiedBlocks } = await import('../lib/verified.mjs');
const vfile = join(dir, 'verified.json');
new VerifiedBlocks(vfile, net.id).save(chain);
const tv = performance.now();
let fastChain = new Chain(new BlockFile(file, net.maxBlockBytes).chainStore(), { net, clock: () => 2_000_000_000 });
const rec = new VerifiedBlocks(vfile, net.id);
fastChain.assumeValid = (hex, bytes) => rec.check(hex, bytes);
await fastChain.init();
const reopenVerifiedMs = ms(tv);
if (fastChain.tipHex !== chain.tipHex) throw new Error('reaberto (registro) em outra ponta');
await pool?.close?.();

// Divisão da memória (etapa F3), no fim (larga de verdade, em camadas, sem restaurar):
const split = {};
if (process.argv.includes('--split')) {
  reopened = null; fastChain = null;
  const m = () => { const x = mem(); return x.heap_mb + x.external_mb; };
  const keep = (e) => e.height > chain.height - 100; // os 100 blocos do topo ficam
  const r = (x) => +x.toFixed(1);
  const m0 = m(); split.total_mb = r(m0);
  for (const e of chain.entries.values()) if (!keep(e)) { e.bytes = null; e.txs = null; }
  const m1 = m(); split.drop_buried_bytes_and_txs_mb = r(m0 - m1);
  for (const u of chain.utxo.values()) u.addr = u.addr.slice();
  for (const e of chain.entries.values()) if (!keep(e)) { e.header = { ...e.header, prev: e.header.prev.slice(), merkle: e.header.merkle.slice() }; e.hash = Uint8Array.from(e.hash); }
  for (const [k, outs] of chain.allOutputs) chain.allOutputs.set(k, outs.map((o) => ({ ...o, addr: o.addr.slice() })));
  const m2 = m(); split.then_unpin_from_block_buffers_mb = r(m1 - m2);
  chain.allOutputs = new Map();
  const m3 = m(); split.then_drop_all_outputs_mb = r(m2 - m3);
  chain.txLoc = new Map();
  const m4 = m(); split.then_drop_tx_index_mb = r(m3 - m4);
  split.remaining_mb = r(m4);
}

const perBlock = { mem_kb: +(((afterBuild.rss_mb - base.rss_mb) * 1024) / height).toFixed(1) };
const report = {
  scenario: TXS ? `${BLOCKS} blocos com ${TXS} pagamentos cada` : `${BLOCKS} blocos só com coinbase`,
  height, transactions: txCount, signatures_checked: inputsTotal, verify_threads: THREADS,
  archive_mb: +(size / 2 ** 20).toFixed(1),
  memory: { before: base, after_build: afterBuild },
  build_ms: buildMs, rebuild_ms: rebuildMs, reopen_ms: reopenMs, reopen_with_record_ms: reopenVerifiedMs, reorg_3_blocks_incremental_ms: reorg3Ms,
  per_block: perBlock,
  memory_split: split,
  per_tx: txCount > height ? { rebuild_us: +((rebuildMs * 1000) / txCount).toFixed(1), reopen_us: +((reopenMs * 1000) / txCount).toFixed(1), mem_bytes: Math.round(((afterBuild.rss_mb - base.rss_mb) * 2 ** 20) / txCount) } : null,
};
console.log(JSON.stringify(report, null, 2));
process.exit(0);
