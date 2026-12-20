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
{
  // Socket que nunca termina de fechar (fica em "fechando" e o onclose não vem): rede parada ou máquina
  // carregada. A primeira conexão tem a inscrição ao vivo recusada; a pool precisa abrir outra sozinha,
  // sem esperar o onclose, e voltar a ficar pronta.
  const sockets = [];
  const chain = { ponta: null, nOrfas: 0, zona: 1, async adicionarLista() {}, async adicionar() { return { status: 'órfã' }; }, async ancorar() { return 0; } };
  class StuckWebSocket {
    constructor() {
      this.n = sockets.push(this);
      this.readyState = 0;
      queueMicrotask(() => { this.readyState = 1; this.onopen?.(); });
    }
    emit(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    send(data) {
      const [operation, id] = JSON.parse(data);
      if (operation !== 'REQ') return;
      queueMicrotask(() => {
        if (id === 'vivo') { this.emit(this.n === 1 ? ['CLOSED', id, 'recusada'] : ['EOSE', id]); return; }
        this.emit(['EOSE', id]);
      });
    }
    close() { this.readyState = 2; /* nunca chega a 3, nunca chama onclose */ }
  }
  const relay = new PoolRelay({ cadeia: chain, sk: new Uint8Array(32), tag: 'teste', relays: ['wss://pool-teste'], WebSocketImpl: StuckWebSocket });
  relay._denovo = (url, tentativa) => setTimeout(() => relay._conectar(url, tentativa), 10);
  relay.start();
  try {
    await eventually(() => sockets.length >= 2 && relay.pronto);
    assert.equal(sockets[0].readyState, 2, 'a primeira conexão ficou presa em "fechando"');
    assert.equal(relay.conns.size, 1, 'só a conexão nova está na lista');
  } finally { relay.stop(); }
}
{
  const [preferido, reserva] = ['wss://pool-preferida', 'wss://pool-reserva'];
  const consultas = [];
  const sockets = new Map();
  let preferidoOffline = false;
  let liberarHistorico;
  const historicoDisponivel = new Promise(resolve => { liberarHistorico = resolve; });
  class RelayComAtraso {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      sockets.set(url, this);
      queueMicrotask(() => {
        if (preferidoOffline && url === preferido) { this.onerror?.(); return; }
        this.readyState = 1;
        this.onopen?.();
      });
    }
    send(data) {
      const [tipo, id] = JSON.parse(data);
      if (tipo !== 'REQ') return;
      consultas.push([this.url, id]);
      const responder = () => this.onmessage?.({ data: JSON.stringify(['EOSE', id]) });
      if (this.url === preferido && id !== 'vivo') void historicoDisponivel.then(responder);
      else queueMicrotask(responder);
    }
    close() {
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.());
    }
  }
  const cadeia = { ponta: null, nOrfas: 0, async adicionarLista() {}, async ancorar() {} };
  const abrir = () => new PoolRelay({
    cadeia, tag: 'teste', relays: [preferido, reserva], WebSocketImpl: RelayComAtraso, priorizarHistorico: true,
  });
  const relay = abrir();
  relay._denovo = () => {};
  relay.start();
  try {
    await eventually(() => consultas.some(([url]) => url === preferido));
    await wait(25);
    assert.ok(consultas.every(([url]) => url === preferido), 'histórico secundário aguarda a origem preferida');
    assert.equal(relay.pronto, false);

    liberarHistorico();
    await eventually(() => consultas.some(([url, id]) => url === reserva && id === 'vivo'));
    assert.ok(consultas.every(([url, id]) => url === preferido || id === 'vivo'), 'reserva acompanha ao vivo sem reler o histórico');
    assert.equal(relay.pronto, true);

    sockets.get(preferido).close();
    await eventually(() => relay.conns.get(reserva)?.sincronizada);
    assert.ok(consultas.some(([url, id]) => url === reserva && id !== 'vivo'), 'reserva baixa o histórico ao assumir');
  } finally { relay.stop(); }

  preferidoOffline = true;
  consultas.length = 0;
  const comFalhaInicial = abrir();
  comFalhaInicial._denovo = () => {};
  comFalhaInicial.start();
  try {
    await eventually(() => comFalhaInicial.pronto);
    assert.ok(consultas.some(([url, id]) => url === reserva && id !== 'vivo'), 'o reserva assume se o preferido nem abrir');
  } finally { comFalhaInicial.stop(); }
}
console.log('Pool: paginação, atualização ao vivo, recuperação de conexão e prioridade do histórico passaram.');
