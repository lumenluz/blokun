// As 72 cartas do Bluncard saem de blocos reais: forma, metal, luz e força vêm do bloco, sem escolha de ninguém.
// A força é o grau de mineração: quantas vezes a prova venceu o alvo. É o mesmo número que dá o metal.
//   node scripts/bluncard-cartas.mjs   refaz src/bluncard/cartas.json a partir de src/monolito/blocos.bin
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { grau } from '../src/bluncard/regras.js';
const ler = (n) => readFileSync(new URL('../src/' + n, import.meta.url)), sha = (...p) => { const h = createHash('sha256'); for (const x of p) h.update(x); return h.digest(); };
const FORMAS = ['Núcleo', 'Monolito', 'Horizonte', 'Árvore', 'Supernova', 'Astrolábio', 'Fractal', 'Superfície Mínima', 'Flor', 'Nó', 'Cristal', 'Torre'];
export function cartas(alturas = readdirSync(new URL('../src/bluncard/holo/', import.meta.url)).map((f) => parseInt(f)).sort((a, b) => a - b)) {
  const Escultura = vm.runInNewContext(`${ler('monolito/semente.js')}\n${ler('monolito/motor.js')}\n;Escultura`, { document: {} }), bin = ler('monolito/blocos.bin'), quer = new Set(alturas), saida = []; let prev = bin.subarray(0, 32), h = 0;
  for (let i = 32; i < bin.length; i += 86) {
    prev = sha(Uint8Array.of(1), prev, bin.subarray(i, i + 48)); if (!quer.has(++h)) continue; const e = Escultura.ler(sha('blokun/monolito/v1', prev, Uint8Array.of(0, 0, 0, 1))), sorte = bin.readFloatBE(i + 48), k = Escultura.cunho(sorte);
    saida.push([h, FORMAS.indexOf(e.nome), k.i, grau(sorte), e.cor, [...k.metal], prev.toString('hex'), e.familia, e.nivel, e.chance]);
  }
  return saida;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const c = cartas(); writeFileSync(new URL('../src/bluncard/cartas.json', import.meta.url), '[' + c.map((x) => JSON.stringify(x)).join(',\n') + ']\n'); console.log(c.length, 'cartas'); }
