// Quem ficou muito tempo longe, em outro ramo, volta sozinho à cadeia com mais trabalho?
// Rode com: node --no-warnings tests/volta-a-rede.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { HEADER_BYTES, compactToTarget, encodeBlock, encodeHeader, hashMeetsTarget, merkleRoot } from '../src/core/block.js';
import { encodeTx, txidOf } from '../src/core/tx.js';
import { fromBase64, toBase64, toHex } from '../src/core/bytes.js';
import { makeEvent, NostrSync } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
console.warn = () => {};
const { WebSocketServer } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');
const T0 = Math.floor(Date.now() / 1000) - 5 * 86_400, NET = { ...NETWORKS.teste, id: 'blokun-volta', pow: { algo: 'sha256' }, powLimitBits: 6, genesisTime: T0, maxFutureSeconds: 1e9 };
const sha = (b) => new Uint8Array(createHash('sha256').update(b).digest()), dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const espera = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return Date.now() - t; await dorme(20); } return null; };

/** Relay de teste: guarda, filtra e entrega como o Nostr pede. Cada caso troca só a parte que mente. */
async function abrirRelay(porta, mente = {}) {
  const r = { eventos: [], pedidos: 0, entregues: 0, alturas: 0, ligados: new Set(), mente };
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
        if (r.mente.req?.(w, a, filtros)) return;
        for (const f of filtros) for (const e of r.eventos.filter((x) => serve(f, x)).slice(-(f.limit ?? 500))) { r.entregues++; w.send(JSON.stringify(['EVENT', a, e])); }
        w.send(JSON.stringify(['EOSE', a]));
      } else if (tipo === 'EVENT') { if (r.mente.event?.(w, a)) return; r.publicar(a); w.send(JSON.stringify(['OK', a.id, true, ''])); }
    });
  });
  r.fechar = () => { for (const w of r.ligados) w.terminate(); s.close(); };
  return r;
}
let serie = 0;
async function bloco(c, { pai = c.tip, saidas, passo = 600 } = {}) {
  const cb = { coinbase: { height: pai.height + 1, extra: new TextEncoder().encode('m' + serie++) }, inputs: [], outputs: saidas ?? [{ value: blockReward(pai.height + 1, NET), addr: sha('m') }] };
  const h = { prev: pai.hash, merkle: await merkleRoot([await txidOf(cb)]), time: pai.header.time + passo, bits: c.nextBits(pai), nonce: new Uint8Array(8) }, alvo = compactToTarget(h.bits);
  for (let n = 0; ; n++) { new DataView(h.nonce.buffer).setUint32(4, n); const x = sha(encodeHeader(h)); if (hashMeetsTarget(x, alvo)) return { bytes: encodeBlock(h, [encodeTx(cb)]), altura: pai.height + 1, hex: toHex(x) }; }
}
const SK = sha('honesto'), SKM = sha('outro');
const evento = (b, { sk = SK, hex = b.hex, altura = b.altura, bytes = b.bytes, quando } = {}) => makeEvent(sk, 4747, [['t', NET.id], ['x', hex], ['h', String(altura)]], toBase64(bytes), quando);
const novaCadeia = () => new Chain(memoryChainStore(), { net: NET }).init();
const mestre = await novaCadeia(), historia = [];
const crescer = async (n = 1, passo) => { const l = []; for (let i = 0; i < n; i++) { const b = await bloco(mestre, { passo }); assert.equal((await mestre.addBlock(b.bytes)).status, 'aceito'); const e = await evento(b); historia.push(e); l.push({ ...b, e }); } return l; };
await crescer(200);

let ok = 0, porta = 7880; const falhas = [];
async function t(nome, mente, fn, op = {}) {
  const H = await abrirRelay(++porta, {}), M = await abrirRelay(++porta, mente), c = await novaCadeia(), guarda = new Map([[`blokun.nostr.ok.${NET.id}`, JSON.stringify(mestre.best)]]);
  H.eventos.push(...historia.slice(0, op.inicio ?? 1e9)); if (!op.vazio) for (const e of historia.slice(0, op.inicio ?? 1e9)) await c.addBlock(fromBase64(e.content));
  const sync = new NostrSync(c, { relays: [`ws://localhost:${porta}`, `ws://localhost:${porta - 1}`], store: { get: (k) => guarda.get(k), set: (k, v) => guarda.set(k, v) }, gapMs: 5, repairMs: op.repairMs ?? 1000, okTimeoutMs: 800, retryMs: 100 });
  sync.start(); await espera(() => sync.connected === 2, 3000); if (!op.vazio) await dorme(400);
  try { const r = await fn({ H, M, c, sync, guarda }); ok++; console.log(`  ✓ ${nome}${r ? ` · ${r}` : ''}`); } catch (e) { falhas.push(nome); console.log(`  ✗ ${nome}\n      ${e.message.split('\n')[0]}`); }
  sync.destroy(); H.fechar(); M.fechar();
}


const ramo=async(base,n)=>{const c=await novaCadeia();for(let i=1;i<=base;i++)await c.addBlock(mestre.entryAt(i).bytes);const l=[];for(let i=0;i<n;i++){const b=await bloco(c);const r=await c.addBlock(b.bytes);if(r.status!=='aceito')throw Error(r.reason);l.push(await evento(b))}return{c,l}};
await crescer(800); await crescer(300, 40); // rede verdadeira: 1.300, com dificuldade maior no fim


/** Bloco com prova de trabalho e altura escolhida, mas sem pai em lugar nenhum. */
async function solto(altura, pai = sha('pai' + serie)) {
  const cb = { coinbase: { height: altura, extra: new TextEncoder().encode('s' + serie++) }, inputs: [], outputs: [{ value: 1, addr: sha('m') }] };
  const h = { prev: pai, merkle: await merkleRoot([await txidOf(cb)]), time: mestre.tip.header.time, bits: mestre.tip.header.bits, nonce: new Uint8Array(8) }, alvo = compactToTarget(h.bits);
  for (let n = 0; ; n++) { new DataView(h.nonce.buffer).setUint32(4, n); const x = sha(encodeHeader(h)); if (hashMeetsTarget(x, alvo)) return evento({ bytes: encodeBlock(h, [encodeTx(cb)]), altura, hex: toHex(x) }, { sk: SKM }); }
}
/** Deixa o aparelho só com o outro ramo e depois devolve a rede. */
async function separar({ H, M, c }, outro) {
  H.eventos.length = 0; H.recusa = true; for (const w of H.ligados) w.terminate();
  M.eventos.push(...outro.l); for (const e of outro.l) M.enviar(e);
  assert.notEqual(await espera(() => c.tipHex === outro.c.tipHex, 60_000), null, 'preparo: o outro ramo não chegou');
  H.eventos.push(...historia); H.recusa = false;
}
for (const [base, n] of [[1000, 290], [700, 620], [300, 900], [0, 1320]]) {
  const outro = await ramo(base, n); assert.ok(outro.c.tip.work < mestre.tip.work, 'preparo: a rede precisa ter mais trabalho');
  await t(`${n} blocos em outro ramo desde o ${base}: volta à rede (${mestre.height})`, {}, async (x) => {
    assert.equal(x.c.height, base); await separar(x, outro);
    const ms = await espera(() => x.c.tipHex === mestre.tipHex, 40_000); assert.notEqual(ms, null, `ficou no bloco ${x.c.height} do outro ramo`); return `${(ms / 1000).toFixed(1)} s`;
  }, { inicio: base, repairMs: 2000 });
}
{
  const outro = await ramo(300, 1015);
  await t('um relay não responde à procura: volta mesmo assim', { req: (w, a) => a.startsWith('separacao-') }, async (x) => {
    await separar(x, outro); const ms = await espera(() => x.c.tipHex === mestre.tipHex, 40_000); assert.notEqual(ms, null); return `${(ms / 1000).toFixed(1)} s`;
  }, { inicio: 300, repairMs: 2000 });
  await t('a conexão cai várias vezes durante a volta', {}, async (x) => {
    await separar(x, outro); for (let i = 0; i < 4; i++) { await dorme(1300); for (const w of x.H.ligados) w.terminate(); }
    assert.notEqual(await espera(() => x.c.tipHex === mestre.tipHex, 40_000), null);
  }, { inicio: 300, repairMs: 2000 });
}
for (const altura of [1300, 999_999_999]) await t(`bloco solto de altura ${altura}: não relê a cadeia, desiste, e o bloco novo entra`, {}, async ({ H, M, c, sync }) => {
  let lidos = 0; const conta = (w, a, f) => { if (!f[0].since) lidos += f[0]['#h'] ? H.eventos.filter((e) => f[0]['#h'].includes(e.tags.find((k) => k[0] === 'h')[1])).length : 0; return false; };
  H.mente.req = conta; M.publicar(await solto(altura));
  assert.notEqual(await espera(() => sync.outraCadeia, 3000), null, 'o bloco solto nem foi notado');
  assert.notEqual(await espera(() => !sync.outraCadeia, 12_000), null, 'não desiste'); assert.ok(lidos < 400, `releu ${lidos} blocos`);
  const [b] = await crescer(1); H.publicar(b.e); assert.notEqual(await espera(() => c.tipHex === b.hex, 5000), null); return `${lidos} blocos lidos`;
});
await t('pedaço solto de 2 blocos: lê, não liga, desiste, e o bloco novo entra', {}, async ({ H, M, c, sync }) => {
  const a = await solto(1290), b = await solto(1291, sha(fromBase64(a.content).subarray(0, HEADER_BYTES)));
  M.eventos.push(a); M.publicar(b);
  assert.notEqual(await espera(() => sync.outraCadeia?.desde > 0, 5000), null, 'nem procurou'); assert.notEqual(await espera(() => !sync.outraCadeia, 12_000), null, 'não desiste');
  const [n] = await crescer(1); H.publicar(n.e); assert.notEqual(await espera(() => c.tipHex === n.hex, 5000), null);
});
{
  let calado = true; const outro = await ramo(300, 1015), req = (w, a) => calado && a.startsWith('separacao-');
  await t('nenhum relay responde à primeira procura: tenta de novo sem depender de bloco novo', { req }, async (x) => {
    x.H.mente.req = req; await separar(x, outro);
    assert.notEqual(await espera(() => x.sync.sonda, 8000), null); await espera(() => !x.sync.sonda, 12_000); calado = false;
    assert.notEqual(await espera(() => x.c.tipHex === mestre.tipHex, 20_000), null, `ficou no bloco ${x.c.height}`);
  }, { inicio: 300, repairMs: 2000 });
  await t('nenhum relay responde nunca: desiste e segue recebendo blocos', { req: (w, a) => a.startsWith('separacao-') }, async ({ H, M, c, sync }) => {
    H.mente.req = (w, a) => a.startsWith('separacao-'); M.publicar(await solto(1295));
    assert.notEqual(await espera(() => sync.outraCadeia, 3000), null); assert.notEqual(await espera(() => !sync.outraCadeia, 70_000), null, 'não desiste');
    const [n] = await crescer(1); H.publicar(n.e); assert.notEqual(await espera(() => c.tipHex === n.hex, 5000), null);
  });
}
console.log(`\n${ok + falhas.length} casos · ${falhas.length} falhas`);
process.exit(falhas.length ? 1 : 0);
