import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBlockRecords } from '../miner/chain-bootstrap.mjs';
import { makeEvent } from '../src/transport/nostr.js';
import { headerHash, HEADER_BYTES } from '../src/core/block.js';
import { toBase64, toHex } from '../src/core/bytes.js';

const clients = Number(process.argv[2] ?? 1000);
assert.ok(Number.isSafeInteger(clients) && clients > 0, 'Informe um número inteiro positivo de clientes.');
const network = 'blokun-sim-carga';
const folder = await mkdtemp(join(tmpdir(), 'blokun-carga-'));
const sockets = new Set();
let relay;

async function startRelay() {
  const child = spawn(process.execPath, ['--no-warnings', 'relay/server.mjs'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DB: join(folder, 'relay.db'), UPSTREAM: '', NET_TAG: network, POOL: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  relay = child;
  const timer = AbortSignal.timeout(15_000);
  await once(child, 'spawn', { signal: timer });
  const [line] = await once(child.stdout, 'data', { signal: timer });
  const port = String(line).match(/Blokun relay em 127\.0\.0\.1:(\d+)/)?.[1];
  assert.ok(port, 'O relay isolado deve informar sua porta.');
  return port;
}

async function stopRelay() {
  const child = relay;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(10_000) });
  child.kill('SIGKILL');
  await exited;
}

function connect(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.add(socket);
  socket.addEventListener('close', () => sockets.delete(socket), { once: true });
  return socket;
}

function exchange(socket, frame, receive) {
  return new Promise((resolve, reject) => {
    const lifecycle = new AbortController();
    const finish = (fn, value) => { clearTimeout(timer); lifecycle.abort(); fn(value); };
    const timer = setTimeout(() => finish(reject, new Error('Resposta do relay excedeu 30 segundos.')), 30_000);
    const options = { signal: lifecycle.signal };
    const disconnected = () => finish(reject, new Error('Conexão interrompida durante a consulta.'));
    socket.addEventListener('close', disconnected, options);
    socket.addEventListener('error', disconnected, options);
    socket.addEventListener('message', ({ data }) => {
      try {
        const value = receive(JSON.parse(data));
        if (value !== undefined) finish(resolve, value);
      } catch (error) { finish(reject, error); }
    }, options);
    const send = () => {
      try { socket.send(JSON.stringify(frame)); } catch (error) { finish(reject, error); }
    };
    if (socket.readyState === WebSocket.OPEN) send();
    else socket.addEventListener('open', send, { ...options, once: true });
  });
}

async function seed(port) {
  const source = await readFile(new URL('../miner/cadeia-inicial.bin', import.meta.url));
  const { records } = readBlockRecords(source, 262_144);
  const signedBlocks = [];
  const key = new Uint8Array(32).fill(17);
  const sender = connect(port);
  const library = await readFile(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
  globalThis.nobleSchnorr = new Function(`${library}; return nobleSchnorr;`)();
  for (const { height, bytes } of records.slice(0, 24)) {
    const hash = toHex(await headerHash(bytes.subarray(0, HEADER_BYTES)));
    const tags = [['t', network], ['h', String(height)], ['x', hash]];
    const event = await makeEvent(key, 4747, tags, toBase64(bytes));
    await exchange(sender, ['EVENT', event], ([type, id, ok, reason]) => {
      if (type !== 'OK' || id !== event.id) return;
      assert.equal(ok, true, reason);
      return ok;
    });
    signedBlocks.push(event);
  }
  const disconnected = once(sender, 'close', { signal: AbortSignal.timeout(5000) });
  sender.close();
  await disconnected;
  assert.equal(signedBlocks.length, 24);
  return signedBlocks;
}

async function wave(port, blocks, scenario) {
  const expected = new Map(blocks.map(block => [block.id, block.content]));
  const start = performance.now();
  const times = await Promise.all(Array.from({ length: clients }, () => {
    const remaining = new Map(expected);
    const filter = { kinds: [4747], '#t': [network], limit: expected.size };
    return exchange(connect(port), ['REQ', 'sync', filter], ([type, subscription, event]) => {
      if (subscription !== 'sync') return;
      if (type === 'EVENT') {
        assert.equal(event.content, remaining.get(event.id), 'histórico divergente ou repetido');
        remaining.delete(event.id);
      }
      if (type === 'EOSE') {
        assert.equal(remaining.size, 0, 'histórico incompleto');
        return performance.now() - start;
      }
    });
  }));
  times.sort((a, b) => a - b);
  const response = await fetch(`http://127.0.0.1:${port}/saude`, { signal: AbortSignal.timeout(5000) });
  const health = await response.json();
  assert.equal(health.rede, network);
  assert.equal(health.conexoes, clients);
  assert.equal(health.blocos, blocks.length);
  assert.equal(health.altura, blocks.length);
  console.log(JSON.stringify({ scenario, clients, blocks: health.blocos, p95Ms: Math.round(times[Math.ceil(clients * 0.95) - 1]), maxMs: Math.round(times.at(-1)) }));
}

try {
  const port = await startRelay();
  const blocks = await seed(port);
  await wave(port, blocks, 'conexão simultânea');
  const disconnections = Promise.all([...sockets].map(socket => once(socket, 'close', { signal: AbortSignal.timeout(10_000) })));
  await stopRelay();
  await disconnections;
  await wave(await startRelay(), blocks, 'queda do processo e reconexão com o mesmo banco');
} finally {
  for (const socket of sockets) socket.close();
  await stopRelay();
  await rm(folder, { recursive: true, force: true });
}
