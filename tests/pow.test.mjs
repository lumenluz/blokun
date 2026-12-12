// Prova de trabalho Argon2id: confere a biblioteca contra o padrão (RFC 9106) e minera blocos de verdade.
import { argon2id } from '../src/vendor/noble-argon2.js';
import { NET } from '../src/core/params.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet } from '../src/core/keys.js';
import { encodeBlock, powHash, hashMeetsTarget, HEADER_BYTES } from '../src/core/block.js';
import { createHash } from 'node:crypto';
const ok = (c, m) => { if (!c) { console.error('✗', m); process.exit(1); } };
const hex = (u) => Buffer.from(u).toString('hex');

// 1) vetor oficial da RFC 9106 (seção 5.3)
const v = argon2id(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), { t: 3, m: 32, p: 4, dkLen: 32, key: new Uint8Array(8).fill(3), personalization: new Uint8Array(12).fill(4) });
ok(hex(v) === '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659', 'Argon2id bate com a RFC 9106');
ok(NET.pow?.algo === 'argon2id' && NET.pow.memoryKiB === 4096, 'rede oficial usa Argon2id com 4 MiB');

// 2) minera 3 blocos reais com Argon2id e a cadeia aceita
const mem = () => { let d = null; return { load: () => d, save: (x) => { d = x; } }; };
const chain = await new Chain(memoryChainStore(), { clock: () => NET.genesisTime + 3600 }).init();
const wallet = new KeyWallet(mem()); await wallet.createNew();
let t0 = Date.now(), tries = 0, shaOnly = null;
for (let k = 0; k < 3; k++) {
  const tpl = await chain.template(await wallet.minerAddress());
  const hb = tpl.headerBytes.slice();
  for (let n = 0; ; n++) {
    hb[77] = n >>> 24; hb[78] = (n >>> 16) & 255; hb[79] = (n >>> 8) & 255; hb[80] = n & 255;
    // guarda um bloco que só passaria pelo SHA-256 (para provar que não vale mais)
    if (!shaOnly && hashMeetsTarget(createHash('sha256').update(hb).digest(), tpl.target) && !hashMeetsTarget(await powHash(hb, NET), tpl.target)) shaOnly = encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs);
    tries++;
    if (hashMeetsTarget(await powHash(hb, NET), tpl.target)) {
      const r = await chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs));
      ok(r.status === 'aceito', `bloco Argon2id ${k + 1} aceito (${r.reason || ''})`);
      break;
    }
  }
}
ok(chain.height === 3, 'altura 3');
if (shaOnly) { const r = await chain.addBlock(shaOnly); ok(r.status === 'inválido', 'bloco minerado só com SHA-256 é recusado'); }
// 3) nonce adulterado: recusado
const tpl = await chain.template(await wallet.minerAddress());
// nonce que comprovadamente NÃO atinge o alvo (um nonce fixo passava por sorte ~1 vez em mil: teste instável)
const nb = tpl.headerBytes.slice();
for (let n = 9; ; n++) { nb[80] = n & 255; nb[79] = (n >> 8) & 255; if (!hashMeetsTarget(await powHash(nb, NET), tpl.target)) break; }
const bad = await chain.addBlock(encodeBlock({ ...tpl.header, nonce: nb.slice(73, 81) }, tpl.txs));
ok(bad.status === 'inválido', 'bloco sem prova de trabalho recusado');
console.log(`✓ Argon2id: bate com a RFC 9106; 3 blocos minerados de verdade (${tries} tentativas, ${((Date.now() - t0) / 1000).toFixed(1)} s); bloco só-SHA e sem prova recusados`);
