// O relay mantém uma regra só na pool: com a MAIORIA na versão antiga, quem está na atual (e quem chega depois)
// fica sempre no mesmo grupo. Relay de verdade (relay/server.mjs) e aparelhos de verdade (PoolSessao).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { hashMeetsTarget, powHash } from '../src/core/block.js';
import { fromBase64, toHex } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';
import { decodeTx } from '../src/core/tx.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { impressaoLista } from '../src/pool/rede.js';
import { decodeParte } from '../src/pool/parte.js';
import { dividir } from '../src/pool/divisao.js';
import { coinbaseDaParte, parteDaRegraAntiga } from '../relay/pool-verify.js';
import { encodeTx } from '../src/core/tx.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest()), ZERO = (o) => o.addr.every((b) => b === 0);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, ms, texto) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) assert.fail(texto); await espera(40); } };

// 1. O detector contra a conta oficial da divisão, em sorteios
{
  let velhas = 0, novas = 0, limpas = 0; const total = 5_000_000_000n; let x = 7; const ac = (n) => (x = (x * 1103515245 + 12345) & 0x7fffffff) % n;
  const N = Number(process.env.SORTEIOS || 4000);
  for (let i = 0; i < N; i++) {
    const partes = Array.from({ length: 2 + ac(9) }, (_, k) => ({ tipo: 1, addr: h32('m' + k), peso: BigInt(k < 2 ? 5000 + ac(90000) : 1 + ac(ac(2) ? 60 : 9000)) }));
    for (const semDescarte of [false, true]) {
      const d = dividir({ total, partes, autor: partes[0], taxa: { tipo: 1, addr: h32('t') }, semente: h32(i), semDescarte });
      const cb = encodeTx({ coinbase: { height: 1750, extra: new Uint8Array(36) }, outputs: d.saidas }); const b = new Uint8Array(84 + cb.length); b[82] = cb.length >> 8; b[83] = cb.length & 255; b.set(cb, 84);
      assert.equal(coinbaseDaParte(b).saidas.length, d.saidas.length);
      const perdeu = d.saidas.some(ZERO); assert.equal(parteDaRegraAntiga(b, 1750), perdeu, 'detector'); assert.equal(parteDaRegraAntiga(b, 1751), false, 'antes da altura não vale');
      if (semDescarte) { assert.equal(perdeu, false); novas++; } else if (perdeu) velhas++; else limpas++;
    }
  }
  console.log(`✓ detector confere com a divisão oficial: ${velhas} da regra antiga apontadas, ${novas} da regra 2 e ${limpas} sem sobra liberadas`); assert.ok(velhas > N / 20);
}

const ALTURA = 6, PESO = 20_000n, NET = { ...NETWORKS.teste, powLimitBits: 7, coinbaseMaturity: 3 };
const PORT = 7600 + Math.floor(Math.random() * 90), dir = mkdtempSync(join(tmpdir(), 'pool-regra-')), DB = join(dir, 'r.db');
// todos os aparelhos saem do mesmo IP: o relógio do relay corre 100× para o limite de 40 partes por minuto não atrapalhar
const RAPIDO = 'data:text/javascript,' + encodeURIComponent('const d=Date.now,z=d();Date.now=()=>z+(d()-z)*100;');
let srv; const parados = [];
const ligar = async (regra) => { const env = { ...process.env, PORT: String(PORT), DB, UPSTREAM: '', NET_TAG: NET.id, POOL: '1', POW_VERIFY: '0' }; if (regra) env.ALTURA_REGRA_2 = String(ALTURA); srv = spawn(process.execPath, ['--no-warnings', '--import', RAPIDO, 'relay/server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((ok) => { srv.stdout.on('data', (d) => { const s = String(d); if (s.startsWith('pool:')) console.log('   relay ·', s.trim().split('\n')[0]); ok(); }); setTimeout(ok, 2500); }); };
const desligar = () => new Promise((ok) => { srv.once('exit', ok); srv.kill('SIGKILL'); });
try {
  await ligar(false); // o relay de hoje, sem a trava
  const now = { t: NET.genesisTime + 60 }, chain = await new Chain(memoryChainStore(), { net: NET, clock: () => now.t }).init();
  const taxaTexto = (await Promise.all(Array.from({ length: 200 }, (_, i) => addressToText(h32('taxa' + i))))).join('\n'), { impressao } = await impressaoLista(taxaTexto);
  let n = 0; const raizes = new Map();
  const pesar = (s) => { const j = s.cadeia.janelaPara.bind(s.cadeia); s.cadeia.janelaPara = (...a) => j(...a).map((p) => (p.peso === undefined || raizes.get(p.raiz)?.startsWith('cel') ? p : { ...p, peso: p.peso * PESO })); return s; };
  // versao: 'antiga' (não conhece a regra 2 nem manda o selo), 'selo' (site novo) ou 'sem-selo' (baixou o programa ontem)
  const aparelho = async (nome, versao) => { const m = new Map(); const s = new PoolSessao({ chain, sk: h32('sk' + nome), guarda: { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }, relays: [`ws://127.0.0.1:${PORT}`], taxaTexto, taxaImpressao: impressao, alturaRegra2: versao === 'antiga' ? Infinity : ALTURA, novosEnderecos: async (k) => Array.from({ length: k }, () => ({ tipo: 1, addr: h32(nome + (n++)) })) }); const ini = s.iniciar(); await ini; s.relay.regra = versao === 'selo' ? 2 : null; raizes.set(s.raizHex, nome); s.nome = nome; s.versao = versao; parados.push(s); pesar(s); await ate(() => s.pronta, 60_000, nome + ' não sincronizou'); return s; };
  const minerar = async (s) => { now.t += 4; const c = await s.candidato(), hb = c.cabecalho.slice(); for (let k = 0; ; k++) { new DataView(hb.buffer, hb.byteOffset).setUint32(77, k); const h = await powHash(hb, NET); if (hashMeetsTarget(h, c.alvoParte)) { const r = await s.entregar(c, hb, h); await espera(25); return r; } } };
  const velhos = []; for (const i of [1, 2, 3, 4]) velhos.push(await aparelho('velho' + i, 'antiga'));
  const celV = await aparelho('celV', 'antiga'), site = await aparelho('site', 'selo'), pc = await aparelho('pc', 'sem-selo'), celS = await aparelho('celS', 'selo');
  const novos = [site, pc, celS];
  let vez = 0; const roda = async (fim, parte = 1) => { let k = 0; while (chain.height < fim) { vez++; const s = vez % 6 === 5 ? (vez % 12 === 5 ? celV : celS) : vez % 3 ? velhos[vez % 4] : novos[vez % 2]; await minerar(s).catch((e) => { if (!/sincroniz|montar/.test(e.message)) throw e; }); k++; } return k; };
  await roda(ALTURA + 10);
  await ate(() => site.cadeia.ponta.hex === pc.cadeia.ponta.hex, 20_000, 'novos concordam'); assert.notEqual(site.cadeia.ponta.hex, velhos[0].cadeia.ponta.hex, 'o defeito: a pool está dividida');
  const conta = () => { const db = new DatabaseSync(DB, { readOnly: true }); const l = db.prepare('SELECT json FROM events WHERE kind = 4749').all().map((r) => JSON.parse(r.json)); db.close(); return l; };
  const antes = conta().length;
  // liga a trava: o relay reinicia uma vez, limpa o ramo antigo e passa a recusar
  await desligar(); await ligar(true); await ate(() => parados.every((s) => s.pronta), 90_000, 'todos voltam a conectar');
  const depois = conta(); assert.ok(depois.length < antes, 'nada foi limpo'); console.log(`   histórico: ${antes} partes → ${depois.length}`);
  const novosAntes = site.cadeia.partes.size; await roda(ALTURA + 22);
  await ate(() => site.cadeia.ponta.hex === pc.cadeia.ponta.hex && site.cadeia.ponta.hex === celS.cadeia.ponta.hex, 30_000, 'quem está na regra atual concorda'); assert.ok(site.cadeia.partes.size > novosAntes);
  assert.equal(site.relay.recusadas + pc.relay.recusadas + celS.relay.recusadas, 0, 'parte de quem está certo nunca é recusada');
  for (const ev of conta()) { const p = decodeParte(fromBase64(ev.content)), tx = decodeTx(p.coinbase).tx; if (tx.coinbase.height >= ALTURA) assert.ok(!tx.outputs.some(ZERO), 'sobrou parte que descarta kostab'); }
  console.log('✓ maioria na versão antiga: quem está na atual segue junto, sem nenhuma parte recusada; o histórico não descarta kostab');
  // quem chega depois, com o histórico só do relay, cai no grupo certo; o antigo que atualiza também
  for (const v of ['selo', 'sem-selo']) { const s = await aparelho('chegou-' + v, v); await ate(() => s.cadeia.ponta?.hex === site.cadeia.ponta.hex, 30_000, `quem chega (${v}) não achou o grupo`); const r = await minerar(s); assert.ok(r.parte, r.motivo); await ate(() => site.cadeia.ponta.hex === s.cadeia.ponta.hex, 20_000, 'a parte de quem chegou não foi vista'); }
  console.log('✓ quem chega depois entra no grupo da regra atual e a parte dele conta');
  // o antigo que reabre o programa sem atualizar volta a ajudar enquanto as contas forem iguais, e nunca puxa os outros
  const teimoso = await aparelho('teimoso', 'antiga'); for (let k = 0; k < 6; k++) await minerar(teimoso).catch(() => {}); await roda(chain.height + 3); await ate(() => site.cadeia.ponta.hex === pc.cadeia.ponta.hex, 30_000, 'grupo dividido pelo antigo'); assert.equal(site.relay.recusadas, 0);
  // reiniciar o relay não limpa de novo
  const c1 = conta().length; await desligar(); await ligar(true); assert.equal(conta().length, c1);
  console.log('✓ versão antiga reaberta não divide ninguém; a limpeza acontece uma vez só');
} finally { for (const s of parados) s.parar(); srv?.kill('SIGKILL'); }
console.log('Pool · uma regra só: passou.');
process.exit(0);
