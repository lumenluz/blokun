// Cura de relay atrasado: O (minerador antigo) só fala com o relay 2; A fala com os dois. As partes de A
// que dependem das de O são recusadas pelo relay 1 ('anterior desconhecida'); A reenvia ao relay 1 o
// envelope original da anterior e depois a sua parte. No fim, o relay 1 tem a mesma cadeia do relay 2.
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
  const R1 = `ws://127.0.0.1:${PORT}`, R2 = `ws://127.0.0.1:${PORT + 1}`;
  const sessao = (nome, relays) => new PoolSessao({ chain, sk: h32('sk' + nome), guarda: guarda(), relays, taxaTexto, taxaImpressao: impressao,
    novosEnderecos: async (k) => Array.from({ length: k }, () => ({ tipo: 1, addr: h32(nome + (n++)) })) });
  const O = await sessao('O', [R2]).iniciar();
  const A = await sessao('A', [R1, R2]).iniciar();
  for (let i = 0; i < 50 && !(A.pronta && O.pronta); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(A.pronta && O.pronta, 'histórico carregado');
  const minerar = async (S) => {
    now.t += 4;
    const cand = await S.candidato();
    const hb = cand.cabecalho.slice();
    for (let k = 0; ; k++) {
      hb[77] = k >>> 24; hb[78] = (k >>> 16) & 255; hb[79] = (k >>> 8) & 255; hb[80] = k & 255;
      const h = await powHash(hb, NET);
      if (!hashMeetsTarget(h, cand.alvoParte)) continue;
      const r = await S.entregar(cand, hb, h);
      assert.ok(r.parte, r.motivo);
      return;
    }
  };
  // O e A se alternam; cada parte de A depende de uma de O que o relay 1 nunca viu
  for (let i = 0; i < 6; i++) {
    await minerar(O);
    for (let k = 0; k < 40 && A.cadeia.ponta?.hex !== O.cadeia.ponta?.hex; k++) await new Promise((r) => setTimeout(r, 50));
    await minerar(A);
    for (let k = 0; k < 40 && O.cadeia.ponta?.hex !== A.cadeia.ponta?.hex; k++) await new Promise((r) => setTimeout(r, 50));
  }
  for (let i = 0; i < 100 && A.relay.pendentes.size; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(A.relay.pendentes.size, 0, 'nada de A ficou pendente');
  assert.equal(A.relay.recusadas, 0, 'nenhuma parte de A ficou recusada');
  // um aparelho que só usa o relay 1 chega à mesma ponta: o relay 1 foi curado
  const C = await sessao('C', [R1]).iniciar();
  for (let i = 0; i < 80 && !(C.pronta && C.cadeia.ponta?.hex === A.cadeia.ponta.hex); i++) await new Promise((r) => setTimeout(r, 100));
  const contar = (url, kind) => new Promise((ok) => { const ws = new WebSocket(url); let n = 0; ws.onopen = () => ws.send(JSON.stringify(['REQ', 'c', { kinds: [kind], limit: 1000 }])); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'EVENT') n++; if (d[0] === 'EOSE') { ws.close(); ok(n); } }; });
  // a cura vai no ritmo do limite por IP do relay (e as listas, 10 por minuto): espera o relay 1 alcançar o 2
  for (let i = 0; i < 120 && (await contar(R1, 4749)) < (await contar(R2, 4749)); i++) await new Promise((r) => setTimeout(r, 1000));
  if (process.env.BLOKUN_POOL_DEBUG) console.log('R1 partes', await contar(R1, 4749), 'listas', await contar(R1, 4750), '| R2 partes', await contar(R2, 4749), 'listas', await contar(R2, 4750));
  if (C.cadeia.ponta?.hex !== A.cadeia.ponta.hex) console.log('C', C.cadeia.ponta?.altura, 'A', A.cadeia.ponta?.altura, 'O', O.cadeia.ponta?.altura, 'orfas C', C.cadeia.nOrfas, 'confirmadas', A.relay.confirmadas);
  assert.equal(C.cadeia.ponta?.hex, A.cadeia.ponta.hex, 'relay 1 tem a cadeia inteira depois da cura');
  assert.equal(C.cadeia.nOrfas, 0);
  console.log('✓ cura de relay atrasado: partes de quem só fala com um relay chegam ao outro pelos mineradores novos');
  C.parar(); A.parar(); O.parar();
} finally { srv.kill(); srv2.kill(); }
