import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { PoolRelay, KIND_LISTA, KIND_PARTE } from '../src/pool/transporte.js';

function history(count) {
  return Array.from({ length: count }, (_, height) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(height);
    return {
      id: 'part-' + height,
      kind: KIND_PARTE,
      created_at: 1_800_000_000 + Math.floor(height / 3),
      tags: [['h', String(height)]],
      content: bytes.toString('base64'),
    };
  }).reverse();
}

function fixture({ count, anchorAt, closedHistory = false }) {
  const events = history(count);
  const pages = [];
  let socket;
  const parts = new Set();
  const chain = {
    ponta: null, nOrfas: 0, zona: anchorAt, ancoragens: 0, listas: 0,
    async adicionarLista() { this.listas++; },
    async adicionar(bytes) {
      assert.equal(this.listas, 1, 'carrega as listas antes das partes');
      parts.add(Buffer.from(bytes).readUInt32BE());
      this.nOrfas = parts.size;
      return { status: 'órfã' };
    },
    async ancorar() {
      this.ancoragens++;
      if (parts.size < anchorAt) return 0;
      this.ponta = { altura: Math.max(...parts) };
      this.nOrfas = 0;
      return parts.size;
    },
  };
  const list = { id: 'lista', kind: KIND_LISTA, created_at: 1_800_000_000, content: 'AQ==' };
  class LocalWebSocket {
    constructor() {
      socket = this;
      this.readyState = 0;
      queueMicrotask(() => { this.readyState = 1; this.onopen?.(); });
    }
    emit(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    send(data) {
      const [operation, id, filter] = JSON.parse(data);
      if (operation !== 'REQ') return;
      queueMicrotask(() => {
        if (id === 'vivo') { this.emit(['EOSE', id]); return; }
        if (filter.kinds.includes(KIND_LISTA)) this.emit(['EVENT', id, list]);
        else {
          pages.push(filter);
          if (closedHistory) {
            this.emit(['CLOSED', id, 'histórico temporariamente indisponível']);
            return;
          }
          const page = events.filter(event => filter.until === undefined || event.created_at <= filter.until);
          for (const event of page.slice(0, filter.limit)) this.emit(['EVENT', id, event]);
        }
        this.emit(['EOSE', id]);
      });
    }
    close() {
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.());
    }
  }
  const relay = new PoolRelay({ cadeia: chain, sk: new Uint8Array(32), tag: 'teste', relays: ['wss://pool-teste'], WebSocketImpl: LocalWebSocket });
  relay._denovo = () => {}; // a indisponibilidade é tratada pelo próprio dispositivo de teste
  relay.start();
  return { relay, pages, parts, chain, socket };
}

async function eventually(predicate) {
  const end = Date.now() + 5000;
  while (!predicate() && Date.now() < end) await wait(10);
  assert.ok(predicate(), 'transporte não chegou ao estado esperado');
}

{
  const { relay, parts, chain } = fixture({ count: 5200, anchorAt: 1000 });
  try {
    await eventually(() => relay.pronto);
    assert.equal(parts.size, 1600);
    assert.equal(chain.ancoragens, 1);
  } finally { relay.stop(); }
}
{
  const { relay, pages, parts, chain } = fixture({ count: 5200, anchorAt: 2000 });
  try {
    await eventually(() => relay.pronto);
    assert.equal(parts.size, 4800);
    assert.equal(Math.min(...parts), 400, 'o cursor não perde partes com o mesmo horário');
    assert.equal(relay.historicoVisto, 4800);
    assert.equal(chain.ponta.altura, 5199);
    assert.equal(chain.ancoragens, 2);
    assert.ok(pages.slice(1).every(page => page.until !== undefined));
  } finally { relay.stop(); }
}
{
  const { relay, parts, chain } = fixture({ count: 1700, anchorAt: 1650 });
  try {
    await eventually(() => relay.pronto);
    assert.equal(parts.size, 1700, 'consome o restante da última página antes de encerrar');
    assert.equal(chain.ponta.altura, 1699);
  } finally { relay.stop(); }
}
{
  const { relay, chain, socket } = fixture({ count: 0, anchorAt: 4 });
  try {
    await eventually(() => relay.pronto);
    for (const event of history(4).reverse()) socket.emit(['EVENT', 'vivo', event]);
    await eventually(() => Boolean(chain.ponta));
    assert.equal(chain.ponta.altura, 3);
    assert.equal(chain.ancoragens, 1);
    socket.close();
    assert.equal(relay.pronto, false);
  } finally { relay.stop(); }
}
{
  const { relay, socket } = fixture({ count: 10, anchorAt: 4, closedHistory: true });
  try {
    await eventually(() => socket.readyState === 3);
    assert.equal(relay.pronto, false);
  } finally { relay.stop(); }
}
console.log('Pool: janela inicial, janela estendida, atualização ao vivo e conexão interrompida passaram.');
