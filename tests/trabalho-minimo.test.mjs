// Enquanto a cadeia do aparelho tem menos trabalho que o já conhecido da rede, nada aparece como confirmado e nada é pago.
// Rode com: BLOKUN_TEST_POW=sha256 node --no-warnings tests/trabalho-minimo.test.mjs
import assert from 'node:assert/strict';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { createHash } from 'node:crypto';
import { confirmacoes, describePaymentRecord } from '../src/ui/payment-record.js';

const base = { ...NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 6, coinbaseMaturity: 3, genesisTime: 1_796_860_800 };
let ok = 0; const t = async (n, f) => { await f(); ok++; console.log(`  ✓ ${n}`); };
async function aparelho(trabalhoMinimo) {
  const d = { agora: base.genesisTime + 60 };
  d.chain = await new Chain(memoryChainStore(), { net: { ...base, trabalhoMinimo }, clock: () => d.agora }).init();
  d.wallet = new KeyWallet(memoryKeyStore()); await d.wallet.createNew(); return d;
}
async function minerar(d, n) {
  for (let k = 0; k < n; k++) {
    d.agora += 60; const tpl = await d.chain.template(await d.wallet.minerAddress(), 't'), hb = tpl.headerBytes.slice(), v = new DataView(hb.buffer);
    for (let x = 0; ; x++) { v.setUint32(77, x); if (hashMeetsTarget(new Uint8Array(createHash('sha256').update(hb).digest()), tpl.target)) break; }
    assert.equal((await d.chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs))).status, 'aceito');
  }
}
const outro = await aparelho(null), destino = await outro.wallet.newAddress();
const d = await aparelho(null); await minerar(d, 6);
const metade = d.chain.tip.work, livre = d.wallet.balance(d.chain); await minerar(d, 6); const cheio = d.chain.tip.work, dono = d.wallet.balance(d.chain);

await t('sem mínimo definido, tudo como hoje', async () => { assert.equal(d.chain.trabalhoSuficiente, true); assert.ok(dono.spendable > 0); assert.equal(dono.incoming, 0); });
await t('abaixo do mínimo: o dinheiro aparece inteiro como pendente, nada confirmado', async () => {
  d.chain.net.trabalhoMinimo = cheio + 1n; const b = d.wallet.balance(d.chain);
  assert.equal(d.chain.trabalhoSuficiente, false); assert.equal(b.spendable, 0); assert.equal(b.immature, 0);
  assert.equal(b.incoming, dono.spendable + dono.immature + dono.incoming, 'nenhum kostab some da tela');
  for (const h of d.wallet.history(d.chain)) assert.equal(h.confirmations, 0);
});
await t('abaixo do mínimo: não paga, e nenhuma chave é gasta', async () => {
  const usadas = () => Object.values(d.wallet.state.keys).filter((k) => k.used).length, antes = usadas();
  await assert.rejects(d.wallet.pay(d.chain, destino, 1e8), /baixando a cadeia/i); assert.equal(usadas(), antes); assert.equal(d.chain.mempool.size, 0);
});
await t('abaixo do mínimo: nem o recibo nem o explorador falam em recebido ou confirmado', async () => {
  const txid = d.chain.entryAt(2).txs[0].txidHex, r = () => describePaymentRecord({ txid, value: 5e9, kind: 'recebido', receipt: 'internet' }, d.chain);
  assert.equal(confirmacoes(d.chain, 2), 0); assert.equal(r().status, 'review');
  d.chain.net.trabalhoMinimo = cheio; assert.equal(confirmacoes(d.chain, 2), d.chain.height - 1); assert.equal(r().status, 'included');
});
await t('exatamente no mínimo: volta tudo sozinho, kostab por kostab, e paga', async () => {
  d.chain.net.trabalhoMinimo = cheio; const b = d.wallet.balance(d.chain);
  assert.deepEqual([b.spendable, b.immature, b.incoming], [dono.spendable, dono.immature, dono.incoming]);
  await d.wallet.pay(d.chain, destino, 1e8);
});
await t('os blocos valem igual com ou sem a trava (não é regra de consenso)', async () => {
  const a = await aparelho(1n << 200n); for (let i = 1; i <= d.chain.height; i++) { a.agora = d.agora; assert.equal((await a.chain.addBlock(d.chain.entryAt(i).bytes)).status, 'aceito'); }
  assert.equal(a.chain.tipHex, d.chain.tipHex);
});
await t('rede oficial: o mínimo é um número real, já alcançado, e as redes de teste ficam sem', async () => {
  if (process.env.BLOKUN_TEST_GENESIS) { assert.equal(NETWORKS.principal.trabalhoMinimo, null); return; }
  assert.equal(typeof NETWORKS.principal.trabalhoMinimo, 'bigint'); assert.ok(NETWORKS.principal.trabalhoMinimo > 10n ** 12n); assert.equal(NETWORKS.teste.trabalhoMinimo, null);
});
console.log(`\n${ok} casos · 0 falhas`); assert.ok(livre && metade);
