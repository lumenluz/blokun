// Cria uma raiz de 65.536 de verdade nos workers de um navegador, fecha a página no meio, retoma, e confere no Node
// com o código de referência que a raiz abre e que as chaves sorteadas chegam ao endereço.
//   node --no-warnings sim/raiz-grande.mjs [motores=2]
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { chromium } from 'playwright';
import { abrirRaiz, raizDoCaminho } from '../src/core/raiz.js';
import { fromBase64, fromHex, toHex } from '../src/core/bytes.js';

const motores = Number(process.argv[2] ?? 2), semente = new Uint8Array(32).fill(21);
const server = http.createServer((q, r) => { if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html>'); } r.writeHead(200, { 'content-type': 'text/javascript' }); r.end(readFileSync(new URL('..' + q.url, import.meta.url))); }).listen(5397);
const browser = await chromium.launch();
const criar = async (prontos, parar) => { const p = await browser.newPage(); await p.goto('http://localhost:5397/'); const r = await p.evaluate(async ({ semente, motores, prontos, parar }) => {
  const { montarRaiz, motoresEmWorkers } = await import('/src/core/raiz-criar.js'), t0 = performance.now(); let guardado = [];
  try { const raiz = await montarRaiz({ semente: Uint8Array.from(semente), tipo: 5, conta: 0, prontos: prontos.map((x) => Uint8Array.from(x)), executores: motoresEmWorkers(motores), aoAvancar: (nos, f) => { if (f >= parar) { guardado = nos.map((x) => [...x]); throw new Error('página fechada'); } } }); return { raiz, ms: performance.now() - t0 }; }
  catch (e) { if (e.message !== 'página fechada') throw e; return { guardado, ms: performance.now() - t0 }; }
}, { semente: [...semente], motores, prontos, parar }); await p.close(); return r; };
const a = await criar([], 0.3), b = await criar(a.guardado, 2), min = (a.ms + b.ms) / 60_000;
console.log(`raiz de 65.536, cada galho em dobro, ${motores} workers, ${cpus()[0].model}: ${min.toFixed(1)} min`);
assert.equal(fromBase64(b.raiz.nos).length, 32_768);
const chaves = [0, 63, 64, 32_767, 32_768, 65_535, ...Array.from({ length: 6 }, () => Math.floor(Math.random() * 65_536))], raiz = await abrirRaiz(semente, b.raiz, chaves);
for (const c of chaves) assert.equal(toHex(await raizDoCaminho(raiz.niveis[0][c], c, raiz.caminho(c), 5)), toHex(fromHex(b.raiz.addr)));
console.log(`✓ ${chaves.length} chaves conferidas com o código de referência, depois de fechar a página em 30% e retomar`);
await browser.close(); server.close();
