// LUMEN — Testes da Fase 3: Prova de Trabalho Argon2id (memory-hard, resistente a ASICs).
// Rode com: node tests/argon2.test.mjs
import assert from 'node:assert/strict';
import { argon2idCore, argon2idPow } from '../src/core/argon2id.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { NETWORKS } from '../src/core/params.js';
import { encodeBlock, headerPowHash, hashMeetsTarget, BLOCK_VERSION, BLOCK_VERSION_ARGON2 } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';

const ARGON2_NET = {
  ...NETWORKS.teste,
  id: 'teste-argon2',
  powAlgo: 'argon2id',
  powLimitBits: 4, // rápido para teste em CI
  argon2: { memoryKiB: 256, time: 1, parallelism: 1 },
};

let passed = 0;
async function test(name, fn) {
  const t0 = performance.now();
  await fn();
  passed++;
  console.log(`  ✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}

console.log('LUMEN — Fase 3 (Argon2id PoW)');

await test('Argon2id é determinístico, tem efeito avalanche e depende da memória', async () => {
  const headerA = new Uint8Array(81);
  headerA[0] = BLOCK_VERSION_ARGON2;
  const headerB = headerA.slice();
  headerB[80] = 1; // 1 bit de diferença no nonce

  const h1 = argon2idPow(headerA, { memoryKiB: 128, time: 1, parallelism: 1 });
  const h2 = argon2idPow(headerA, { memoryKiB: 128, time: 1, parallelism: 1 });
  const h3 = argon2idPow(headerB, { memoryKiB: 128, time: 1, parallelism: 1 });
  const h4 = argon2idPow(headerA, { memoryKiB: 256, time: 1, parallelism: 1 });

  assert.equal(h1.length, 32);
  assert.equal(toHex(h1), toHex(h2), 'mesma entrada deve gerar exatamente o mesmo hash');
  assert.notEqual(toHex(h1), toHex(h3), 'mudar 1 bit no nonce deve mudar o hash completamente');
  assert.notEqual(toHex(h1), toHex(h4), 'mudar memoryKiB deve alterar o hash (memory-hard)');
  assert.equal(argon2idCore(new Uint8Array([1, 2, 3]), new Uint8Array(16), 64, 1, 1, 32).length, 32);
});

await test('rede configurada com Argon2id minera e valida blocos v2 e recusa v1', async () => {
  let now = ARGON2_NET.genesisTime + 60;
  const chain = await new Chain(memoryChainStore(), { net: ARGON2_NET, clock: () => now }).init();
  const wallet = new KeyWallet(memoryKeyStore());
  await wallet.createNew();

  const tpl = await chain.template(await wallet.minerAddress(), 'LUMEN Argon2id');
  assert.equal(tpl.header.version, BLOCK_VERSION_ARGON2);

  // Minera 1 bloco v2 usando Argon2id
  const hb = tpl.headerBytes.slice();
  let minedBytes = null;
  for (let nonce = 0; nonce < 10000; nonce++) {
    hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255;
    hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
    const h = await headerPowHash(hb, ARGON2_NET);
    if (hashMeetsTarget(h, tpl.target)) {
      minedBytes = encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs);
      break;
    }
  }
  assert.ok(minedBytes, 'deveria encontrar um bloco Argon2id válido');

  const res = await chain.addBlock(minedBytes);
  assert.equal(res.status, 'aceito', `bloco Argon2id recusado: ${res.reason}`);
  assert.equal(chain.height, 1);

  // Bloco com versão v1 (SHA-256) deve ser rejeitado numa rede Argon2id
  const badV1 = encodeBlock({ ...tpl.header, version: BLOCK_VERSION, prev: chain.tip.hash }, tpl.txs);
  const badRes = await chain.addBlock(badV1);
  assert.equal(badRes.status, 'inválido');
  assert.match(badRes.reason, /versão/i);
});

console.log(`\n${passed} testes da Fase 3 passaram.`);
