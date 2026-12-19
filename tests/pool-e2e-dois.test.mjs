// Pool com DOIS relays (Cloudflare + servidor próprio): A publica nos dois; no meio, o relay 1 cai.
// B e C só usam o relay 2 e precisam chegar à mesma ponta de A. Baseado no pool-e2e.
// Pool de ponta a ponta: relay próprio de verdade (relay/server.mjs, local) + dois aparelhos com PoolSessao.
// A minera pela pool; B só acompanha pelo relay. Os dois precisam concordar em tudo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NETWORKS } from '../src/core/params.js';
import { hashMeetsTarget, powHash, decodeBlock } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { impressaoLista, chaveEnd } from '../src/pool/rede.js';

const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const PORT = 7790 + Math.floor(Math.random() * 100);
const dir = mkdtempSync(join(tmpdir(), 'pool-e2e-'));
const srv = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: { ...process.env, PORT: String(PORT), DB: join(dir, 'r.db'), UPSTREAM: '', NET_TAG: NET.id, POOL: '1', POW_VERIFY: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
const srv2 = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], { env: { ...process.env, PORT: String(PORT + 1), DB: join(dir, 'r2.db'), UPSTREAM: '', NET_TAG: NET.id, POOL: '1', POW_VERIFY: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((ok, falha) => { srv.stdout.on('data', (d) => /ouvindo|escutando|listening|7\d\d\d/i.test(String(d)) && ok()); srv.stderr.on('data', (d) => process.stderr.write(d)); setTimeout(ok, 2500); });

try {
  const now = { t: NET.genesisTime + 60 };
  const chain = await new Chain(memoryChainStore(), { net: NET, clock: () => now.t }).init();
  const taxaTexto = (await Promise.all([0, 1, 2, 3, 4, 5].map((i) => addressToText(h32('taxa' + i))))).join('\n');
  const { impressao } = await impressaoLista(taxaTexto);
  const guarda = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
  let n = 0;
  const sessao = (nome) => new PoolSessao({ chain, sk: h32('sk' + nome), guarda: guarda(), relays: nome === 'A' ? [`ws://127.0.0.1:${PORT}`, `ws://127.0.0.1:${PORT + 1}`] : [`ws://127.0.0.1:${PORT + 1}`], taxaTexto, taxaImpressao: impressao,
    novosEnderecos: async (k) => Array.from({ length: k }, () => ({ tipo: 1, addr: h32(nome + (n++)) })) });
  const A = await sessao('A').iniciar();
  const B = await sessao('B').iniciar();
  for (let i = 0; i < 600 && !(A.pronta && B.pronta); i++) await new Promise((r) => setTimeout(r, 100)); // até 60 s (máquina carregada)
  assert.ok(A.pronta && B.pronta, 'histórico carregado nos dois');

  // A minera pela pool até achar 2 blocos da rede
  let partes = 0, blocos = 0;
  while (blocos < 2) {
    now.t += 4;
    // depois da queda do relay 1, espera o relay 2 terminar de sincronizar (o minerador real faz o mesmo)
    const t0 = Date.now();
    for (let i = 0; i < 600 && !A.pronta; i++) await new Promise((r) => setTimeout(r, 100));
    if (Date.now() - t0 > 2000) console.log(`   (pool voltou a ficar pronta em ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!A.pronta) {
      // Diagnóstico: estado de cada conexão do transporte da pool no momento da falha.
      const estado = [...(A.relay?.conns?.values() ?? [])].map((c) => ({ url: c.url, aberta: c.ws?.readyState, sincronizada: !!c.sincronizada, pedidos: c.pedidos?.size, orfasAoInscrever: c.orfasAoInscrever ?? null }));
      console.log('   diagnóstico da pool:', JSON.stringify({ conns: estado, ponta: A.cadeia?.ponta?.hex?.slice(0, 12) ?? null, orfas: A.cadeia?.nOrfas, zona: A.cadeia?.zona }));
    }
    assert.ok(A.pronta, 'a pool voltou a ficar pronta em até 60 s depois da queda do relay 1');
    const cand = await A.candidato();
    const hb = cand.cabecalho.slice();
    for (let k = 0; ; k++) {
      hb[77] = k >>> 24; hb[78] = (k >>> 16) & 255; hb[79] = (k >>> 8) & 255; hb[80] = k & 255;
      const h = await powHash(hb, NET);
      if (!hashMeetsTarget(h, cand.alvoParte)) continue;
      const r = await A.entregar(cand, hb, h);
      assert.ok(r.parte, r.motivo);
      partes++; if (r.bloco) { blocos++; if (blocos === 1) srv.kill(); }
      break;
    }
  }
  // B recebe tudo pelo relay
  const tB = Date.now();
  for (let i = 0; i < 600 && B.cadeia.ponta?.hex !== A.cadeia.ponta.hex; i++) await new Promise((r) => setTimeout(r, 100)); // até 60 s
  if (Date.now() - tB > 2000) console.log(`   (B alcançou a ponta em ${((Date.now() - tB) / 1000).toFixed(1)} s)`);
  if (process.env.BLOKUN_POOL_DEBUG) {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    await new Promise((r) => (ws.onopen = r));
    const got = [];
    ws.onmessage = (m) => got.push(JSON.parse(m.data));
    ws.send(JSON.stringify(['REQ', 'x', { kinds: [4749], limit: 100 }]));
    await new Promise((r) => setTimeout(r, 500));
    console.log('relay tem partes:', got.filter((m) => m[0] === 'EVENT').length, got.filter((m) => m[0] !== 'EVENT').map((m) => m[0]).join(','));
    ws.close();
  }
  if (process.env.BLOKUN_POOL_DEBUG) console.log('B:', B.cadeia.partes.size, 'órfãs', B.cadeia.nOrfas, 'listas', B.cadeia.listas.size, 'conectado', B.relay.conectado, 'A conectado', A.relay.conectado, 'fila A', A.relay.fila.length, 'recusadas A', A.relay.recusadas);
  assert.equal(B.cadeia.ponta.hex, A.cadeia.ponta.hex, 'B chegou à mesma ponta pelo relay');
  assert.equal(B.cadeia.listas.size >= 1, true, 'B recebeu a lista de A');
  // os dois calculam a mesma coinbase para a próxima parte
  const cA = await A.candidato(), cB = await B.candidato();
  assert.equal(toHex(cA.meta.anterior), toHex(cB.meta.anterior));
  // nos blocos da rede: taxa de 2% na lista da taxa e A pago em endereços diferentes
  const pagos = new Set();
  for (let hgt = 1; hgt <= chain.height; hgt++) {
    const b = decodeBlock(chain.entryAt(hgt).bytes);
    const outs = b.txs[0].tx.outputs;
    assert.equal(BigInt(outs[0].value), (BigInt(outs.reduce((s, o) => s + o.value, 0)) * 2n) / 100n);
    for (const o of outs.slice(1)) { const k = chaveEnd(o.type, o.addr); assert.ok(!pagos.has(k), 'endereço repetido'); pagos.add(k); }
  }
  for (let i = 0; i < 50 && A.relay.confirmadas < partes; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(A.relay.confirmadas, partes, 'todas as partes confirmadas pelo relay');
  assert.equal(A.relay.pendentes.size, 0);
  // aparelho que entra depois (auditoria A1): baixa listas, depois partes, e chega à mesma ponta
  const C = await sessao('C').iniciar();
  for (let i = 0; i < 80 && !(C.pronta && C.cadeia.ponta?.hex === A.cadeia.ponta.hex); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(C.cadeia.ponta?.hex, A.cadeia.ponta.hex, 'quem entra depois chega à mesma ponta');
  assert.equal(C.cadeia.nOrfas, 0, 'nada ficou esperando');
  C.parar();
  const r = A.resumo();
  assert.ok(r.fracao > 0.99, 'A é o único minerador');
  console.log(`✓ pool com dois relays (um caiu no meio): ${partes} partes, ${blocos} blocos; B acompanhou pelo relay e concorda; nenhum endereço repetido`);
  A.parar(); B.parar();
} finally { srv.kill(); srv2.kill(); }
