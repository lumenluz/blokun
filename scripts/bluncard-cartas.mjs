// As 72 cartas do Bluncard saem de blocos reais: forma, metal, luz e força vêm do bloco, sem escolha de ninguém.
//   node scripts/bluncard-cartas.mjs   refaz src/bluncard/cartas.json a partir de src/monolito/blocos.bin
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
const ler = (n) => readFileSync(new URL('../src/' + n, import.meta.url)), sha = (...p) => { const h = createHash('sha256'); for (const x of p) h.update(x); return h.digest(); };
const FORMAS = ['Núcleo', 'Monolito', 'Horizonte', 'Árvore', 'Supernova', 'Astrolábio', 'Fractal', 'Superfície Mínima', 'Flor', 'Nó', 'Cristal', 'Torre'];
// Formas e metais mais raros tendem a ter números maiores.
const FORMA = [1.12, 1.06, 1.05, 1.05, .98, 1.06, 1.03, .98, 1, .95, 1.03, 1], METAL = [1, 1.03, 1.06, 1.1, 1.15, 1.2];
export function cartas(alturas = readdirSync(new URL('../src/bluncard/holo/', import.meta.url)).map((f) => parseInt(f)).sort((a, b) => a - b)) {
  const Escultura = vm.runInNewContext(`${ler('monolito/semente.js')}\n${ler('monolito/motor.js')}\n;Escultura`, { document: {} }), bin = ler('monolito/blocos.bin'), quer = new Set(alturas), saida = []; let prev = bin.subarray(0, 32), h = 0;
  for (let i = 32; i < bin.length; i += 86) {
    prev = sha(Uint8Array.of(1), prev, bin.subarray(i, i + 48)); if (!quer.has(++h)) continue; const e = Escultura.ler(sha('blokun/monolito/v1', prev, Uint8Array.of(0, 0, 0, 1))), k = Escultura.cunho(bin.readFloatBE(i + 48)), f = FORMAS.indexOf(e.nome), v = sha(prev), u = (n) => v.readUInt16BE(n * 2) / 65535;
    const total = (2700 + 500 * (u(0) + u(1)) / 2) * FORMA[f] * METAL[k.i], r = .5 + (u(2) + u(3) - 1) * .19, dez = (n) => Math.round(n / 10) * 10; saida.push([h, f, k.i, dez(total * r), dez(total * (1 - r)), e.cor, [...k.metal]]);
  }
  return saida;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const c = cartas(); writeFileSync(new URL('../src/bluncard/cartas.json', import.meta.url), '[' + c.map((x) => JSON.stringify(x)).join(',\n') + ']\n'); console.log(c.length, 'cartas'); }
