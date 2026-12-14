import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import argon2 from 'argon2';
import { addressFromText, addressToText } from '../src/core/address.js';
import { hashMeetsTarget, HEADER_BYTES, POW_SALT, powHash } from '../src/core/block.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { NET } from '../src/core/params.js';
import { decodeLista } from '../src/pool/parte.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { NostrSync, RELAYS } from '../src/transport/nostr.js';
import { blockRecord, readBlockRecords, verifyBootstrap } from './chain-bootstrap.mjs';
import { applyRelayHistory, readRelayHistory } from './relay-history.mjs';

const dir = fileURLToPath(new URL('./', import.meta.url));
const args = process.argv.slice(2);
const checking = args.includes('--verificar');
const maxThreads = Math.min(128, Math.max(1, availableParallelism() - 2));
const threadsArg = args.indexOf('--threads');
const requestedThreads = threadsArg < 0 ? null : Number(args[threadsArg + 1]);
if (requestedThreads !== null && (!Number.isInteger(requestedThreads) || requestedThreads < 1 || requestedThreads > maxThreads)) {
  throw new Error('--threads precisa estar entre 1 e ' + maxThreads + '.');
}

const addrFile = join(dir, 'enderecos.txt');
const stateDir = join(dir, 'dados');
const stateFile = join(stateDir, 'estado.json');
const chainFile = join(stateDir, 'cadeia.bin');
const bootstrapFile = join(dir, 'cadeia-inicial.bin');
const lockFile = join(stateDir, 'minerador.lock');

function log(text) {
  console.log(new Date().toLocaleTimeString('pt-BR') + '  ' + text);
}

async function readAddresses() {
  if (!existsSync(addrFile)) {
    throw new Error('Baixe os endereços em Carteira › Minerador do computador e coloque enderecos.txt nesta pasta.');
  }
  const lines = readFileSync(addrFile, 'utf8').split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const addresses = new Map();
  for (const line of lines) {
    const address = await addressFromText(line);
    if (await addressToText(address) !== line.toLowerCase()) {
      throw new Error('Use o arquivo de endereços gerado em Minerador do computador.');
    }
    addresses.set(toHex(address), address);
  }
  if (addresses.size < 20) throw new Error('A lista precisa ter pelo menos 20 endereços únicos.');
  return addresses;
}

function nativeHash(header) {
  return argon2.hash(Buffer.from(header), {
    raw: true, salt: Buffer.from(POW_SALT), type: argon2.argon2id,
    memoryCost: NET.pow.memoryKiB, timeCost: NET.pow.time, parallelism: NET.pow.parallelism,
    hashLength: 32,
  });
}

async function verifyHash() {
  const probe = Uint8Array.from({ length: HEADER_BYTES }, (_, i) => (i * 37 + 11) & 255);
  if (toHex(await nativeHash(probe)) !== toHex(await powHash(probe, NET))) {
    throw new Error('O Argon2id deste computador diverge do algoritmo da rede.');
  }
}

function takeLock() {
  mkdirSync(stateDir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockFile, 'wx', 0o600);
      try { writeFileSync(fd, String(process.pid)); } finally { closeSync(fd); }
      process.once('exit', () => {
        try { if (readFileSync(lockFile, 'utf8') === String(process.pid)) unlinkSync(lockFile); } catch {}
      });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(lockFile, 'utf8'));
      if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('O minerador está iniciando ou deixou uma trava inválida.');
      try { process.kill(pid, 0); } catch (probe) {
        if (probe.code === 'ESRCH' && readFileSync(lockFile, 'utf8') === String(pid)) {
          unlinkSync(lockFile);
          continue;
        }
      }
      throw new Error('Já há um minerador aberto nesta pasta.');
    }
  }
  throw new Error('O minerador já está iniciando nesta pasta.');
}

function loadChain() {
  const cache = existsSync(chainFile) ? readFileSync(chainFile) : Buffer.alloc(0);
  const { records, consumed } = readBlockRecords(cache, NET.maxBlockBytes);
  if (consumed !== cache.length) writeFileSync(chainFile, cache.subarray(0, consumed));
  return records.sort((a, b) => a.height - b.height).map(block => block.bytes);
}

function openChain() {
  return new Chain({
    ...memoryChainStore(),
    async loadBlocks() { return loadChain(); },
    async saveBlock(_hex, bytes, height) { appendFileSync(chainFile, blockRecord(height, bytes)); },
  });
}

async function loadBootstrap(chain) {
  if (!existsSync(bootstrapFile)) return;
  await verifyBootstrap(chain, readFileSync(bootstrapFile), (height, total) => {
    log('Conferindo a cópia inicial · #' + height + ' de #' + total);
  });
  log('Cadeia inicial em dia até o bloco #' + chain.height);
}

async function mine(addresses) {
  takeLock();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));

  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  function save() {
    writeFileSync(stateFile + '.tmp', JSON.stringify(state), { mode: 0o600 });
    renameSync(stateFile + '.tmp', stateFile);
  }
  const store = {
    get: key => state[key] ?? null,
    set(key, value) { state[key] = value; save(); },
  };

  const schnorr = new URL('../src/vendor/noble-schnorr.js', import.meta.url);
  globalThis.nobleSchnorr = runInThisContext(readFileSync(schnorr, 'utf8') + '\n;nobleSchnorr;');
  log('Pool Blokun · taxa de 2% · rede ' + NET.id);
  const chain = openChain();
  await chain.init();
  try { await loadBootstrap(chain); } catch (error) {
    log('Cópia inicial indisponível · sincronizando pelos relays.');
    log(error.message);
  }
  const sync = new NostrSync(chain, { store });
  sync.start();
  let lastStatus = 0;
  function status(text) {
    if (Date.now() - lastStatus >= 5000) { log(text); lastStatus = Date.now(); }
  }
  function ready() {
    return sync.connected > 0 && sync.synced && chain.height >= sync.reportedHeight;
  }

  let lastHeight = chain.height;
  let lastProgress = Date.now();
  let recovering = false;
  async function recoverStalledHistory() {
    if (chain.height !== lastHeight || ready()) {
      lastHeight = chain.height;
      lastProgress = Date.now();
    }
    if (recovering || !sync.connected || Date.now() - lastProgress < 30_000) return;
    recovering = true;
    lastProgress = Date.now();
    status('Buscando na rede o trecho que falta da cadeia…');
    try {
      const before = chain.height;
      const anchor = chain.entryAt(Math.max(0, before - 144));
      const since = anchor.height > 0 ? anchor.header.time - 3600 : undefined;
      const relays = [...new Set([RELAYS[1], ...sync.relays])];
      for (const relay of relays) {
        try {
          const events = await readRelayHistory(relay, NET.id, since);
          const height = await applyRelayHistory(chain, events);
          if (height > before) break;
        } catch { /* tenta outro relay público */ }
      }
    } finally {
      recovering = false;
      lastHeight = chain.height;
      lastProgress = Date.now();
    }
  }

  for (let stable = 0, previousHeight = -1; stable < 4;) {
    await wait(1000);
    const height = chain.height;
    stable = ready() && height === previousHeight ? stable + 1 : 0;
    previousHeight = height;
    void recoverStalledHistory();
    if (!stable) status(sync.connected
      ? 'Sincronizando blocos · #' + height + ' de #' + (sync.reportedHeight || '…')
      : 'Aguardando conexão com os relays…');
  }

  let pendingReservations = [];
  const poolStore = {
    get(key) {
      const saved = store.get('pool.' + key);
      if (!saved || key !== 'pool.lista') return saved;
      const entries = decodeLista(fromHex(saved));
      // Uma lista importada de outra instalação nunca substitui os endereços deste arquivo.
      return entries.every(({ addr }) => addresses.has(toHex(addr))) ? saved : null;
    },
    set(key, value) {
      if (key === 'pool.lista' && pendingReservations.length) {
        state.reserved = [...new Set([...(state.reserved ?? []), ...pendingReservations])];
        pendingReservations = [];
      }
      store.set('pool.' + key, value);
    },
  };
  const pool = new PoolSessao({
    chain, sk: sync.sk, guarda: poolStore,
    async novosEnderecos(count) {
      const used = new Set(state.reserved ?? []);
      for (const outputs of chain.allOutputs.values()) for (const output of outputs) used.add(toHex(output.addr));
      const free = [...addresses.keys()].filter(hex => !used.has(hex)).slice(0, count);
      if (free.length < 20) throw new Error('Poucos endereços livres. Baixe enderecos.txt novamente na carteira.');
      pendingReservations = free;
      return free.map(hex => ({ tipo: 1, addr: addresses.get(hex) }));
    },
  });
  await pool.iniciar();

  const threads = requestedThreads ?? Math.min(16, maxThreads);
  let template = null;
  let updating = false;
  let submitting = false;
  let nonce = randomBytes(8).readBigUInt64BE();
  let hashes = 0;
  log(threads + ' tarefas de CPU · ' + addresses.size + ' endereços carregados');

  async function refresh() {
    if (updating || submitting) return;
    void recoverStalledHistory();
    if (!ready() || !pool.pronta || !pool.relay.conectado) {
      template = null;
      status(ready() ? 'Aguardando sincronização da pool…' : 'Aguardando sincronização dos blocos…');
      return;
    }
    const tip = chain.tipHex;
    const partTip = pool.cadeia.ponta?.hex;
    if (template?.tip === tip && template?.partTip === partTip && Date.now() - template.at < 30_000) return;
    updating = true;
    template = null;
    try {
      const candidate = await pool.candidato();
      template = { candidate, tip, partTip, at: Date.now() };
    } catch (error) {
      status(error.message);
    } finally { updating = false; }
  }

  async function worker() {
    for (;;) {
      const current = template;
      if (!current || submitting) { await wait(200); continue; }
      const { candidate } = current;
      const header = new Uint8Array(candidate.cabecalho);
      new DataView(header.buffer).setBigUint64(73, BigInt.asUintN(64, nonce++));
      const hash = await nativeHash(header);
      hashes++;
      if (template !== current || submitting || !hashMeetsTarget(hash, candidate.alvoParte)) continue;
      submitting = true;
      template = null;
      try {
        const result = await pool.entregar(candidate, header, hash);
        if (result.parte) log('Parte validada · aguardando confirmação do relay.');
        else log('Parte recusada · ' + result.motivo);
        if (result.bloco) log('Bloco encontrado pela pool #' + candidate.altura);
      } finally { submitting = false; }
      await refresh();
    }
  }

  setInterval(() => { void refresh(); }, 750);
  let sample = { at: Date.now(), hashes: 0 };
  setInterval(() => {
    const now = Date.now();
    const rate = Math.round((hashes - sample.hashes) * 1000 / (now - sample.at));
    sample = { at: now, hashes };
    const line = rate.toLocaleString('pt-BR') + ' H/s · bloco #' + chain.height + ' · ' + pool.relay.confirmadas + ' partes confirmadas pelo relay';
    log(line);
  }, 15_000);
  await refresh();
  await Promise.all(Array.from({ length: threads }, () => worker()));
}

try {
  await verifyHash();
  const addresses = await readAddresses();
  if (checking) {
    await loadBootstrap(await new Chain().init());
    log('Argon2id conferido · ' + addresses.size + ' endereços válidos');
  } else await mine(addresses);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
