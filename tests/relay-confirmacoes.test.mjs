// Vários relays ao mesmo tempo, cada um respondendo de um jeito: ocupado, fora do ar, calado ou incompleto.
// Rode com: node --no-warnings tests/relay-confirmacoes.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { compactToTarget, encodeBlock, encodeHeader, hashMeetsTarget, merkleRoot } from '../src/core/block.js';
import { encodeTx, txidOf } from '../src/core/tx.js';
import { fromBase64, toBase64, toHex } from '../src/core/bytes.js';
import { makeEvent, NostrSync } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
console.warn = () => {};
const { WebSocketServer } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');
const T0 = Math.floor(Date.now() / 1000) - 5 * 86_400, NET = { ...NETWORKS.teste, id: 'blokun-relays', pow: { algo: 'sha256' }, powLimitBits: 6, genesisTime: T0, maxFutureSeconds: 1e9 };
const sha = (b) => new Uint8Array(createHash('sha256').update(b).digest()), dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const espera = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return Date.now() - t; await dorme(20); } return null; };

/** Relay de teste: guarda, filtra e entrega como o Nostr pede. Cada caso troca uma parte. */
async function abrirRelay(porta, troca = {}) {
  const r = { eventos: [], pedidos: 0, entregues: 0, alturas: 0, ligados: new Set(), troca };
  const s = new WebSocketServer({ port: porta }); await new Promise((ok) => s.on('listening', ok));
  const tag = (e, n) => e.tags.find((t) => t[0] === n)?.[1];
  const serve = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && ['t', 'x', 'h'].every((n) => !f['#' + n] || f['#' + n].includes(tag(e, n)));
  r.enviar = (ev) => { for (const w of r.ligados) w.send(JSON.stringify(['EVENT', 'blokun', ev])); };
  r.publicar = (ev) => { if (r.eventos.some((x) => x.id === ev.id)) return; r.eventos.push(ev); r.enviar(ev); };
  s.on('connection', (w) => {
    if (r.recusa) return w.terminate();
    r.ligados.add(w); w.on('close', () => r.ligados.delete(w)); w.on('error', () => {});
    w.on('message', (m) => {
      const [tipo, a, ...filtros] = JSON.parse(m);
      if (tipo === 'REQ') {
        r.pedidos++; if (filtros[0]['#h']) r.alturas++;
        if (r.troca.req?.(w, a, filtros)) return;
        for (const f of filtros) for (const e of r.eventos.filter((x) => serve(f, x)).slice(-(f.limit ?? 500))) { r.entregues++; w.send(JSON.stringify(['EVENT', a, e])); }
        w.send(JSON.stringify(['EOSE', a]));
      } else if (tipo === 'EVENT') { if (r.troca.event?.(w, a)) return; r.publicar(a); w.send(JSON.stringify(['OK', a.id, true, ''])); }
    });
  });
  r.fechar = () => { for (const w of r.ligados) w.terminate(); s.close(); };
  return r;
}
let serie = 0;
async function bloco(c, { pai = c.tip, saidas } = {}) {
  const cb = { coinbase: { height: pai.height + 1, extra: new TextEncoder().encode('m' + serie++) }, inputs: [], outputs: saidas ?? [{ value: blockReward(pai.height + 1, NET), addr: sha('m') }] };
  const h = { prev: pai.hash, merkle: await merkleRoot([await txidOf(cb)]), time: pai.header.time + 600, bits: c.nextBits(pai), nonce: new Uint8Array(8) }, alvo = compactToTarget(h.bits);
  for (let n = 0; ; n++) { new DataView(h.nonce.buffer).setUint32(4, n); const x = sha(encodeHeader(h)); if (hashMeetsTarget(x, alvo)) return { bytes: encodeBlock(h, [encodeTx(cb)]), altura: pai.height + 1, hex: toHex(x) }; }
}
const SK = sha('primeiro');
const evento = (b, { sk = SK, hex = b.hex, altura = b.altura, bytes = b.bytes, quando } = {}) => makeEvent(sk, 4747, [['t', NET.id], ['x', hex], ['h', String(altura)]], toBase64(bytes), quando);
const novaCadeia = () => new Chain(memoryChainStore(), { net: NET }).init();
const mestre = await novaCadeia(), historia = [];
const crescer = async (n = 1) => { const l = []; for (let i = 0; i < n; i++) { const b = await bloco(mestre); assert.equal((await mestre.addBlock(b.bytes)).status, 'aceito'); const e = await evento(b); historia.push(e); l.push({ ...b, e }); } return l; };
await crescer(200);

let ok = 0, porta = 7820; const falhas = [];
async function t(nome, troca, fn, op = {}) {
  const H = await abrirRelay(++porta), M = await abrirRelay(++porta, troca), c = await novaCadeia(), guarda = new Map([[`blokun.nostr.ok.${NET.id}`, JSON.stringify(mestre.best)]]);
  H.eventos.push(...historia); if (!op.vazio) for (const e of historia) await c.addBlock(fromBase64(e.content));
  const sync = new NostrSync(c, { relays: [`ws://localhost:${porta}`, `ws://localhost:${porta - 1}`], store: { get: (k) => guarda.get(k), set: (k, v) => guarda.set(k, v) }, gapMs: 5, repairMs: op.repairMs ?? 1000, okTimeoutMs: 800, retryMs: 100 });
  sync.start(); await espera(() => sync.connected === 2, 3000); if (!op.vazio) await dorme(400);
  try { const r = await fn({ H, M, c, sync, guarda }); ok++; console.log(`  ✓ ${nome}${r ? ` · ${r}` : ''}`); } catch (e) { falhas.push(nome); console.log(`  ✗ ${nome}\n      ${e.message.split('\n')[0]}`); }
  sync.destroy(); H.fechar(); M.fechar();
}

await t('um relay sem os blocos: o outro basta', { req: (w, a) => { w.send(JSON.stringify(['EOSE', a])); return true; } }, async ({ c }) => {
  const ms = await espera(() => c.height === mestre.height, 15_000); assert.ok(ms !== null, `parou no bloco ${c.height}`); return `${ms} ms`;
}, { vazio: true });

await t('um relay confirma e o outro está ocupado: o bloco minerado aqui chega aos dois', { event: (w, e) => { w.send(JSON.stringify(['OK', e.id, true, ''])); return true; } }, async ({ H, c }) => {
  const b = await bloco(c); let recusas = 0; // só o bloco novo é recusado, e a recusa chega depois do "recebi" do outro
  H.troca = { event: (w, e) => { if (e.tags.some((x) => x[1] === b.hex) && recusas++ < 2) { setTimeout(() => w.send(JSON.stringify(['OK', e.id, false, 'rate-limited: tente de novo'])), 60); return true; } return false; } };
  await c.addBlock(b.bytes); const chegou = await espera(() => H.eventos.some((e) => e.tags.some((x) => x[1] === b.hex)), 25_000);
  assert.ok(recusas > 0, 'o teste não recusou nada'); assert.ok(chegou !== null, `o bloco nunca chegou, depois de ${recusas} tentativa(s): 50 BLUN perdidos`); return `${recusas} recusas, chegou em ${(chegou / 1000).toFixed(1)} s`;
});

await t('um relay confirma e o outro está fora do ar: o bloco é enviado quando ele volta', { event: (w, e) => { w.send(JSON.stringify(['OK', e.id, true, ''])); return true; } }, async ({ H, c, sync }) => {
  H.recusa = true; for (const w of H.ligados) w.terminate(); assert.ok(await espera(() => sync.connected === 1, 3000) !== null);
  const b = await bloco(c); await c.addBlock(b.bytes); await dorme(400); assert.ok(!H.eventos.some((e) => e.tags.some((x) => x[1] === b.hex))); H.recusa = false;
  await espera(() => sync.connected === 2, 5000);
  assert.ok(await espera(() => H.eventos.some((e) => e.tags.some((x) => x[1] === b.hex)), 15_000) !== null, 'o bloco nunca chegou');
});

await t('quem ficou 150 blocos para trás ainda alcança a rede, mesmo com a dificuldade bem menor', {}, async ({ H, M, c, sync }) => {
  sync.soComProva = true; sync.reportedHeight = c.height; for (const w of [...H.ligados, ...M.ligados]) w.terminate(); H.recusa = M.recusa = true;
  const novos = await crescer(150); for (const b of novos) H.eventos.push(b.e); H.recusa = M.recusa = false; // conexão volta com a rede bem à frente
  const ms = await espera(() => c.height === mestre.height, 40_000); assert.ok(ms !== null, `parou no ${c.height} de ${mestre.height}`); return `${(ms / 1000).toFixed(1)} s`;
}, { repairMs: 3000 });

await t('relay que recusa sempre: no máximo 8 envios do mesmo bloco, e quem confirmou não recebe de novo', {}, async ({ H, M, c }) => {
  const b = await bloco(c); let naH = 0, naM = 0; H.troca = { event: (w, e) => { if (e.tags.some((x) => x[1] === b.hex)) naH++; return false; } };
  M.troca = { event: (w, e) => { if (e.tags.some((x) => x[1] === b.hex)) naM++; return true; } }; // engole sem responder
  await c.addBlock(b.bytes); await dorme(14_000); assert.equal(naH, 1); assert.ok(naM >= 2 && naM <= 8, `${naM} envios`); return `${naM} envios ao que não responde`;
}, { repairMs: 1000 });

console.log(`\n${ok} casos · ${falhas.length} falhas`); process.exit(falhas.length ? 1 : 0);
