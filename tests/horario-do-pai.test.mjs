// Regra de horário: a partir de uma altura, o horário de um bloco nunca é menor que o do bloco anterior e fica no máximo `futuro`
// segundos à frente do relógio. É uma regra mais apertada que a de hoje: todo bloco novo vale também para quem não
// atualizou. Rode com: node tests/horario-do-pai.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { compactToTarget, encodeBlock, encodeHeader, hashMeetsTarget, merkleRoot, powHash } from '../src/core/block.js';
import { encodeTx, txidOf } from '../src/core/tx.js';
import { toBase64, toHex } from '../src/core/bytes.js';
import { criarContexto, montarCandidato } from '../src/pool/rede.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { encodeLista } from '../src/pool/parte.js';
import { networkParams } from '../node/lib/networks.mjs';
import { BlockIndex } from '../relay/block-index.js';

const T0 = 1_700_000_000, INICIO = 21;
const HOJE = { ...NETWORKS.principal, id: 'blokun-horario', pow: { algo: 'sha256' }, powLimitBits: 4, genesisTime: T0, horarioDoPai: null };
const NOVA = { ...HOJE, horarioDoPai: { inicio: INICIO, futuro: 1800 } };
let agora = T0 + 60, serie = 0, ok = 0;
const t = async (n, f) => { await f(); ok++; console.log(`  ✓ ${n}`); };
const nova = (net) => new Chain(memoryChainStore(), { net, clock: () => agora }).init();
async function bloco(c, time, { pai = c.tip } = {}) {
  const cb = { coinbase: { height: pai.height + 1, extra: new TextEncoder().encode('h' + serie++) }, inputs: [], outputs: [{ value: blockReward(pai.height + 1, c.net), addr: new Uint8Array(32).fill(1) }] };
  const h = { prev: pai.hash, merkle: await merkleRoot([await txidOf(cb)]), time, bits: c.nextBits(pai), nonce: new Uint8Array(8) }, alvo = compactToTarget(h.bits);
  for (let n = 0; ; n++) { new DataView(h.nonce.buffer).setUint32(4, n); if (hashMeetsTarget(new Uint8Array(createHash('sha256').update(encodeHeader(h)).digest()), alvo)) return encodeBlock(h, [encodeTx(cb)]); }
}
const por = async (c, time, op) => { const b = await bloco(c, time, op); return { ...(await c.addBlock(b)), bytes: b }; };
const crescer = async (cs, n) => { for (let i = 0; i < n; i++) { agora = Math.max(agora, cs[0].tip.header.time + 600); const b = await bloco(cs[0], agora); for (const c of cs) assert.equal((await c.addBlock(b)).status, 'aceito'); } };

await t('rede oficial: bloco 2.200 e 30 minutos; desligada na rede de testes e no regtest do nó', async () => {
  assert.deepEqual(NETWORKS.principal.horarioDoPai, { inicio: 2_200, futuro: 1_800 }); assert.equal(NETWORKS.teste.horarioDoPai, null);
  assert.deepEqual(networkParams('mainnet').horarioDoPai, { inicio: 2_200, futuro: 1_800 }); assert.equal(networkParams('regtest', { genesisTime: 1 }).horarioDoPai, null);
});

await t('antes da altura vale a regra de hoje; na altura exata o horário não volta, e igual ao do pai vale', async () => {
  const c = await nova(NOVA); await crescer([c], INICIO - 2); const pai = c.tip.header.time;
  assert.equal((await por(c, pai - 100)).status, 'aceito', 'bloco 20: regra antiga'); const p = c.tip.header.time; agora = p + 600;
  for (const x of [p - 1, p - 300]) { const r = await por(c, x); assert.equal(r.status, 'inválido'); assert.match(r.reason, /bloco anterior/); }
  assert.equal((await por(c, p)).status, 'aceito'); assert.equal(c.height, INICIO);
});

await t('limite do futuro: 30 minutos a partir da altura, 2 horas antes; o mesmo bloco entra quando a hora chega', async () => {
  const c = await nova(NOVA); await crescer([c], INICIO - 2); agora = c.tip.header.time + 600;
  assert.equal((await por(c, agora + 7200)).status, 'aceito', 'bloco 20'); agora += 7200;
  assert.equal((await por(c, agora + 1800)).status, 'aceito'); agora = c.tip.header.time;
  const r = await por(c, agora + 1801); assert.equal(r.status, 'inválido'); assert.match(r.reason, /futuro/);
  agora += 1; assert.equal((await c.addBlock(r.bytes)).status, 'aceito');
  // bloco já conferido e guardado neste aparelho: reabrir com o relógio atrasado não o recusa
  const d = await nova(NOVA); agora -= 7000; for (const h of c.best.slice(1)) assert.equal((await d.addBlock(c.entries.get(h).bytes, { trusted: true })).status, 'aceito'); agora += 7000;
});

await t('quem não atualizou aceita todos os blocos da regra nova e fica na mesma ponta', async () => {
  const c = await nova(NOVA), velho = await nova(HOJE); await crescer([c, velho], 80); assert.equal(c.tipHex, velho.tipHex);
  // um atacante mostra ao velho um bloco com horário que volta: só o velho aceita, e volta para a rede no bloco seguinte
  const r = await por(velho, velho.tip.header.time - 60); assert.equal(r.status, 'aceito'); assert.equal((await c.addBlock(r.bytes)).status, 'inválido');
  await crescer([c, velho].slice(0, 1), 2); for (const h of c.best.slice(-2)) await velho.addBlock(c.entries.get(h).bytes); assert.equal(velho.tipHex, c.tipHex);
});

await t('quem minera depois de um bloco adiantado monta um horário que vale, com a regra ligada ou não', async () => {
  for (const net of [NOVA, HOJE]) {
    const c = await nova(net); await crescer([c], 30); agora = c.tip.header.time + 600; assert.equal((await por(c, agora + 1700)).status, 'aceito');
    const tpl = await c.template(new Uint8Array(32).fill(2)); assert.equal(tpl.header.time, c.tip.header.time); assert.equal((await por(c, tpl.header.time)).status, 'aceito');
  }
});

await t('pool: o candidato sai com horário que vale, e a parte de quem não atualizou continua contando (a pool não se divide)', async () => {
  const c = await nova(NOVA); await crescer([c], 30); agora = c.tip.header.time + 600; await por(c, agora + 1700); // bloco adiantado
  const fim = (n) => ({ tipo: 1, addr: new Uint8Array(createHash('sha256').update(n).digest()) }), ctx = criarContexto({ chain: c, listaTaxa: Array.from({ length: 9 }, (_, i) => fim('t' + i)), alturaRegra2: 0 });
  const cadeia = new CadeiaDePartes({ limite: (1n << 256n) - 1n, contexto: ctx }), raiz = new Uint8Array(Buffer.from((await cadeia.adicionarLista(encodeLista([fim('a'), fim('b')]))).raiz, 'hex'));
  const cand = await montarCandidato({ chain: c, cadeia, raiz }), time = new DataView(cand.cabecalho.buffer, cand.cabecalho.byteOffset).getUint32(65); assert.equal(time, c.tip.header.time);
  const h = { version: 1, prev: c.tip.hash, time, bits: c.nextBits(c.tip) }, tx = { coinbase: { height: c.height + 1 } };
  assert.equal(await ctx.redeConfere(h, tx), null); assert.equal(await ctx.redeConfere({ ...h, time: time - 15 }, tx), null);
});

await t('relay: recusa os mesmos blocos que a cadeia, dentro e fora da migração do arquivo', async () => {
  const db = new DatabaseSync(':memory:'), sql = { exec(q, ...p) { const s = db.prepare(q), r = /^\s*SELECT/i.test(q) ? s.all(...p) : (s.run(...p), []); return { toArray: () => r }; } };
  db.exec('CREATE TABLE events (id TEXT PRIMARY KEY, kind INTEGER, t TEXT, x TEXT, h INTEGER, json TEXT, created_at INTEGER)');
  const c = await nova(NOVA), idx = new BlockIndex(sql, powHash, { networks: [[NOVA.id, NOVA]], clock: () => agora }), conf = async (b, h) => idx.verify(NOVA.id, toHex(new Uint8Array(createHash('sha256').update(b.subarray(0, 81)).digest())), b, h);
  const guardar = async (b, h) => { const r = await conf(b, h); assert.ok(r.header, r.error); idx.record(r.header, 'e' + h); };
  for (let i = 0; i < 30; i++) { await crescer([c], 1); await guardar(c.tip.bytes, c.height); }
  const p = c.tip.header.time; agora = p + 600;
  for (const x of [p - 1, agora + 1801]) { const b = await bloco(c, x), r = await conf(b, c.height + 1); assert.match(r.error ?? '', /invalid/, `horário ${x - p}`); assert.equal((await c.addBlock(b)).status, 'inválido'); }
  const bom = await bloco(c, agora + 1800); assert.ok((await conf(bom, c.height + 1)).header);
  idx.migrating = () => true; const linha = (e) => sql.exec('INSERT INTO events (id, kind, t, x, h, json) VALUES (?, 4747, ?, ?, ?, ?)', 'm' + e.height, NOVA.id, e.hex, e.height, JSON.stringify({ content: toBase64(e.bytes) }));
  await crescer([c], 1); linha(c.tip); agora = c.tip.header.time + 600;
  assert.match((await conf(await bloco(c, c.tip.header.time - 1), c.height + 1)).error ?? '', /invalid/); assert.match((await conf(await bloco(c, agora + 1801), c.height + 1)).error ?? '', /invalid/); assert.equal((await conf(await bloco(c, agora), c.height + 1)).error, undefined);
});

console.log(`\n${ok} testes · 0 falhas`);
