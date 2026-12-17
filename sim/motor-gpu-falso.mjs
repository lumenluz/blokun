// Motor de placa FALSO para testes: fala o mesmo protocolo do blokun-gpu, mas procura o nonce com o
// Argon2id oficial no processador. Com MODO=mentiroso, devolve resultados que não atingem o alvo.
import { createRequire } from 'node:module';
import readline from 'node:readline';
const require = createRequire(new URL('../miner/package.json', import.meta.url));
const argon2 = require('argon2');
const { POW_SALT, hashMeetsTarget } = await import('../src/core/block.js');
const { NET } = await import('../src/core/params.js');
if (process.argv.includes('--list')) { console.log('GPU 0 Placa Falsa (teste)'); process.exit(0); }
console.log('READY 0 Placa Falsa (teste) lanes=1');
const mentiroso = process.env.MODO === 'mentiroso';
let job = null, gen = 0, total = 0;
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const [c, id, h, t] = l.split(' ');
  if (c === 'QUIT') process.exit(0);
  if (c === 'IDLE') { job = null; gen++; return; }
  if (c === 'JOB') { job = { id, h: Buffer.from(h, 'hex'), t: BigInt('0x' + t) }; void procurar(++gen); }
});
async function procurar(g) {
  for (let n = 0n; job && g === gen; n++) {
    const hb = Buffer.from(job.h);
    hb.writeBigUInt64BE(BigInt(Math.floor(Math.random() * 2 ** 40)) * 1000n + n, 73);
    const hash = new Uint8Array(await argon2.hash(hb, { type: argon2.argon2id, memoryCost: NET.pow.memoryKiB, timeCost: NET.pow.time,
      parallelism: NET.pow.parallelism, hashLength: 32, salt: Buffer.from(POW_SALT), raw: true }));
    if (++total % 50 === 0) console.log('TOTAL ' + total);
    if (g !== gen) continue;
    const atinge = hashMeetsTarget(hash, job.t);
    if (!mentiroso && atinge) console.log('FOUND ' + job.id + ' ' + hb.toString('hex') + ' dev=0');
    if (mentiroso) {
      // Mentira 1: nonce que NÃO atinge o alvo. Mentira 2: nonce válido, mas com outro byte do cabeçalho trocado.
      if (atinge) hb[5] ^= 1;
      await new Promise((r) => setTimeout(r, 150));
      console.log('FOUND ' + job.id + ' ' + hb.toString('hex') + ' dev=0');
    }
  }
}
