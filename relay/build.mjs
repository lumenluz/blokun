// Gera relay/dist/worker.js: biblioteca Schnorr vendorizada + relay.js (um arquivo só, para colar no painel da Cloudflare).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const lib = readFileSync(new URL('src/vendor/noble-schnorr.js', root), 'utf8');
const relay = readFileSync(new URL('relay/relay.js', root), 'utf8');
mkdirSync(new URL('relay/dist/', root), { recursive: true });
writeFileSync(new URL('relay/dist/worker.js', root), `${lib}\n\n${relay}`);
console.log('✓ relay/dist/worker.js');
