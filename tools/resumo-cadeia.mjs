// Refaz uma cópia da cadeia oficial com o código de uma pasta e imprime o resumo do estado: cada moeda, cada saldo,
// cada bloco. Serve para provar que duas versões do código chegam ao mesmo resultado.
//   node tools/resumo-cadeia.mjs [pasta do repositório] [arquivo da cadeia]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const aqui = resolve(new URL('..', import.meta.url).pathname);
const pasta = pathToFileURL(resolve(process.argv[2] ?? aqui) + '/').href;
const arquivo = process.argv[3] ?? resolve(aqui, 'miner/cadeia-inicial.bin');
const { Chain } = await import(new URL('src/core/chain.js', pasta));
const { verifyBootstrap } = await import(new URL('miner/chain-bootstrap.mjs', pasta));

const c = await new Chain().init();
const altura = await verifyBootstrap(c, readFileSync(arquivo));
const estado = () => {
  const h = createHash('sha256'), saldos = new Map();
  for (const [k, u] of [...c.utxo].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    h.update(`${k}|${u.value}|${u.addrHex}|${u.height}|${u.coinbase}|${Object.keys(u).sort()}\n`);
    saldos.set(u.addrHex, (saldos.get(u.addrHex) ?? 0) + u.value);
  }
  for (const [a, v] of [...saldos].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${a}=${v}\n`);
  h.update(`${c.mined}|${c.tipHex}|${c.best.join()}`);
  return { moedas: c.utxo.size, enderecos: saldos.size, kostab: [...saldos.values()].reduce((s, v) => s + v, 0), resumo: h.digest('hex') };
};
const direto = estado();
c._rebuildFull();
const refeito = estado();
if (direto.resumo !== refeito.resumo) throw new Error('a reconstrução completa deu outro resultado');
console.log(JSON.stringify({ rede: c.net.id, altura, ...direto }));
