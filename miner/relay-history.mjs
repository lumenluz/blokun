import { decodeBlock, headerHash, HEADER_BYTES } from '../src/core/block.js';
import { bytesEqual, toHex } from '../src/core/bytes.js';
import { KIND_BLOCK } from '../src/transport/nostr.js';

const PAGE = 500;

/** Assinaturas de quem publicou não definem a cadeia. Cada bloco passa pelo consenso. */
export async function applyRelayHistory(chain, events) {
  const blocks = new Map();
  for (const event of events) {
    if (event?.kind !== KIND_BLOCK || typeof event.content !== 'string'
      || event.content.length > Math.ceil(chain.net.maxBlockBytes / 3) * 4
      || !Array.isArray(event.tags) || !event.tags.some(tag => tag?.[0] === 't' && tag[1] === chain.net.id)) continue;
    const bytes = Uint8Array.from(Buffer.from(event.content, 'base64'));
    try {
      const hash = toHex(await headerHash(bytes.subarray(0, HEADER_BYTES)));
      if (blocks.has(hash) || chain.entries.has(hash)
        || !event.tags.some(tag => tag?.[0] === 'x' && tag[1] === hash)) continue;
      const height = decodeBlock(bytes).txs[0]?.tx?.coinbase?.height;
      if (!Number.isSafeInteger(height) || height < 1) continue;
      blocks.set(hash, { height, bytes });
    } catch { /* só considera blocos bem formados */ }
  }
  const ordered = [...blocks.values()].sort((left, right) => left.height - right.height);
  for (const { bytes } of ordered) await chain.addBlock(bytes, { quiet: true });
  return chain.height;
}

export async function conferirCachePublico(chain, url, hashes, ler = readRelayHistory) {
  if (!hashes.length) return [];
  const procurados = new Set(hashes);
  const eventos = await ler(url, chain.net.id, undefined, hashes);
  const vistos = new Set();
  for (const evento of eventos) {
    if (evento?.kind !== KIND_BLOCK || !Array.isArray(evento.tags)
      || !evento.tags.some(tag => tag?.[0] === 't' && tag[1] === chain.net.id)
      || typeof evento.content !== 'string' || evento.content.length > Math.ceil(chain.net.maxBlockBytes / 3) * 4) continue;
    const hash = evento.tags.find(tag => tag?.[0] === 'x')?.[1];
    const entrada = procurados.has(hash) && chain.entries.get(hash);
    if (entrada?.status === 'valid' && bytesEqual(Buffer.from(evento.content, 'base64'), entrada.bytes)) vistos.add(hash);
  }
  return [...vistos];
}

/** Leia o histórico público em páginas antes de aplicar blocos fora de ordem. */
export async function readRelayHistory(url, netId, since, hashes) {
  const socket = new WebSocket(url);
  let request = null;
  const blockEvents = new Map();
  const opened = new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('Falhou a conexão com o relay de histórico.'));
    socket.onclose = () => reject(new Error('O relay fechou a consulta de histórico.'));
  });
  socket.onmessage = message => {
    let frame;
    try { frame = JSON.parse(message.data); } catch { return; }
    if (!request || frame[1] !== request.id) return;
    if (frame[0] === 'EVENT' && frame[2]?.id) request.events.push(frame[2]);
    if (frame[0] === 'EOSE') request.resolve(request.events);
    if (frame[0] === 'CLOSED') request.reject(new Error('O relay encerrou a consulta de histórico.'));
  };
  const timeout = (promise, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('O relay não respondeu à consulta de histórico.')), ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });

  try {
    await timeout(opened, 7000);
    let until;
    for (let index = 0; index < 30; index++) {
      const id = 'history-' + index;
      const filter = { kinds: [KIND_BLOCK], '#t': [netId], limit: PAGE };
      if (since !== undefined) filter.since = since;
      if (hashes) filter['#x'] = hashes;
      if (until !== undefined) filter.until = until;
      const pending = new Promise((resolve, reject) => { request = { id, resolve, reject, events: [] }; });
      socket.send(JSON.stringify(['REQ', id, filter]));
      const events = await timeout(pending, 10_000);
      request = null;
      socket.send(JSON.stringify(['CLOSE', id]));
      let oldest = Infinity;
      for (const event of events) {
        if (!Number.isSafeInteger(event.created_at)) continue;
        oldest = Math.min(oldest, event.created_at);
        blockEvents.set(event.id, event);
      }
      if (hashes || events.length < PAGE || !Number.isFinite(oldest)) break;
      until = until === oldest ? oldest - 1 : oldest;
    }
    return [...blockEvents.values()];
  } finally {
    socket.close();
  }
}
