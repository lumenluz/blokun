import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpus } from 'node:os';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import argon2 from 'argon2';
import WebSocket from 'ws';

// Carrega Schnorr (BIP-340) para envelope Nostr (mesmo padrão do relay/server.mjs)
const schnorrSrc = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
globalThis.nobleSchnorr = new Function(`${schnorrSrc}; return nobleSchnorr;`)();
globalThis.WebSocket = WebSocket;

import { Chain, memoryChainStore } from '../src/core/chain.js';
import { encodeBlock, targetBytes } from '../src/core/block.js';
import { toHex, fromHex } from '../src/core/bytes.js';
import { addressFromText } from '../src/core/address.js';
import { NET, launchWait } from '../src/core/params.js';
import { NostrSync } from '../src/transport/nostr.js';
import { PoolSessao, POOL_LIGADA } from '../src/pool/sessao.js';
import { chaveEnd } from '../src/pool/rede.js';

const POW_SALT = Buffer.from('blokun/pow/v1');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

if (flag('--ajuda') || flag('-h')) {
  console.log(`Blokun · Minerador Nativo (Argon2id C++ multi-thread)
Uso: node --no-warnings miner.mjs [opções]
  --enderecos <arquivo>   Lista de endereços blk1 (padrão: ./enderecos.txt)
  --threads <N>           Núcleos de CPU (padrão: ${Math.max(1, cpus().length - 1)})
  --solo                  Minera sozinho em vez de usar a Pool Blokun
  --dados <pasta>         Pasta do banco local e estado (padrão: ./dados)`);
  process.exit(0);
}

const SOLO = flag('--solo');
const THREADS = Math.max(1, Number(arg('--threads', Math.max(1, cpus().length - 1))) || 1);
const ARQ_ENDERECOS = resolve(arg('--enderecos', 'enderecos.txt'));
const PASTA_DADOS = resolve(arg('--dados', 'dados'));
mkdirSync(PASTA_DADOS, { recursive: true });

// ---------- 1. Carrega e valida enderecos.txt ----------
if (!existsSync(ARQ_ENDERECOS)) {
  console.error(`\n[Blokun] Arquivo não encontrado: ${ARQ_ENDERECOS}`);
  console.error('Como gerar (sem expor suas 17 palavras):');
  console.error('  1. Abra https://blokun.org e destrave sua carteira');
  console.error('  2. Toque em Carteira → Minerador do computador → Baixar endereços (enderecos.txt)');
  console.error('  3. Salve enderecos.txt nesta pasta e rode o minerador novamente.\n');
  process.exit(1);
}

async function carregarEnderecos(caminho) {
  const linhas = readFileSync(caminho, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const vistos = new Set();
  const lista = [];
  for (const linha of linhas) {
    const addr = await addressFromText(linha);
    const hex = toHex(addr);
    if (vistos.has(hex)) continue;
    vistos.add(hex);
    lista.push({ tipo: 1, addr, hex, texto: linha });
  }
  if (!lista.length) throw new Error('enderecos.txt não contém nenhum endereço válido');
  return lista;
}

const enderecos = await carregarEnderecos(ARQ_ENDERECOS);
console.log(`[Blokun] Rede: ${NET.id} | Modo: ${SOLO ? 'SOLO' : 'POOL BLOKUN'} | Threads: ${THREADS} | Endereços carregados: ${enderecos.length}`);

// ---------- 2. Armazenamento persistente (SQLite nativo do Node 22+ com fallback) ----------
async function abrirStore(pasta) {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(pasta, 'chain.db'));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    db.exec('CREATE TABLE IF NOT EXISTS blocks (hex TEXT PRIMARY KEY, height INTEGER, bytes BLOB)');
    db.exec('CREATE INDEX IF NOT EXISTS blk_h ON blocks(height)');
    return {
      persistent: true,
      close: () => db.close(),
      async loadBlocks() {
        return db.prepare('SELECT bytes FROM blocks ORDER BY height ASC').all().map((r) => new Uint8Array(r.bytes));
      },
      async saveBlock(hex, bytes, height) {
        db.prepare('INSERT OR REPLACE INTO blocks (hex, height, bytes) VALUES (?, ?, ?)').run(hex, height, Buffer.from(bytes));
      },
      async loadPayments() { return []; },
      async savePayment() { return null; },
      async deletePayments() {},
      async clear() { db.exec('DELETE FROM blocks'); },
    };
  } catch {
    console.log('[Blokun] Aviso: node:sqlite indisponível neste Node; usando cadeia em memória (use Node 22+ para cache em disco).');
    return { ...memoryChainStore(), close: () => {} };
  }
}

// Estado simples em JSON (chave Nostr efêmera + lista ativa da pool)
const arqEstado = join(PASTA_DADOS, 'estado.json');
const estado = existsSync(arqEstado) ? JSON.parse(readFileSync(arqEstado, 'utf8')) : {};
const salvarEstado = () => writeFileSync(arqEstado, JSON.stringify(estado, null, 2));
const kv = {
  get: (k) => (estado[k] === undefined ? null : String(estado[k])),
  set: (k, v) => { estado[k] = String(v); salvarEstado(); },
};
if (!estado['miner.sk']) {
  estado['miner.sk'] = toHex(new Uint8Array(nodeRandomBytes(32)));
  salvarEstado();
}
const sk = fromHex(estado['miner.sk']);

// Argon2id nativo em C++ para acelerar validação de partes na pool
async function powHashNativo(headerBytes) {
  const h = await argon2.hash(Buffer.from(headerBytes), {
    raw: true,
    salt: POW_SALT,
    type: argon2.argon2id,
    memoryCost: NET.pow?.memoryKiB || 4096,
    timeCost: NET.pow?.time || 1,
    parallelism: NET.pow?.parallelism || 1,
    hashLength: 32,
  });
  return new Uint8Array(h.buffer, h.byteOffset, h.byteLength);
}

// ---------- 3. Sincronização da cadeia principal ----------
const store = await abrirStore(PASTA_DADOS);
const chain = await new Chain(store, { net: NET }).init();
console.log(`[Blokun] Blocos carregados do disco: #${chain.height}`);

const net = new NostrSync(chain, { store: kv, WebSocketImpl: WebSocket });
net.start();

console.log('[Blokun] Sincronizando com os relays da rede...');
let ultimaAltura = chain.height;
let estavelDesde = Date.now();
while (true) {
  if (chain.height !== ultimaAltura) {
    ultimaAltura = chain.height;
    estavelDesde = Date.now();
    process.stdout.write(`\r[Blokun] Sincronizando cadeia... altura #${chain.height}   `);
  }
  const conectado = net.connected > 0;
  const atraso = chain.tip ? Math.floor(Date.now() / 1000) - chain.tip.header.time : Infinity;
  if (conectado && net.synced && Date.now() - estavelDesde >= 3500 && (atraso < 3600 || chain.height > 0)) break;
  await new Promise((r) => setTimeout(r, 400));
}
console.log(`\n[Blokun] Cadeia sincronizada na altura #${chain.height}.`);

const espera = launchWait(NET);
if (espera > 0) {
  console.log(`[Blokun] Aguardando abertura da rede (${espera} s)...`);
  while (launchWait(NET) > 0) await new Promise((r) => setTimeout(r, 1000));
}

// ---------- 4. Sessão da Pool Blokun (padrão) ----------
let sessao = null;
if (!SOLO) {
  if (!POOL_LIGADA()) {
    console.error('[Blokun] Pool indisponível nesta versão. Use --solo para minerar sozinho.');
    process.exit(1);
  }
  const guardaPool = {
    get: (k) => kv.get('pool.' + k),
    set: (k, v) => kv.set('pool.' + k, v),
  };
  sessao = new PoolSessao({
    chain,
    sk,
    guarda: guardaPool,
    aoMudar: () => verificarTrocaDePonta(),
    novosEnderecos: async (n) => {
      const livres = enderecos.filter((e) => !sessao.ctx.indice.pagoAte(chaveEnd(1, e.addr), chain.height));
      if (!livres.length) {
        throw new Error('Todos os endereços de enderecos.txt já receberam pagamento. Baixe um novo arquivo na carteira em blokun.org.');
      }
      return livres.slice(0, Math.min(n, 255)).map(({ tipo, addr }) => ({ tipo, addr }));
    },
  });
  await sessao.iniciar();
  sessao.ctx.powHash = powHashNativo; // validação C++ das partes da pool
  console.log('[Blokun] Conectando à Pool Blokun e baixando janela de 6 h...');
  for (let i = 0; i < 120 && !sessao.pronta; i++) {
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!sessao.pronta) {
    console.error('[Blokun] A pool não respondeu a tempo. Tente novamente ou use --solo.');
    process.exit(1);
  }
  const r0 = sessao.resumo();
  console.log(`[Blokun] Pool sincronizada! Altura da cadeia de partes: #${r0.alturaParte} | Endereços livres na lista: ${sessao.livres()}`);
}

// ---------- 5. Workers nativos C++ multi-thread ----------
const workers = [];
const rates = new Map();
let roundId = 0;
let submitting = false;
let currentTip = null;
let currentParte = null;
let currentCand = null;
let currentSoloTpl = null;
let encerrando = false;

function pararWorkers() {
  for (const w of workers) w.postMessage({ cmd: 'stop' });
}

function proximoEnderecoSolo() {
  const vistos = new Set();
  for (const outs of chain.allOutputs.values()) {
    for (const o of outs) vistos.add(toHex(o.addr));
  }
  for (const m of chain.mempool.values()) {
    for (const o of m.tx.outputs) vistos.add(toHex(o.addr));
  }
  const livre = enderecos.find((e) => !vistos.has(e.hex));
  if (!livre) throw new Error('Todos os endereços de enderecos.txt já foram usados. Baixe um novo arquivo em blokun.org.');
  return livre.addr;
}

for (let i = 0; i < THREADS; i++) {
  const w = new Worker(new URL('./worker.mjs', import.meta.url));
  w.on('message', async (m) => {
    if (encerrando) return;
    if (m.type === 'rate' && m.roundId === roundId) {
      rates.set(i, (m.hashes / m.ms) * 1000);
      return;
    }
    if (m.type === 'error') {
      console.error(`[Worker ${i}] erro:`, m.message);
      return;
    }
    if (m.type === 'exhausted' && m.roundId === roundId) {
      void iniciarRodada();
      return;
    }
    if (m.type === 'found' && m.roundId === roundId && !submitting) {
      submitting = true;
      roundId++;
      pararWorkers();
      const header = new Uint8Array(m.header);
      const hash = new Uint8Array(m.hash);
      try {
        if (sessao && currentCand) {
          const res = await sessao.entregar(currentCand, header, hash);
          if (res.bloco) {
            console.log(`\n★ [POOL] BLOCO REAL ACHADO! Altura #${currentCand.altura} enviado à rede!\n`);
          } else if (res.parte) {
            const r = sessao.resumo();
            console.log(`[POOL] ✓ Parte aceita (#${currentCand.meta.altura}) · na janela: ${r.minhasNaJanela} · fatia: ${(r.fracao * 100).toFixed(2)}%`);
          } else {
            console.log(`[POOL] ! Parte recusada: ${res.motivo}`);
          }
        } else if (currentSoloTpl) {
          const bytes = encodeBlock({ ...currentSoloTpl.header, nonce: header.slice(73, 81) }, currentSoloTpl.txs);
          const rb = await chain.addBlock(bytes);
          console.log(`\n★ [SOLO] BLOCO #${currentSoloTpl.height}: ${rb.status}${rb.reason ? ' (' + rb.reason + ')' : ''}\n`);
        }
      } catch (err) {
        console.error('[Blokun] Erro ao enviar trabalho:', err.message);
      } finally {
        submitting = false;
        if (!encerrando) void iniciarRodada();
      }
    }
  });
  workers.push(w);
}

let agendado = false;
function verificarTrocaDePonta() {
  if (encerrando || submitting) return;
  const mudouBloco = chain.tipHex !== currentTip;
  const mudouParte = sessao && sessao.cadeia?.ponta?.hex !== currentParte;
  if ((mudouBloco || mudouParte) && !agendado) {
    agendado = true;
    setTimeout(() => { agendado = false; void iniciarRodada(); }, 150);
  }
}

async function iniciarRodada() {
  if (encerrando || submitting) return;
  const id = ++roundId;
  pararWorkers();
  try {
    let headerBytes, target;
    if (sessao) {
      const cand = await sessao.candidato();
      if (id !== roundId || encerrando) return;
      currentCand = cand;
      currentSoloTpl = null;
      currentTip = chain.tipHex;
      currentParte = sessao.cadeia.ponta?.hex ?? null;
      headerBytes = cand.cabecalho;
      target = targetBytes(cand.alvoParte);
    } else {
      const addr = proximoEnderecoSolo();
      const tpl = await chain.template(addr, 'Blokun');
      if (id !== roundId || encerrando) return;
      currentSoloTpl = tpl;
      currentCand = null;
      currentTip = chain.tipHex;
      headerBytes = tpl.headerBytes;
      target = targetBytes(tpl.target);
    }
    const baseHi = nodeRandomBytes(4).readUInt32BE(0) & 0xffffff00;
    for (let t = 0; t < workers.length; t++) {
      workers[t].postMessage({
        cmd: 'start',
        roundId: id,
        header: headerBytes,
        target,
        hi: (baseHi | (t & 0xff)) >>> 0,
        pow: chain.net.pow,
      });
    }
  } catch (err) {
    console.error('[Blokun] Aguardando próxima rodada:', err.message);
    setTimeout(() => { if (!encerrando) void iniciarRodada(); }, 5000);
  }
}

chain.onChange((ev) => {
  if (ev.type === 'block' || ev.type === 'sync' || (ev.type === 'tx' && chain.mempool.has(ev.txidHex))) {
    verificarTrocaDePonta();
  }
});

const fmtRate = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} MH/s` : v >= 1e3 ? `${(v / 1e3).toFixed(2)} kH/s` : `${Math.round(v)} H/s`);

const timerStatus = setInterval(() => {
  let totalH = 0;
  for (const v of rates.values()) totalH += v;
  if (sessao) {
    const r = sessao.resumo();
    const livres = sessao.livres();
    console.log(
      `[POOL] Bloco #${chain.height} | Sua força: ${fmtRate(totalH)} | Pool: ${fmtRate(r.forcaPool)} | Partes (6h): ${r.minhasNaJanela} (${(r.fracao * 100).toFixed(2)}%) | Est.: ${(r.estimativaKostab / 1e8).toFixed(3)} BLUN/bloco | End. livres: ${livres}`
    );
    if (livres < 15) console.log('[AVISO] Menos de 15 endereços livres em enderecos.txt — gere uma nova lista em blokun.org em breve.');
  } else {
    console.log(`[SOLO] Bloco #${chain.height} | Sua força: ${fmtRate(totalH)} | Relays conectados: ${net.connected}`);
  }
}, 10_000);

const timerRefresh = setInterval(() => { if (!submitting && !encerrando) void iniciarRodada(); }, 30_000);

function encerrar() {
  if (encerrando) return;
  encerrando = true;
  console.log('\n[Blokun] Encerrando minerador...');
  clearInterval(timerStatus);
  clearInterval(timerRefresh);
  pararWorkers();
  for (const w of workers) void w.terminate();
  sessao?.parar();
  net.destroy();
  store.close?.();
  process.exit(0);
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);

void iniciarRodada();
