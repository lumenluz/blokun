import { readFileSync } from 'node:fs';
const lib = readFileSync(new URL('../../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
if (process.argv[2] === 'noble') globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const { bench } = await import('./bench.js');
console.log(process.argv[2] === 'noble' ? 'node + SHA-256 síncrono (como o app no navegador):' : 'node + WebCrypto assíncrono:');
await bench();
