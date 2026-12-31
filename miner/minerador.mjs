import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import argon2 from 'argon2';
import { hashMeetsTarget, HEADER_BYTES, POW_SALT, powHash, targetBytes } from '../src/core/block.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { sha256 } from '../src/core/hash.js';
import { inicioFilaCoinbase } from '../src/core/raiz.js';
import { NET } from '../src/core/params.js';
import { enderecosInsuficientes, lerArquivoEnderecos, notificarEnderecos, PAUSA_ENDERECOS } from '../src/pool/enderecos.js';
import { decodeLista } from '../src/pool/parte.js';
import { PoolSessao } from '../src/pool/sessao.js';
import { REGRA_POOL } from '../src/pool/regra.js';
import { NostrSync } from '../src/transport/nostr.js';
import { blockRecord, readBlockRecords, verifyBootstrap } from './chain-bootstrap.mjs';
import { applyRelayHistory, conferirCachePublico, readRelayHistory } from './relay-history.mjs';
import { abrirEstado, gravarAtomico } from './estado.mjs';
import { caminhoDoMotor, conferirPlacas, conferirResultado, MotorGpu, rodarComando, validarGpus } from './gpu.mjs';

const dir = fileURLToPath(new URL('./', import.meta.url));
const args = process.argv.slice(2);
const checking = args.includes('--verificar');
const maxThreads = Math.min(128, Math.max(1, availableParallelism() - 2));
const threadsArg = args.indexOf('--threads');
const requestedThreads = threadsArg < 0 ? null : Number(args[threadsArg + 1]);
if (requestedThreads !== null && (!Number.isInteger(requestedThreads) || requestedThreads < 1 || requestedThreads > maxThreads)) {
  throw new Error('--threads precisa estar entre 1 e ' + maxThreads + '.');
}
// Placa de vídeo NVIDIA (opcional): --gpu liga; --gpus 0,1 escolhe as placas; --lanes N ajusta a memória por placa.
const valorDe = (nome, padrao) => { const i = args.indexOf(nome); return i < 0 ? padrao : args[i + 1]; };
const usarGpu = args.includes('--gpu');
const gpus = validarGpus(valorDe('--gpus', 'all'));
const lanes = Number(valorDe('--lanes', 0));
if (!Number.isInteger(lanes) || lanes < 0 || lanes > 65536) throw new Error('--lanes precisa ser um número inteiro (0 = automático).');
// BLOKUN_TEST_MOTOR: só testes automáticos na rede de teste (motor falso no lugar da placa).
const motorGpu = (process.env.BLOKUN_TEST_GENESIS && process.env.BLOKUN_TEST_MOTOR) || caminhoDoMotor(dir);

const addrFile = join(dir, 'enderecos.txt');
const stateDir = join(dir, 'dados');
const stateFile = join(stateDir, 'estado.json');
const chainFile = join(stateDir, 'cadeia.bin');
const bootstrapFile = join(dir, 'cadeia-inicial.bin');
const lockFile = join(stateDir, 'minerador.lock');

// Aviso de versão: o site publica o número da regra atual da pool. Sem internet ou sem resposta, segue minerando.
const SITE = 'https://blokun.org';
async function conferirVersao() {
  try {
    const resposta = await fetch(SITE + '/version.json?t=' + Math.floor(Date.now() / 60_000), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
    const { regraPool } = await resposta.json();
    if (Number.isSafeInteger(regraPool) && regraPool > REGRA_POOL) {
      log('ATENÇÃO: há uma versão nova do minerador e a regra da pool mudou.');
      log('PC: abra ' + SITE + ' e baixe o minerador de novo. Nuvem: copie o comando novo em ' + SITE + ' e cole no servidor.');
    }
  } catch { /* o aviso nunca interrompe a mineração */ }
}

function log(text) {
  console.log(new Date().toLocaleTimeString('pt-BR') + '  ' + text);
}

// --enderecos <arquivo>: usa outro arquivo de endereços (ex.: os 2.000 baixados na carteira e enviados ao servidor).
// O arquivo é conferido inteiro e copiado de forma atômica para enderecos.txt; o estado do minerador continua o mesmo.
const enderecosOrigem = args.includes('--enderecos') ? valorDe('--enderecos', '') : '';
if (args.includes('--enderecos') && (!enderecosOrigem || enderecosOrigem.startsWith('--'))) throw new Error('--enderecos precisa do caminho do arquivo de endereços.');
const MAX_ADDRESS_FILE_BYTES = 2 * 1024 * 1024;

async function readAddresses() {
  if (enderecosOrigem) {
    if (!existsSync(enderecosOrigem)) throw new Error('Arquivo de endereços não encontrado: ' + enderecosOrigem);
    if (statSync(enderecosOrigem).size > MAX_ADDRESS_FILE_BYTES) throw new Error('Arquivo de endereços grande demais (máximo 2 MB).');
    const text = readFileSync(enderecosOrigem, 'utf8');
    const lidos = await lerArquivoEnderecos(text);
    gravarAtomico(addrFile, text);
    return lidos;
  }
  if (!existsSync(addrFile)) {
    throw new Error('Baixe os endereços em Carteira › Minerador do computador e coloque enderecos.txt nesta pasta.');
  }
  return lerArquivoEnderecos(readFileSync(addrFile, 'utf8'));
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
  if (!existsSync(bootstrapFile)) return 0;
  const altura = await verifyBootstrap(chain, readFileSync(bootstrapFile), (height, total) => {
    log('Conferindo a cópia inicial · #' + height + ' de #' + total);
  });
  log('Cadeia inicial em dia até o bloco #' + chain.height);
  return altura;
}

async function mine({ enderecos: addresses, raizes }) {
  takeLock();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));

  const store = abrirEstado(stateFile, {
    avisar: erro => log('Não foi possível salvar os recibos do relay (' + (erro.code || erro.message) + '). Tentando de novo em segundo plano.'),
  });
  const state = store.dados;
  const chaveRecibos = 'blokun.nostr.ok.' + NET.id;
  const guardaNostr = {
    get: store.get,
    set(chave, valor) {
      if (chave === chaveRecibos) store.setRecibo(chave, valor);
      else store.set(chave, valor);
    },
  };

  const schnorr = new URL('../src/vendor/noble-schnorr.js', import.meta.url);
  globalThis.nobleSchnorr = runInThisContext(readFileSync(schnorr, 'utf8') + '\n;nobleSchnorr;');
  log('Pool Blokun · taxa de 2% · rede ' + NET.id);
  const chain = openChain();
  await chain.init();
  let publicos = 0;
  try { publicos = await loadBootstrap(chain); } catch (error) {
    log('Cópia inicial indisponível · sincronizando pelos relays.');
    log(error.message);
  }
  // Só testes automáticos (rede de teste com BLOKUN_TEST_GENESIS): relay local no lugar dos públicos.
  const relaysTeste = process.env.BLOKUN_TEST_GENESIS && process.env.BLOKUN_TEST_RELAYS
    ? { relays: process.env.BLOKUN_TEST_RELAYS.split(',') } : {};
  const tamanhoBacklog = 200;
  // No máximo 50 envios/minuto deste processo. O relay oficial limita blocos a 60 por minuto por IP.
  const sync = new NostrSync(chain, {
    store: guardaNostr, backlog: 0, gapMs: 1200, blockCooldownMs: 60_000, ...relaysTeste,
  });
  // A cópia inicial vem do site: a rede já tem esses blocos. Reenviá-los estourava o limite dos relays.
  sync.jaPublicos(chain.best.slice(1, publicos + 1));
  sync.start();
  // Na reabertura, consulta os hashes já conferidos em disco antes de reenviar. A sincronização
  // e a publicação de um bloco novo continuam enquanto a consulta roda.
  const cache = chain.best.slice(Math.max(1, publicos + 1, chain.height - tamanhoBacklog + 1));
  void conferirCachePublico(chain, sync.relays[0], cache).then(vistos => sync.jaPublicos(vistos))
    .catch(() => { /* relay indisponível: retoma o envio no ritmo seguro */ })
    .finally(() => { sync.backlogSize = tamanhoBacklog; sync.publishBacklog(); });
  let lastStatus = 0;
  function status(text) {
    if (Date.now() - lastStatus >= 5000) { log(text); lastStatus = Date.now(); }
  }
  function ready() {
    return sync.connected > 0 && sync.synced && chain.height >= sync.reportedHeight && chain.trabalhoSuficiente;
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
      for (const relay of sync.relays) {
        try {
          const events = await readRelayHistory(relay, NET.id, since);
          const height = await applyRelayHistory(chain, events);
          sync.jaPublicos(events.flatMap(ev => ev.tags?.find(tag => tag?.[0] === 'x')?.[1] ?? []).filter(hex => chain.entries.has(hex)));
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

  // Conserva a identidade da última lista de versões antigas, mesmo ao substituir o arquivo.
  const listaAnterior = store.get('pool.pool.lista');
  if (listaAnterior && !store.get('pool.pool.raizes')) {
    store.set('pool.pool.raizes', [toHex(await sha256(fromHex(listaAnterior)))]);
  }
  const reservados = new Set(state.reserved ?? []);
  let statusEnderecos;
  const poolStore = {
    get(key) {
      const saved = store.get('pool.' + key);
      if (!saved || key !== 'pool.lista') return saved;
      const entries = decodeLista(fromHex(saved));
      // Uma lista importada de outra instalação nunca substitui os endereços deste arquivo.
      return entries.every(({ addr }) => addresses.has(toHex(addr))) ? saved : null;
    },
    set(key, value) {
      if (key === 'pool.lista') {
        for (const { addr } of decodeLista(fromHex(value))) reservados.add(toHex(addr));
        state.reserved = [...reservados];
        statusEnderecos = null;
      }
      store.set('pool.' + key, value);
    },
  };
  // Endereços do enderecos.txt que ainda não entraram em nenhuma lista da pool nem receberam nada.
  function livresNoArquivo() {
    const livres = new Set([...addresses.keys()].filter(hex => !reservados.has(hex)));
    for (const outputs of chain.allOutputs.values()) for (const output of outputs) livres.delete(toHex(output.addr));
    return [...livres];
  }
  const pool = new PoolSessao({
    chain, sk: sync.sk, guarda: poolStore, raizesDaCarteira: () => raizes, ...relaysTeste,
    async novosEnderecos(count, min) {
      const free = livresNoArquivo().slice(0, count);
      if (free.length < Math.max(20, min)) throw enderecosInsuficientes();
      return free.map(hex => ({ tipo: 1, addr: addresses.get(hex) }));
    },
  });
  await pool.iniciar();

  const threads = usarGpu ? 0 : requestedThreads ?? Math.min(16, maxThreads);
  let template = null;
  let updating = false;
  let submitting = false;
  let nonce = randomBytes(8).readBigUInt64BE();
  let hashes = 0;
  let pausada = false;
  const avisarEnderecos = notificarEnderecos(log);
  function conferirEnderecos() {
    if (statusEnderecos?.tip !== chain.tipHex || statusEnderecos?.raiz !== pool.raizHex) {
      const ativos = new Set(pool.enderecosAtuais().map(({ addr }) => toHex(addr)));
      const indice = pool.pagamentos();
      const pagos = new Map();
      for (const hex of new Set([...addresses.keys(), ...reservados])) {
        const altura = indice.get('01' + hex);
        if (altura !== undefined) pagos.set(hex, { altura, conta: ativos.has(hex) || !reservados.has(hex) });
      }
      // Uma raiz recebe milhares de vezes: cada recebimento recente aparece, não só o primeiro.
      const usando = pool.usandoRaizes;
      let livres = usando ? 0 : pool.livres();
      for (const r of raizes) {
        for (const [n, altura] of pool.recebimentos(r)) pagos.set(toHex(r.addr) + ':' + n, { altura, conta: usando });
        if (usando) livres += inicioFilaCoinbase(r.tipo) - pool.chavesGastas(r);
      }
      statusEnderecos = {
        tip: chain.tipHex, raiz: pool.raizHex, pagos, reserva: pool.reservaCauda(),
        restantes: livres + livresNoArquivo().length, unidade: usando ? 'recebimentos' : 'endereços',
      };
    }
    avisarEnderecos({ ...statusEnderecos, pausada });
    return (statusEnderecos.unidade === 'recebimentos' ? 'Recebimentos' : 'Endereços') + ' restantes: ' + statusEnderecos.restantes;
  }
  log((usarGpu ? 'Placa de vídeo NVIDIA' : threads + ' tarefas de CPU') + ' · ' + addresses.size + ' endereços carregados' + (raizes.length ? ' · ' + raizes.length + ' endereços fixos' : ''));
  log(conferirEnderecos());

  // Placa de vídeo: o motor só procura o nonce. Cada resultado volta para cá e é conferido com o
  // Argon2id oficial e comparado byte a byte com o trabalho enviado antes de ir para a pool.
  let trabalhoGpu = null, seqGpu = 0, motor = null;
  if (usarGpu) {
    motor = new MotorGpu(motorGpu, {
      gpus, lanes, log,
      onAchou: (id, header) => { void entregarGpu(id, header); },
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.prependOnceListener(signal, () => motor.parar());
  }
  function enviarTrabalhoGpu() {
    if (!motor) return;
    const current = template;
    if (!current || submitting) { if (trabalhoGpu) { trabalhoGpu = null; motor.ocioso(); } return; }
    if (trabalhoGpu?.template === current) return;
    trabalhoGpu = { id: String(++seqGpu), template: current };
    const header = new Uint8Array(current.candidate.cabecalho);
    motor.trabalho(trabalhoGpu.id, header, targetBytes(current.candidate.alvoParte));
  }
  async function entregarGpu(id, header) {
    const job = trabalhoGpu;
    if (!job || job.id !== id || template !== job.template || submitting) return;
    const { candidate } = job.template;
    const conf = await conferirResultado(new Uint8Array(candidate.cabecalho), header, candidate.alvoParte, nativeHash, hashMeetsTarget);
    if (!conf.ok) { log('Resultado da placa ignorado: ' + conf.motivo + '.'); return; }
    const { hash } = conf;
    if (template !== job.template || submitting) return;
    submitting = true;
    template = null;
    trabalhoGpu = null;
    motor.ocioso();
    try {
      const result = await pool.entregar(candidate, header, hash);
      if (result.parte) log('Parte validada · aguardando confirmação do relay.');
      else if (result.motivo !== PAUSA_ENDERECOS) log('Parte recusada · ' + result.motivo);
      if (result.bloco) log('Bloco encontrado pela pool #' + candidate.altura);
    } finally { submitting = false; }
    await refresh();
  }

  async function refresh() {
    if (updating || submitting) return;
    void recoverStalledHistory();
    conferirEnderecos();
    if (!ready() || !pool.pronta || !pool.relay.conectado) {
      template = null;
      enviarTrabalhoGpu();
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
      pausada = false;
      template = { candidate, tip, partTip, at: Date.now() };
    } catch (error) {
      pausada = error.message === PAUSA_ENDERECOS;
      if (!pausada) status(error.message);
    } finally {
      conferirEnderecos();
      updating = false;
      enviarTrabalhoGpu();
    }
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
        else if (result.motivo !== PAUSA_ENDERECOS) log('Parte recusada · ' + result.motivo);
        if (result.bloco) log('Bloco encontrado pela pool #' + candidate.altura);
      } finally { submitting = false; }
      await refresh();
    }
  }

  setInterval(() => { void refresh(); }, 750);
  void conferirVersao();
  setInterval(() => { void conferirVersao(); }, 30 * 60_000).unref();
  let sample = { at: Date.now(), hashes: 0 };
  setInterval(() => {
    const now = Date.now();
    const rate = motor ? Math.round(motor.total) : Math.round((hashes - sample.hashes) * 1000 / (now - sample.at));
    sample = { at: now, hashes };
    const pendentes = pool.relay.pendentes.size;
    const detalhe = pendentes ? ' · ' + pendentes + ' aguardando o relay'
      : rate > 0 && pool.relay.confirmadas === 0 ? ' · buscando a primeira parte' : '';
    const line = rate.toLocaleString('pt-BR') + ' H/s · bloco #' + chain.height + ' · ' + pool.relay.confirmadas + ' partes confirmadas pelo relay';
    log(line + detalhe);
    log(conferirEnderecos());
  }, 15_000);
  await refresh();
  if (usarGpu) await new Promise(() => {}); // a placa trabalha pelo motor; os temporizadores mantêm o processo
  await Promise.all(Array.from({ length: threads }, () => worker()));
}

try {
  if (args.includes('--listar-gpus')) process.exit(rodarComando(motorGpu, ['--list'], 'all'));
  if (args.includes('--testar-gpu')) process.exit(rodarComando(motorGpu, ['--test', ...(lanes ? ['--lanes', String(lanes)] : [])], gpus));
  if (args.includes('--medir-gpu')) process.exit(rodarComando(motorGpu, ['--bench', String(Number(valorDe('--medir-gpu', 60)) || 60)], gpus));
  await verifyHash();
  if (usarGpu && !checking) for (const placa of conferirPlacas(motorGpu, gpus)) log(placa.replace(/^GPU /, 'Placa '));
  const lidos = await readAddresses();
  if (checking) {
    await loadBootstrap(await new Chain().init());
    log('Argon2id conferido · ' + lidos.enderecos.size + ' endereços válidos' + (lidos.raizes.length ? ' · ' + lidos.raizes.length + ' endereços fixos' : ''));
  } else await mine(lidos);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
