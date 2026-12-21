// Testes da Cadeia de Luz — inclui o PORTÃO DA FASE 1:
// "3 aparelhos separados voltam a concordar na mesma cadeia".
// Rode com: node tests/chain.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { NETWORKS, COIN, blockReward } from '../src/core/params.js';
import { encodeBlock, encodeHeader, decodeBlock, hashMeetsTarget, merkleRoot } from '../src/core/block.js';
import { encodeTx, txidOf, sighash, decodeTx } from '../src/core/tx.js';
import { wotsAddressFromSig, wotsKeygen, wotsLookupAddress, wotsSign } from '../src/core/wots.js';
import { watchWalletBalance } from '../src/core/wallet-sync.js';
import { encodeLocator, encodeBlocks, encodeTxPacket, encodePayment, encodeReceiveCode, decodePacket } from '../src/core/packets.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { addressFromText } from '../src/core/address.js';
import { PROJECT_BATCH_SIZE, projectPaymentBatch, siteProjectBatch } from '../src/core/project-batches.js';
import { carregarListaTaxa } from '../src/pool/rede.js';

const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 }; // rápido para teste

let passed = 0;
async function test(name, fn) {
  const t0 = performance.now();
  await fn();
  passed++;
  console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}

/** Um "aparelho": cadeia + carteira + relógio próprio. */
async function device(name, offset = 0) {
  const dev = { name, now: NET.genesisTime + 60 + offset };
  dev.chain = await new Chain(memoryChainStore(), { net: NET, clock: () => dev.now }).init();
  dev.wallet = new KeyWallet(memoryKeyStore());
  await dev.wallet.createNew();
  return dev;
}

/** Minera n blocos no aparelho (CPU, sequencial). */
async function mine(dev, n = 1) {
  for (let k = 0; k < n; k++) {
    dev.now += 60;
    const tpl = await dev.chain.template(await dev.wallet.minerAddress(), `teste ${dev.name}`);
    const hb = tpl.headerBytes.slice();
    for (let nonce = 0; ; nonce++) {
      hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', hb));
      if (hashMeetsTarget(h, tpl.target)) {
        const r = await dev.chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs));
        assert.equal(r.status, 'aceito', `${dev.name}: bloco minerado recusado: ${r.reason}`);
        break;
      }
    }
  }
}

/** Sincronização como no app: B manda "meu ponto"; A responde com os blocos que faltam. */
async function sync(from, to) {
  const loc = decodePacket(encodeLocator(to.chain.locator()));
  let rounds = 0;
  for (;;) {
    const { blocks, complete } = from.chain.blocksAfterLocator(loc.hashes, 30_000);
    const pkt = decodePacket(encodeBlocks(blocks));
    await to.chain.importBlocks(pkt.blocks);
    for (const m of from.chain.mempool.values()) await to.chain.addTx(m.bytes);
    if (complete || ++rounds > 50) break;
    loc.hashes = to.chain.locator();
  }
}

const utxoFingerprint = (c) => [...c.utxo.keys()].sort().join('|');

console.log('Blokun — testes da cadeia');

await test('SHA-256 do navegador recupera os mesmos endereços W-OTS+ da Web Crypto', async () => {
  const source = await readFile(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
  const bundled = new Function(`${source}; return nobleSchnorr;`)();
  const master = new Uint8Array(32).fill(7);
  const digest = Uint8Array.from({ length: 32 }, (_, i) => 7 * i);
  const { address } = await wotsKeygen(master, 4);
  assert.deepEqual(await wotsLookupAddress(master, 4), address);
  const signature = await wotsSign(master, 4, digest);
  const changed = signature.slice();
  changed[changed.length - 1] ^= 1;
  const expected = await Promise.all([wotsAddressFromSig(signature, digest), wotsAddressFromSig(changed, digest)]);
  assert.deepEqual(expected[0], address);
  assert.notDeepEqual(expected[1], address);
  globalThis.nobleSchnorr = bundled;
  try {
    assert.deepEqual(await wotsAddressFromSig(signature, digest), expected[0]);
    assert.deepEqual(await wotsAddressFromSig(changed, digest), expected[1]);
  } finally { delete globalThis.nobleSchnorr; }
});

await test('carteira restaurada sem blocos acompanha saldo, troco e histórico automaticamente', async () => {
  const original = await device('original');
  const restored = await device('restaurada');
  const recipient = await device('destinatária');
  await restored.wallet.restore(original.wallet.phrase, restored.chain);
  await restored.wallet.setPin('750413');
  const syncStates = [];
  const balanceSync = watchWalletBalance(restored.wallet, restored.chain, {
    isActive: () => true, isCaughtUp: () => true, delay: 0,
    onChange: () => syncStates.push(balanceSync.updating),
  });
  const untilUpdated = async (predicate, limit = 20_000) => {
    const deadline = Date.now() + limit;
    while (Date.now() < deadline) {
      if (!balanceSync.updating && predicate(restored.wallet.balance(restored.chain))) return;
      await wait(20);
    }
    assert.fail('O saldo sincronizado não chegou ao valor esperado.');
  };
  try {
    balanceSync.resume();
    assert.equal(restored.wallet.balance(restored.chain).spendable, 0);
    await mine(original, 12);
    await sync(original, restored);
    // o saldo aparece com a busca comum; a busca funda da recuperação (3.000 chaves) termina depois
    const shown = Date.now() + 20_000;
    while (restored.wallet.balance(restored.chain).spendable !== 500 * COIN && Date.now() < shown) await wait(20);
    assert.equal(restored.wallet.balance(restored.chain).spendable, 500 * COIN);
    await untilUpdated(balance => balance.spendable === 500 * COIN, 180_000);
    assert.equal(restored.wallet.state.needsRescan, false);
    assert.equal(restored.wallet.history(restored.chain).length, 12);

    const payment = await original.wallet.pay(original.chain, await recipient.wallet.newAddress(), 40 * COIN, 0, { channel: 'internet' });
    assert.equal((await original.chain.addTx(payment.bytes)).status, 'aceita');
    assert.equal((await restored.chain.addTx(payment.bytes)).status, 'aceita');
    await untilUpdated(balance => balance.spendable === 450 * COIN && balance.incoming === 10 * COIN);
    assert.ok(restored.wallet.history(restored.chain).some(row => row.txid === payment.txidHex && row.kind === 'enviado'));
    await mine(original);
    await sync(original, restored);
    await untilUpdated(balance => balance.spendable === 510 * COIN && balance.incoming === 0);

    restored.wallet.closeSession();
    const nextAddress = await original.wallet.newAddress();
    const incoming = await recipient.wallet.pay(original.chain, nextAddress, 2 * COIN, 0, { channel: 'internet' });
    assert.equal((await original.chain.addTx(incoming.bytes)).status, 'aceita');
    assert.equal((await restored.chain.addTx(incoming.bytes)).status, 'aceita');
    assert.equal(restored.wallet.isMine(toHex(nextAddress)), false);
    await restored.wallet.unlock('750413');
    balanceSync.resume();
    await untilUpdated(balance => balance.incoming === 2 * COIN);
    assert.ok(restored.wallet.history(restored.chain).some(row => row.txid === incoming.txidHex && row.kind === 'recebido'));
    assert.ok(syncStates.includes(true) && syncStates.includes(false));
  } finally { balanceSync.stop(); }
});

await test('carteiras atualizadas e restauradas recuperam a taxa e as doações dos lotes', async () => {
  const original = await device('projeto');
  const donor = await device('doador');
  const restored = await device('projeto restaurado');
  const legacy = await original.wallet.newAddress();
  const legacyHex = toHex(legacy);
  const ordinaryIndex = original.wallet.state.nextKey;
  await assert.rejects(donor.wallet.exportProjectAddresses('pool-fee', legacyHex, donor.chain), /Abra a carteira/);

  const stopped = new AbortController();
  await assert.rejects(original.wallet.exportProjectAddresses('pool-fee', legacyHex, original.chain, {
    signal: stopped.signal, onProgress: () => stopped.abort(),
  }), { name: 'AbortError' });
  assert.equal(Object.keys(original.wallet.state.keys).length, 1);

  const fee = await original.wallet.exportProjectAddresses('pool-fee', legacyHex, original.chain);
  const donation = await original.wallet.exportProjectAddresses('donations', legacyHex, original.chain);
  const { lista: feeList } = await carregarListaTaxa(fee, null);
  const { lista: donationList } = await carregarListaTaxa(donation, null);
  assert.equal(feeList.length, PROJECT_BATCH_SIZE);
  assert.equal(donationList.length, PROJECT_BATCH_SIZE);
  assert.equal(new Set([...feeList, ...donationList].map(row => toHex(row.addr))).size, 2 * PROJECT_BATCH_SIZE);
  assert.equal(original.wallet.state.nextKey, ordinaryIndex);
  const ordinary = await original.wallet.newAddress();
  assert.equal(original.wallet.state.keys[toHex(ordinary)].index, ordinaryIndex);

  const [header, ...lines] = donation.trim().split('\n');
  assert.match(header, /blokun-project-addresses-v1 .* donations carteira-doacao-001/);
  const last = await addressFromText(lines.at(-1));
  const first = await addressFromText(lines[0]);
  const lastFee = feeList.at(-1).addr;
  const [poolFeeLines, donationLines] = [fee, donation].map(text => text.trim().split('\n').slice(1).join('\n'));
  const batches = [
    projectPaymentBatch(original.chain.net.id, 'pool-fee', poolFeeLines),
    projectPaymentBatch(original.chain.net.id, 'donations', donationLines),
  ];
  const projectIndex = siteProjectBatch(original.chain.net.id, 'donations').to - 1;
  assert.equal(original.wallet.state.keys[toHex(last)].index, projectIndex);
  await mine(donor, 6);
  for (const [address, amount] of [[legacy, 3], [last, 7], [lastFee, 2]]) {
    const sent = await donor.wallet.pay(donor.chain, address, amount * COIN, 0, { channel: 'internet' });
    assert.equal((await donor.chain.addTx(sent.bytes)).status, 'aceita');
    await mine(donor);
    if (address === legacy) await sync(donor, restored);
  }
  const saved = memoryKeyStore();
  const existing = new KeyWallet(saved);
  await existing.restore(original.wallet.phrase, restored.chain);
  await existing.setPin('750413');
  assert.equal(existing.balance(restored.chain).spendable, 3 * COIN);
  const updated = new KeyWallet(saved, { projectBatches: batches });
  await updated.unlock('750413');
  await sync(donor, restored);
  await updated.rescan(restored.chain);
  assert.equal(updated.balance(restored.chain).spendable, 12 * COIN);
  assert.equal(updated.history(restored.chain).length, 3);

  restored.wallet = new KeyWallet(memoryKeyStore(), { projectBatches: batches });
  await restored.wallet.restore(original.wallet.phrase);
  const password = '750413';
  await restored.wallet.setPin(password);
  let scans = 0;
  const rescan = restored.wallet.rescan.bind(restored.wallet);
  restored.wallet.rescan = (...args) => {
    if (++scans === 1) throw Error('interrupção temporária da busca');
    return rescan(...args);
  };
  const balanceSync = watchWalletBalance(restored.wallet, restored.chain, {
    isActive: () => true, isCaughtUp: () => true, delay: 0, onChange: () => {},
  });
  const until = async (predicate) => {
    const deadline = Date.now() + 180_000; // inclui a busca funda da recuperação
    while (Date.now() < deadline) {
      if (!balanceSync.updating && predicate(restored.wallet.balance(restored.chain))) return;
      await wait(20);
    }
    assert.fail('A sincronização automática dos lotes não encontrou o saldo esperado.');
  };
  try {
    balanceSync.resume();
    await until(balance => balance.spendable === 12 * COIN);
    assert.equal(scans, 3, 'retoma a busca (comum e funda) sem exigir alterações na cadeia ou ação no aparelho');
    assert.equal(restored.wallet.state.nextKey, ordinaryIndex);
    assert.equal(restored.wallet.state.keys[toHex(last)].index, projectIndex);
    assert.equal(restored.wallet.history(restored.chain).filter(row => row.kind === 'recebido').length, 3);

    await donor.wallet.rescan(donor.chain, 20, 5, { projectBatches: batches });
    assert.equal(donor.wallet.isMine(toHex(last)), false);
    assert.equal(donor.wallet.isMine(toHex(lastFee)), false);

    const pending = await donor.wallet.pay(donor.chain, first, COIN, 0, { channel: 'internet' });
    assert.equal((await restored.chain.addTx(pending.bytes)).status, 'aceita');
    await until(balance => balance.incoming === COIN);
    const spent = await restored.wallet.pay(restored.chain, await donor.wallet.newAddress(), 6 * COIN, 0, { channel: 'internet' });
    assert.equal((await restored.chain.addTx(spent.bytes)).status, 'aceita');
    assert.ok(restored.wallet.state.keys[toHex(last)].used, 'o gasto confere a assinatura do índice alto');
  } finally { balanceSync.stop(); }
});

await test('reabrir antes do envio recupera os mesmos bytes do pagamento já salvo', async () => {
  const sender = await device('remetente');
  const receiver = await device('destinatário');
  await mine(sender, 4);
  await sync(sender, receiver);
  await sender.wallet.setPin('750413');
  const address = await receiver.wallet.newAddress();
  const signed = await sender.wallet.pay(sender.chain, address, 5 * COIN, 0, { channel: 'internet' });
  assert.equal(receiver.chain.mempool.has(signed.txidHex), false);
  sender.wallet.closeSession();

  const reopened = new KeyWallet(sender.wallet.store);
  await reopened.unlock('750413');
  const recovered = reopened.sentTx(signed.txidHex);
  assert.deepEqual(recovered, signed.bytes);
  const result = await receiver.chain.addTx(recovered);
  assert.equal(result.status, 'aceita');
  assert.equal(result.txidHex, signed.txidHex);
  assert.equal(receiver.wallet.balance(receiver.chain).incoming, 5 * COIN);
});

await test('recompensa e halving: 50 → 25 BLUN a cada 210.000 blocos', async () => {
  assert.equal(blockReward(1), 50 * COIN);
  assert.equal(blockReward(210_000), 50 * COIN);
  assert.equal(blockReward(210_001), 25 * COIN);
  let total = 0;
  for (let era = 0; era < 64; era++) total += blockReward(1 + era * 210_000) * 210_000;
  assert.ok(total <= 21_000_000 * COIN, 'oferta máxima respeitada');
  console.log(`      oferta total final: ${(total / COIN).toLocaleString('pt-BR')} BLUN`);
});

await test('emissão do Scan acompanha a moeda criada, o halving e a reorganização', async () => {
  const net = { ...NET, powLimitBits: 4, halvingInterval: 1 };
  const options = { net, clock: () => net.genesisTime + 600 };
  const store = memoryChainStore();
  const chain = await new Chain(store, options).init();
  const fork = await new Chain(memoryChainStore(), options).init();
  const initial = chain.issuance();
  assert.equal(initial.mined, 0);
  assert.equal(initial.remaining, initial.cap);
  async function blockWithReward(branch, value, tag) {
    const address = new Uint8Array(32);
    address[0] = tag;
    const template = await branch.template(address, 'scan');
    const tx = decodeTx(template.txs[0]).tx;
    tx.outputs[0].value = value;
    const header = { ...template.header, merkle: await merkleRoot([await txidOf(tx)]) };
    header.time = net.genesisTime + 60 * template.height;
    for (let nonce = 0; ; nonce++) {
      new DataView(header.nonce.buffer).setUint32(0, nonce);
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encodeHeader(header)));
      if (hashMeetsTarget(hash, template.target)) break;
    }
    const result = await branch.addBlock(encodeBlock(header, [encodeTx(tx)]));
    assert.equal(result.status, 'aceito', result.reason);
  }
  await blockWithReward(chain, 17 * COIN, 1);
  assert.deepEqual(chain.issuance(), { mined: 17 * COIN, remaining: initial.cap - 50 * COIN, unclaimed: 33 * COIN, cap: initial.cap });
  await blockWithReward(fork, 50 * COIN, 2);
  await blockWithReward(fork, 25 * COIN, 2);
  await chain.importBlocks(fork.allBlocks());
  assert.equal(chain.tipHex, fork.tipHex);
  assert.deepEqual(chain.issuance(), { mined: 75 * COIN, remaining: initial.cap - 75 * COIN, unclaimed: 0, cap: initial.cap });
  assert.deepEqual((await new Chain(store, options).init()).issuance(), chain.issuance());
});

const A = await device('A'), B = await device('B', 7), C = await device('C', 13);

await test('mineração: blocos aceitos, recompensa amadurece', async () => {
  await mine(A, 6);
  assert.equal(A.chain.height, 6);
  const bal = A.wallet.balance(A.chain);
  assert.equal(bal.spendable + bal.immature, 6 * 50 * COIN);
  assert.ok(bal.spendable > 0 && bal.immature > 0);
});

await test('sincronização por "meu ponto" + pacote de blocos', async () => {
  await sync(A, B); await sync(A, C);
  assert.equal(B.chain.tipHex, A.chain.tipHex);
  assert.equal(C.chain.tipHex, A.chain.tipHex);
});

let payTx;
await test('pagamento com troco por pacote de som: A → B 7,5 BLUN', async () => {
  const [addrB] = await B.wallet.receiveAddresses(B.chain, 1);
  const { bytes } = await A.wallet.pay(A.chain, addrB, 7.5 * COIN, 1000);
  payTx = bytes;
  const pkt = decodePacket(encodeTxPacket(bytes));
  const r = await B.chain.addTx(pkt.tx);
  assert.equal(r.status, 'aceita');
  assert.equal(B.wallet.balance(B.chain).incoming, 7.5 * COIN);
  const ra = await A.chain.addTx(bytes);
  assert.equal(ra.status, 'aceita');
  const { tx } = decodeTx(bytes);
  assert.equal(tx.outputs.length, 2, 'tem troco');
  await mine(B, 1);
  assert.equal(B.chain.issuance().mined, B.chain.height * 50 * COIN, 'taxas reaproveitadas pela coinbase não emitem moedas');
  assert.equal(B.wallet.balance(B.chain).spendable >= 7.5 * COIN, true);
});

await test('PORTÃO DA FASE 1: 3 aparelhos separados voltam a concordar', async () => {
  await sync(B, A); await sync(B, C);
  // partição: cada um minera sozinho, com relógios diferentes
  await mine(A, 3); await mine(B, 5); await mine(C, 2);
  assert.notEqual(A.chain.tipHex, B.chain.tipHex);
  assert.notEqual(B.chain.tipHex, C.chain.tipHex);
  // reencontro em ordem qualquer (como pen drive passando de mão em mão)
  await sync(C, A); await sync(A, C); await sync(B, C); await sync(C, A); await sync(A, B);
  assert.equal(A.chain.tipHex, B.chain.tipHex);
  assert.equal(B.chain.tipHex, C.chain.tipHex);
  assert.equal(utxoFingerprint(A.chain), utxoFingerprint(B.chain));
  assert.equal(utxoFingerprint(B.chain), utxoFingerprint(C.chain));
  console.log(`      todos na altura ${A.chain.height}, ponta ${A.chain.tipHex.slice(0, 16)}…`);
  // o pagamento A→B continua valendo na cadeia vencedora
  const txid = toHex(await txidOf(decodeTx(payTx).tx));
  assert.ok(A.chain.txLoc.has(txid), 'pagamento confirmado na cadeia final');
});

await test('gasto duplo: duas versões em galhos diferentes — só uma sobrevive', async () => {
  const P = await device('P', 3), Q = await device('Q', 5);
  await sync(A, P); await sync(A, Q);
  // A trapaceia: assina à mão duas transações diferentes gastando a MESMA moeda (reuso de chave)
  const coin = A.wallet.coins(A.chain).spendable[0];
  const key = A.wallet.state.keys[coin.addrHex];
  const [h, i] = coin.key.split(':');
  const make = async (dest) => {
    const tx = { coinbase: null, inputs: [{ prevTxid: fromHex(h), prevIndex: +i, sig: new Uint8Array(1120) }], outputs: [{ value: coin.value - 1000, addr: dest }] };
    const id = await txidOf(tx);
    tx.inputs[0].sig = await wotsSign(A.wallet.master, key.index, await sighash(id, 0));
    return encodeTx(tx);
  };
  const tx1 = await make(await P.wallet.newAddress()), tx2 = await make(await Q.wallet.newAddress());
  assert.equal((await P.chain.addTx(tx1)).status, 'aceita');
  assert.equal((await Q.chain.addTx(tx2)).status, 'aceita');
  assert.equal((await P.chain.addTx(tx2)).status, 'conflito', 'mesmo aparelho recusa a segunda versão');
  await mine(P, 1); await mine(Q, 2);
  await sync(Q, P); await sync(P, Q);
  assert.equal(P.chain.tipHex, Q.chain.tipHex);
  const id1 = toHex(await txidOf(decodeTx(tx1).tx)), id2 = toHex(await txidOf(decodeTx(tx2).tx));
  assert.ok(P.chain.txLoc.has(id2) && !P.chain.txLoc.has(id1), 'vale a versão da cadeia mais pesada');
  assert.ok(!P.chain.mempool.has(id1), 'a versão perdedora não volta para a mempool');
  assert.equal(P.wallet.balance(P.chain).spendable + P.wallet.balance(P.chain).incoming, 0, 'quem aceitou a versão perdedora fica sem — por isso se espera confirmações');
});

await test('blocos inválidos são recusados (recompensa inflada, PoW falsa, horário velho)', async () => {
  const D = await device('D');
  await sync(A, D);
  D.now += 60;
  const tpl = await D.chain.template(await D.wallet.minerAddress());
  // recompensa inflada
  const cb = decodeTx(tpl.txs[0]).tx;
  cb.outputs[0].value += 1;
  const cbBytes = encodeTx(cb);
  const header = { ...tpl.header, merkle: await merkleRoot([await txidOf(cb), ...tpl.txs.slice(1).map((b) => null)].filter(Boolean)) };
  const solve = async (hdr) => {
    const hb = encodeHeader(hdr);
    for (let n = 0; ; n++) {
      hb[80] = n & 255; hb[79] = (n >>> 8) & 255;
      if (hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), tpl.target)) return { ...hdr, nonce: hb.slice(73, 81) };
    }
  };
  const r1 = await D.chain.addBlock(encodeBlock(await solve(header), [cbBytes]));
  assert.equal(r1.status, 'inválido'); assert.match(r1.reason, /recompensa/);
  // PoW falsa: nonce que não satisfaz o alvo
  let bad;
  for (let n = 0; ; n++) {
    const hb = tpl.headerBytes.slice(); hb[80] = n;
    if (!hashMeetsTarget(new Uint8Array(await crypto.subtle.digest('SHA-256', hb)), tpl.target)) { bad = hb; break; }
  }
  const r2 = await D.chain.addBlock(encodeBlock({ ...tpl.header, nonce: bad.slice(73, 81) }, tpl.txs));
  assert.equal(r2.status, 'inválido'); assert.match(r2.reason, /trabalho/);
  // horário anterior à mediana
  const old = await solve({ ...tpl.header, time: NET.genesisTime });
  const r3 = await D.chain.addBlock(encodeBlock(old, tpl.txs));
  assert.equal(r3.status, 'inválido'); assert.match(r3.reason, /mediana/);
});

await test('restaurar pela frase reencontra as moedas', async () => {
  const phrase = B.wallet.state.phrase;
  const before = B.wallet.balance(B.chain).spendable + B.wallet.balance(B.chain).immature;
  const R = new KeyWallet(memoryKeyStore());
  await R.restore(phrase, B.chain);
  const after = R.balance(B.chain).spendable + R.balance(B.chain).immature;
  assert.equal(after, before);
});

await test('carga da cadeia salva (reabrir o app)', async () => {
  const store = memoryChainStore();
  const E = { now: A.now };
  const c1 = await new Chain(store, { net: NET, clock: () => E.now }).init();
  await c1.importBlocks(A.chain.allBlocks());
  const c2 = await new Chain(store, { net: NET, clock: () => E.now }).init();
  assert.equal(c2.tipHex, A.chain.tipHex);
  assert.equal(utxoFingerprint(c2), utxoFingerprint(A.chain));
});

await test('pagamento por luz leva junto o troco ainda não confirmado (bug "não chegou")', async () => {
  // A paga B duas vezes seguidas sem minerar: o 2º pagamento gasta o troco do 1º.
  // B só capta o 2º (o 1º nunca chegou a ele). Antes: "pendente" para sempre. Agora: aceito.
  const P = await device('P', 0);
  const Q = await device('Q', 0);
  await mine(P, NET.coinbaseMaturity + 2);
  await sync(P, Q);
  for (const m of [...Q.chain.mempool.keys()]) Q.chain.mempool.delete(m);
  const [qAddr, qAddr2] = await Q.wallet.receiveAddresses(Q.chain, 2);
  const all = P.wallet.balance(P.chain).spendable;
  const first = await P.wallet.pay(P.chain, qAddr, all - COIN - 10_000, 10_000); // sobra 1 BLUN de troco, não confirmado
  assert.equal((await P.chain.addTx(first.bytes)).status, 'aceita');
  const before = P.wallet.balance(P.chain).spendable;
  // endereço já usado: a carteira recusa (cada endereço vale para um recebimento só)
  await assert.rejects(P.wallet.pay(P.chain, qAddr, COIN / 2, 10_000), /já recebeu um pagamento/);
  const second = await P.wallet.pay(P.chain, qAddr2, COIN / 2, 10_000);
  assert.equal((await P.chain.addTx(second.bytes)).status, 'aceita');
  // sem o pacote: o 2º sozinho fica pendente no recebedor
  const lone = Q.chain;
  const old = decodePacket(encodeTxPacket(second.bytes));
  const rOld = await lone.addTx(old.tx);
  assert.equal(rOld.status, 'pendente', 'sem dependências deveria ficar pendente');
  lone.pendingTx.clear();
  // com o pacote: dependência + pagamento, nessa ordem
  const pkg = P.chain.packageFor(second.txidHex);
  assert.ok(pkg.length >= 2, `pacote deveria trazer o troco anterior (veio ${pkg.length})`);
  const p = decodePacket(encodePayment(pkg));
  for (const dep of p.txs.slice(0, -1)) await Q.chain.addTx(dep);
  const r = await Q.chain.addTx(p.tx);
  assert.equal(r.status, 'aceita', r.reason);
  assert.equal(r.txidHex, second.txidHex);
  void before;
});

await test('MODO AVIÃO: moedas mineradas offline — o pagamento leva a prova e confirma', async () => {
  // P minera sozinho, sem nunca ter falado com Q. Q mostra o código (com o ponto da cadeia dele),
  // P paga levando os blocos que faltam a Q, Q confere, minera e confirma; P sincroniza e vê.
  const P = await device('P2', 0);
  const Q = await device('Q2', 0);
  await mine(P, NET.coinbaseMaturity + 3);
  const code = decodePacket(encodeReceiveCode((await Q.wallet.receiveAddresses(Q.chain, 1)), Q.chain.locator(4)));
  assert.ok(code.locator.length >= 1, 'código leva o ponto da cadeia');
  const { bytes, txidHex } = await P.wallet.pay(P.chain, code.addrs[0], 5 * COIN, 10_000);
  await P.chain.addTx(bytes);
  // sem a prova: pendente (o bug relatado)
  const sem = decodePacket(encodePayment(P.chain.packageFor(txidHex)));
  assert.equal((await Q.chain.addTx(sem.tx)).status, 'pendente');
  Q.chain.pendingTx.clear();
  // com a prova
  const proof = P.chain.blocksAfterLocator(code.locator, 24_000);
  assert.ok(proof.complete && proof.blocks.length === P.chain.height, `prova completa (${proof.blocks.length} blocos)`);
  const pkt = decodePacket(encodePayment(P.chain.packageFor(txidHex), proof.blocks));
  await Q.chain.importBlocks(pkt.blocks);
  for (const dep of pkt.txs.slice(0, -1)) await Q.chain.addTx(dep);
  const r = await Q.chain.addTx(pkt.tx);
  assert.equal(r.status, 'aceita', r.reason);
  assert.equal(Q.wallet.balance(Q.chain).incoming, 5 * COIN);
  Q.now = P.now;
  await mine(Q, 1);
  assert.equal(Q.chain.txLoc.has(txidHex), true, 'confirmado na cadeia de quem recebeu');
  assert.equal(Q.wallet.balance(Q.chain).spendable, 5 * COIN);
  await sync(Q, P);
  assert.equal(P.chain.tipHex, Q.chain.tipHex, 'quem pagou recebe o bloco ao sincronizar');
  assert.equal(P.chain.txLoc.has(txidHex), true, 'quem pagou vê confirmado');
});


await test('núcleo: recusa entradas repetidas, bytes excedentes e conflito com saída já gasta', async () => {
  const P=await device('duplicate-input'),Q=await device('duplicate-input-peer');
  await mine(P,5);await sync(P,Q);
  const coin=P.wallet.coins(P.chain).spendable[0];
  const [h,i]=coin.key.split(':');const addr=await Q.wallet.newAddress();
  const input={prevTxid:fromHex(h),prevIndex:+i,sig:new Uint8Array(1120)};
  const bad=encodeTx({coinbase:null,inputs:[input,input],outputs:[{value:coin.value*2,addr}]});
  const rejected=await Q.chain.addTx(bad);assert.equal(rejected.status,'inválida');assert.match(rejected.reason,/entrada repetida/);
  const good=await P.wallet.pay(P.chain,addr,COIN,1000);
  const trailing=new Uint8Array(good.bytes.length+1);trailing.set(good.bytes);
  assert.equal((await Q.chain.addTx(trailing)).status,'inválida');
  assert.equal((await P.chain.addTx(good.bytes)).status,'aceita');
  const other={coinbase:null,inputs:[input],outputs:[{value:coin.value-1,addr}]};
  await mine(P,1);await sync(P,Q);
  const conflict=await Q.chain.addTx(encodeTx(other));assert.equal(conflict.status,'conflito');
  assert.ok(!Q.chain.pendingTx.has(conflict.txidHex));
});

await test('saldo pendente: o troco que já foi gasto não reaparece no total',async()=>{
  const P=await device('pending-balance'),Q=await device('pending-balance-peer');await mine(P,5);
  const addr=await Q.wallet.newAddress(),coin=P.wallet.coins(P.chain).spendable[0];
  const totalBefore=P.wallet.balance(P.chain).spendable;
  const a=await P.wallet.pay(P.chain,addr,totalBefore-2*COIN-1000,1000);assert.equal((await P.chain.addTx(a.bytes)).status,'aceita');
  const b=await P.wallet.pay(P.chain,await Q.wallet.newAddress(),COIN,1000);assert.equal((await P.chain.addTx(b.bytes)).status,'aceita');
  const after=P.wallet.balance(P.chain);
  assert.equal(after.spendable+after.incoming,COIN-1000);
  const spent=P.chain._mempoolSpent();
  assert.ok([...spent.keys()].some(k=>k.startsWith(a.txidHex+':')),'second payment really spends prior pending change');
  assert.ok(after.coins.incoming.every(u=>!spent.has(u.key)));
});

await test('recuperação de armazenamento: assinatura alterada não vira bloco confiável após reiniciar',async()=>{
  const P=await device('disk-corruption'),Q=await device('disk-peer');await mine(P,5);
  const tx=await P.wallet.pay(P.chain,await Q.wallet.newAddress(),COIN,1000);assert.equal((await P.chain.addTx(tx.bytes)).status,'aceita');await mine(P,1);
  const all=P.chain.allBlocks(),last=decodeBlock(all.at(-1));
  assert.ok(last.txs.length>1);
  last.txs[1].tx.inputs[0].sig[40]^=1;
  const corrupt=encodeBlock(last.header,last.txs.map(t=>encodeTx(t.tx)));
  const recovered=await new Chain({loadBlocks:async()=>[...all.slice(0,-1),corrupt],saveBlock:async()=>{}},{net:NET,clock:()=>P.now}).init();
  assert.equal(recovered.height,P.chain.height-1);assert.ok(!recovered.txLoc.has(tx.txidHex));
});

await test('a fila confere novamente a assinatura se os bytes do pagamento mudarem', async () => {
  const sender = await device('mempool-validation'), recipient = await device('mempool-recipient');
  await mine(sender, 5);
  const { bytes, txidHex } = await sender.wallet.pay(sender.chain, await recipient.wallet.newAddress(), COIN);
  assert.equal((await sender.chain.addTx(bytes)).status, 'aceita');
  await sender.chain._revalidateMempool();
  assert.ok(sender.chain.mempool.has(txidHex));
  const { tx } = decodeTx(bytes);
  tx.inputs[0].sig[40] ^= 1;
  bytes.set(encodeTx(tx));
  await sender.chain._revalidateMempool();
  assert.equal(sender.chain.mempool.has(txidHex), false);
});

await test('isolamento prolongado: três ilhas com blocos concorrentes reconciliam todo o UTXO',async()=>{
  const P=await device('island-1'),Q=await device('island-2',7),R=await device('island-3',13);
  await mine(P,5);await sync(P,Q);await sync(P,R);
  // Accelerated test-network time: several independent branches before reconnecting.
  for(const [d,count] of [[P,3],[Q,5],[R,4]]){d.now+=3600;await mine(d,count);}
  assert.equal(new Set([P.chain.tipHex,Q.chain.tipHex,R.chain.tipHex]).size,3);
  const archive=[...P.chain.allBlocks(),...Q.chain.allBlocks(),...R.chain.allBlocks()];
  for(const d of [R,P,Q]){d.now+=3600;await d.chain.importBlocks([...archive].reverse());await d.chain.importBlocks(archive);}
  assert.equal(P.chain.tipHex,Q.chain.tipHex);assert.equal(Q.chain.tipHex,R.chain.tipHex);
  const fingerprint=c=>JSON.stringify([...c.utxo].sort(([a],[b])=>a.localeCompare(b)).map(([k,u])=>[k,u.value,u.addrHex,u.height,u.coinbase]));
  assert.equal(fingerprint(P.chain),fingerprint(Q.chain));assert.equal(fingerprint(Q.chain),fingerprint(R.chain));
  for(const d of [P,Q,R])assert.ok([...d.chain.utxo.values()].reduce((sum,u)=>sum+u.value,0)<=d.chain.supplyAt(d.chain.height));
});
await test('falha de gravação não gera recibo pendente; mesmo pacote pode ser recuperado', async () => {
  const payer = await device('storage-sender'), receiver = await device('storage-receiver');
  await mine(payer, 4);
  const tx = await payer.wallet.pay(payer.chain, await receiver.wallet.newAddress(), COIN);
  const options = { remember: true };
  const save = receiver.chain.store.savePayment;
  receiver.chain.store.savePayment = async () => { throw Error('armazenamento indisponível'); };
  await assert.rejects(receiver.chain.addTx(tx.bytes, options), /armazenamento indisponível/);
  assert.ok(!receiver.chain.pendingTx.has(tx.txidHex));
  receiver.chain.store.savePayment = save;
  assert.equal((await receiver.chain.addTx(tx.bytes, options)).status, 'pendente');
});

await test('a carteira reabre mesmo quando a limpeza de um pagamento já confirmado fica bloqueada', async () => {
  const payer = await device('startup-prune'), receiver = await device('startup-receiver');
  await mine(payer, 4);
  const transfer = await payer.wallet.pay(payer.chain, await receiver.wallet.newAddress(), COIN);
  const store = payer.chain.store;
  assert.equal((await payer.chain.addTx(transfer.bytes)).status, 'aceita');
  await mine(payer);
  await store.savePayment({ hex: transfer.txidHex, bytes: transfer.bytes, time: 0 });
  const dispose = store.deletePayments;
  let requested, release, timer;
  const held = new Promise(resolve => { release = resolve; });
  store.deletePayments = async ids => { requested = ids; await held; await dispose(ids); };
  const expiration = new Promise((_, reject) => { timer = setTimeout(() => reject(Error('A abertura ficou esperando a limpeza')), 3000); });
  try {
    const reopened = await Promise.race([new Chain(store, { net: NET }).init(), expiration]);
    assert.deepEqual(requested, [transfer.txidHex]);
    assert.equal(reopened.tipHex, payer.chain.tipHex);
    assert.equal(reopened.txLoc.get(transfer.txidHex), payer.chain.height);
    assert.equal(reopened.savedPayments.has(transfer.txidHex), false);
    assert.equal(receiver.wallet.balance(reopened).spendable, COIN);
  } finally {
    clearTimeout(timer);
    release();
  }
});

await test('uma sessão assina só um pagamento por vez e preserva a marca após reexaminar a cadeia', async () => {
  const sender = await device('wallet-signing');
  const first = await device('first-recipient');
  const second = await device('second-recipient');
  await mine(sender, NET.coinbaseMaturity);
  const [left, right] = await Promise.all([first.wallet.newAddress(), second.wallet.newAddress()]);
  const [coin] = sender.wallet.coins(sender.chain).spendable;
  const results = await Promise.allSettled([
    sender.wallet.pay(sender.chain, left, 5 * COIN),
    sender.wallet.pay(sender.chain, right, 5 * COIN),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.match(results[1].reason.message, /assinando|assinado/);
  const { bytes, txidHex } = results[0].value;
  assert.deepEqual(sender.wallet.sentTx(txidHex), bytes);
  assert.equal(sender.wallet.state.sent.length, 1);
  await sender.wallet.rescan(sender.chain, NET.coinbaseMaturity);
  assert.equal(sender.wallet.state.keys[coin.addrHex].used, txidHex);
  assert.equal((await sender.chain.addTx(bytes)).status, 'aceita');
});

await test('se a reserva não for gravada, o pagamento pode ser repetido sem registro de assinatura', async () => {
  const sender = await device('wallet-write-failure');
  const receiver = await device('wallet-write-failure-recipient');
  const store = memoryKeyStore();
  let rejectSave = false;
  sender.wallet = new KeyWallet({ ...store, save(state) {
    if (rejectSave) throw new Error('Falha de gravação simulada');
    store.save(state);
  } });
  await sender.wallet.createNew();
  await mine(sender, NET.coinbaseMaturity);
  const [coin] = sender.wallet.coins(sender.chain).spendable;
  const address = await receiver.wallet.newAddress();
  rejectSave = true;
  await assert.rejects(sender.wallet.pay(sender.chain, address, coin.value), /Falha de gravação/);
  assert.equal(sender.wallet.state.keys[coin.addrHex].used, null);
  assert.equal(store.load().keys[coin.addrHex].used, null);
  assert.equal(sender.wallet.state.sent.length, 0);
  assert.deepEqual(sender.wallet.pendingPayments(null), []);
  rejectSave = false;
  const { bytes, txidHex } = await sender.wallet.pay(sender.chain, address, coin.value);
  assert.equal(store.load().keys[coin.addrHex].used, txidHex);
  assert.deepEqual(sender.wallet.sentTx(txidHex), bytes);
});

await test('encerrar a sessão durante um pagamento impede a assinatura e abre caminho para nova autorização', async () => {
  const sender = await device('wallet-session-ends');
  const receiver = await device('wallet-session-ends-recipient');
  await mine(sender, NET.coinbaseMaturity);
  await sender.wallet.setPin('596327');
  const address = await receiver.wallet.newAddress();
  const [coin] = sender.wallet.coins(sender.chain).spendable;
  const result = sender.wallet.pay(sender.chain, address, coin.value);
  sender.wallet.closeSession();
  await assert.rejects(result, /sessão da carteira/);
  assert.equal(sender.wallet.state.keys[coin.addrHex].used, null);
  assert.equal(sender.wallet.state.sent.length, 0);
  await sender.wallet.unlock('596327');
  const { bytes } = await sender.wallet.pay(sender.chain, address, coin.value);
  assert.equal((await sender.chain.addTx(bytes)).status, 'aceita');
});

await test('retoma o mesmo pagamento online após interromper a reserva ou a gravação da assinatura', async () => {
  const sender = await device('wallet-resume');
  const receiver = await device('wallet-resume-recipient');
  const store = memoryKeyStore();
  const pin = '596327';
  const channel = 'internet';
  const amount = 55 * COIN, fee = 1_000;
  sender.wallet = new KeyWallet(store);
  await sender.wallet.createNew();
  await mine(sender, NET.coinbaseMaturity + 1);
  await sender.wallet.setPin(pin);
  const address = await receiver.wallet.newAddress();
  const original = store.load(); // carteira v2 anterior à criação de registros pendentes
  const referenceStore = memoryKeyStore();
  referenceStore.save(original);
  const reference = new KeyWallet(referenceStore);
  await reference.unlock(pin);
  const expected = await reference.pay(sender.chain, address, amount, fee, { channel });
  for (const stage of ['reservation', 'signed']) {
    store.save(original);
    let interrupted = false;
    let wallet = new KeyWallet({ ...store, save(state) {
      if (stage === 'signed' && state.sent.length) throw new Error('Falha de gravação simulada');
      store.save(state);
      if (stage === 'reservation' && state.paymentIntents?.length && !interrupted) {
        interrupted = true;
        wallet.closeSession();
      }
    } });
    await wallet.unlock(pin);
    await assert.rejects(wallet.pay(sender.chain, address, amount, fee, { channel }), /sessão da carteira|Falha de gravação/);
    const saved = store.load();
    assert.equal(saved.sent.length, 0);
    assert.equal(saved.paymentIntents.length, 1);
    assert.equal(saved.paymentIntents[0].inputs.length, 2);
    for (const { addr } of saved.paymentIntents[0].inputs) assert.equal(saved.keys[addr].used, expected.txidHex);

    const changed = structuredClone(saved);
    changed.paymentIntents[0].amount++;
    store.save(changed);
    const mismatched = new KeyWallet(store);
    await mismatched.unlock(pin);
    await assert.rejects(mismatched.resumePayment(sender.chain, expected.txidHex, channel), /conferir/);
    assert.equal(store.load().sent.length, 0);
    store.save(saved);

    wallet = new KeyWallet(store);
    await assert.rejects(wallet.resumePayment(sender.chain, expected.txidHex, channel), /trancada/);
    await assert.rejects(wallet.unlock('596328'), /Senha errada/);
    await wallet.unlock(pin);
    assert.deepEqual(wallet.pendingPayments(channel), [{ txidHex: expected.txidHex, amount, to: toHex(address), fee }]);
    await assert.rejects(wallet.resumePayment(sender.chain, expected.txidHex), /conferir/);
    await assert.rejects(wallet.pay(sender.chain, address, amount - 1, fee, { channel }), /pagamento guardado/);
    await assert.rejects(wallet.resumePayment(receiver.chain, expected.txidHex, channel), /não estão disponíveis/);
    assert.equal(wallet.pendingPayments(channel).length, 1);

    const attempt = wallet.resumePayment(sender.chain, expected.txidHex, channel);
    await assert.rejects(wallet.resumePayment(sender.chain, expected.txidHex, channel), /sendo assinado/);
    assert.deepEqual(await attempt, expected);
    assert.equal(store.load().sent.length, 1);
    assert.equal(wallet.pendingPayments(channel).length, 0);
    assert.deepEqual(wallet.sentTx(expected.txidHex), expected.bytes);
    await assert.rejects(wallet.resumePayment(sender.chain, expected.txidHex, channel), /conferir/);
    await assert.rejects(wallet.pay(sender.chain, address, amount, fee, { channel }), /insuficiente/);

    // O próprio nó do destinatário valida a assinatura e recebe uma só transação.
    if (stage === 'signed') {
      await sync(sender, receiver);
      assert.equal((await receiver.chain.addTx(expected.bytes)).status, 'aceita');
      assert.equal(receiver.wallet.balance(receiver.chain).incoming, amount);
      assert.equal((await receiver.chain.addTx(expected.bytes)).status, 'duplicada');
      await mine(receiver);
      assert.equal((await receiver.chain.addTx(expected.bytes)).status, 'confirmada');
      // Se outro aparelho já transmitiu o mesmo envio, recupera os bytes já confirmados.
      store.save(saved);
      wallet = new KeyWallet(store);
      await wallet.unlock(pin);
      assert.deepEqual(await wallet.resumePayment(receiver.chain, expected.txidHex, channel), expected);
      assert.equal(store.load().sent.length, 1);
    }
  }

  // Uma reserva antiga sem registro original continua indisponível.
  const draft = referenceStore.load();
  draft.sent = [];
  delete draft.paymentIntents;
  store.save(draft);
  const legacy = new KeyWallet(store);
  await legacy.unlock(pin);
  assert.deepEqual(legacy.pendingPayments(channel), []);
  await assert.rejects(legacy.resumePayment(sender.chain, expected.txidHex, channel), /conferir/);
  assert.equal(legacy.balance(sender.chain).spendable, 0);
});

