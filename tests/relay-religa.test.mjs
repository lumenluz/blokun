// O programa volta a falar com um relay que caiu? No Node (minerador e blokund), uma tentativa que falha avisa só com
// "error", nunca com "close": quem esperava o "close" desistia daquele relay até ser reiniciado.
// Rode com: node --no-warnings tests/relay-religa.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { NostrSync } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
// Relay mínimo: responde a toda consulta. A biblioteca é a do próprio relay (npm ci --prefix relay).
const { WebSocketServer } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');
const relay = new WebSocketServer({ port: 7981 });
await new Promise((r) => relay.on('listening', r));
relay.on('connection', (ws) => ws.on('message', (m) => { const [tipo, id] = JSON.parse(m); if (tipo === 'REQ') ws.send(JSON.stringify(['EOSE', id])); else if (tipo === 'EVENT') ws.send(JSON.stringify(['OK', id.id, true, ''])); }));
// caminho até o relay: 'aberto', 'recusa' (derruba quem chega), 'mudo' (aceita e nunca responde; quem estava ligado também para de ouvir)
let modo = 'aberto', chegadas = 0; const vivos = new Set();
const s = net.createServer((a) => {
  chegadas++; a.on('error', () => {});
  if (modo === 'recusa') return a.destroy();
  if (modo === 'mudo') return vivos.add(a);
  const b = net.connect(7981, 'localhost'); vivos.add(a); b.on('error', () => {});
  a.on('data', (d) => modo !== 'mudo' && b.write(d)); b.on('data', (d) => modo !== 'mudo' && a.write(d));
  a.on('close', () => { b.destroy(); vivos.delete(a); }); b.on('close', () => a.destroy());
}).listen(7980, '127.0.0.1');
const derrubar = () => { for (const a of vivos) a.destroy(); vivos.clear(); };
const espera = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
const chain = await new Chain(memoryChainStore(), { net: NETWORKS.teste }).init();
const abrir = (op) => { const x = new NostrSync(chain, { relays: ['ws://127.0.0.1:7980'], ...op }); x.start(); return x; };
let ok = 0; const t = async (nome, fn) => { modo = 'aberto'; derrubar(); const t0 = Date.now(); await fn(); ok++; console.log(`  ✓ ${nome} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); };

await t('relay fora do ar durante a primeira tentativa de voltar: continua tentando e volta', async () => {
  const x = abrir({ retryMs: 200 }); assert.ok(await espera(() => x.connected === 1, 5000));
  modo = 'recusa'; derrubar(); chegadas = 0;
  assert.ok(await espera(() => chegadas >= 3, 12_000), `tentou só ${chegadas} vez(es) e desistiu`);
  modo = 'aberto'; assert.ok(await espera(() => x.connected === 1, 12_000), 'não voltou'); x.destroy();
});
await t('uma tentativa de cada vez: a espera cresce e não abre conexões em dobro', async () => {
  modo = 'recusa'; chegadas = 0; const x = abrir({ retryMs: 200 });
  await new Promise((r) => setTimeout(r, 3300)); // 0; 0,2; 0,6; 1,4; 3,0 s
  assert.ok(chegadas >= 4 && chegadas <= 5, `${chegadas} tentativas`); assert.equal(x.conns.size, 1); x.destroy();
});
await t('quem avisa a mesma queda duas vezes ("error" e "close"), como os navegadores, também conta uma só', async () => {
  let abertas = 0;
  class Falso { constructor() { abertas++; setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 5); } close() {} send() {} }
  const x = abrir({ retryMs: 200, WebSocketImpl: Falso }); await new Promise((r) => setTimeout(r, 1000)); // 0; 0,2; 0,6 s
  assert.equal(abertas, 3); x.destroy();
});
await t('relay que aceita a conexão e não responde: desiste dela e tenta outra', async () => {
  modo = 'mudo'; const x = abrir({ retryMs: 200, connectTimeoutMs: 500 });
  await new Promise((r) => setTimeout(r, 1200)); modo = 'aberto';
  assert.ok(await espera(() => x.connected === 1, 6000), 'ficou preso em "conectando"'); x.destroy();
});
await t('conexão aberta que morre em silêncio: percebe pela falta de resposta e religa', async () => {
  const x = abrir({ retryMs: 200, connectTimeoutMs: 500, repairMs: 300 }); assert.ok(await espera(() => x.connected === 1, 5000));
  modo = 'mudo'; await new Promise((r) => setTimeout(r, 1800)); modo = 'aberto'; const antes = chegadas;
  assert.ok(await espera(() => chegadas > antes && x.connected === 1, 6000), 'continuou achando que estava ligado'); x.destroy();
});
await t('conexão saudável e parada não é derrubada', async () => {
  chegadas = 0; const x = abrir({ repairMs: 300 }); await new Promise((r) => setTimeout(r, 3000));
  assert.equal(x.connected, 1); assert.equal(chegadas, 1); x.destroy();
});
await t('parar no meio de uma tentativa não deixa nada tentando', async () => {
  modo = 'recusa'; const x = abrir({ retryMs: 200 }); await new Promise((r) => setTimeout(r, 300)); x.stop(); chegadas = 0;
  await new Promise((r) => setTimeout(r, 1500)); assert.equal(chegadas, 0); x.destroy();
});
console.log(`\n${ok} testes · 0 falhas`); s.close(); relay.close(); process.exit(0);
