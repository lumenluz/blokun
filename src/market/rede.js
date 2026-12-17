// Blokun — mercado P2P: leitura e publicação das ofertas em relays Nostr públicos.
// Os relays só guardam e repassam. Cada evento é conferido aqui (id e assinatura Schnorr) antes de
// virar oferta na tela. Publicar exige a chave Nostr deste aparelho (a mesma do transporte).

import { toHex, fromHex, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { makeEvent } from '../transport/nostr.js';
import { KIND_OFERTA, TAG_MERCADO, VALIDADE_S, etiquetas, lerEvento, consolidar } from './ofertas.js';

// Relays públicos testados no GitHub Actions (tools/mercado-relays.mjs): basta um responder para o mercado funcionar.
export const RELAYS_MERCADO = Object.freeze(['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.snort.social', 'wss://nostr.mom']);

/** id e assinatura conferidos como manda o NIP-01. */
export async function eventoValido(ev) {
  try {
    if (!/^[0-9a-f]{64}$/.test(ev?.id) || !/^[0-9a-f]{64}$/.test(ev?.pubkey) || !/^[0-9a-f]{128}$/.test(ev?.sig)) return false;
    const serial = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
    const id = await sha256(textEncoder.encode(serial));
    if (toHex(id) !== ev.id) return false;
    return globalThis.nobleSchnorr.schnorr.verify(fromHex(ev.sig), id, fromHex(ev.pubkey));
  } catch { return false; }
}

export function pubkeyDe(sk) { return toHex(globalThis.nobleSchnorr.schnorr.getPublicKey(sk)); }

function conectar(WS, url, onOpen, onMsg, onFim, ms, tentativas = 2) {
  let ws = null, acabou = false, abriu = false;
  const inicio = Date.now();
  const fim = () => {
    if (acabou) return;
    acabou = true; clearTimeout(timer);
    try { ws?.close(); } catch { /* já fechou */ }
    // A conexão caiu antes de abrir (falha passageira do relay): tenta mais uma vez, dentro do mesmo prazo.
    const resta = ms - (Date.now() - inicio);
    if (!abriu && tentativas > 1 && resta > 2500) { setTimeout(() => conectar(WS, url, onOpen, onMsg, onFim, resta - 800, tentativas - 1), 800); return; }
    onFim();
  };
  const timer = setTimeout(() => { abriu = true; fim(); }, ms); // tempo esgotado não se repete
  try { ws = new WS(url); } catch { fim(); return fim; }
  ws.onopen = () => { abriu = true; if (!acabou) onOpen(ws); };
  ws.onmessage = (m) => { if (acabou) return; let d; try { d = JSON.parse(m.data); } catch { return; } if (Array.isArray(d)) onMsg(d, fim); };
  ws.onerror = fim;
  ws.onclose = fim;
  return fim;
}

/**
 * Lê as ofertas dos relays. Resolve quando todos responderam (EOSE) ou no tempo limite.
 * @returns {Promise<{ ofertas: object[], relaysOk: number }>}
 */
export function buscarOfertas({ relays = RELAYS_MERCADO, WS = globalThis.WebSocket, ms = 9000, agora = () => Math.floor(Date.now() / 1000) } = {}) {
  return new Promise((resolve) => {
    const eventos = new Map();
    let pendentes = relays.length, ok = 0;
    if (!pendentes) { resolve({ ofertas: [], relaysOk: 0 }); return; }
    const terminou = async () => {
      if (--pendentes) return;
      const t0 = agora();
      const lidas = [];
      // Um relay pode mandar uma cópia adulterada com o mesmo id: vale a primeira cópia que confere.
      for (const copias of eventos.values()) {
        for (const ev of copias) if (await eventoValido(ev)) { lidas.push(lerEvento(ev, t0)); break; }
      }
      resolve({ ofertas: consolidar(lidas), relaysOk: ok });
    };
    for (const url of relays) {
      let respondeu = false;
      const vistos = new Set(); // uma cópia de cada evento por relay: um relay não abafa os outros
      conectar(WS, url,
        (ws) => ws.send(JSON.stringify(['REQ', 'mercado', { kinds: [KIND_OFERTA], '#t': [TAG_MERCADO], since: agora() - VALIDADE_S - 60, limit: 500 }])),
        (d, fim) => {
          if (d[0] === 'EVENT' && d[1] === 'mercado' && d[2] && typeof d[2].id === 'string' && vistos.size < 600) {
            if (!vistos.has(d[2].id)) {
              vistos.add(d[2].id);
              const copias = eventos.get(d[2].id) ?? [];
              copias.push(d[2]);
              eventos.set(d[2].id, copias);
            }
          }
          if (d[0] === 'EOSE' && d[1] === 'mercado') { if (!respondeu) { respondeu = true; ok++; } fim(); }
          if (d[0] === 'CLOSED' && d[1] === 'mercado') fim(); // relay recusou a busca: não conta como resposta
        },
        () => { void terminou(); }, ms);
    }
  });
}

/** Publica um evento já assinado. Resolve com quantos relays confirmaram (OK verdadeiro). */
export function publicarEvento(ev, { relays = RELAYS_MERCADO, WS = globalThis.WebSocket, ms = 10_000 } = {}) {
  return new Promise((resolve) => {
    let pendentes = relays.length, aceitos = 0;
    const motivos = [];
    const terminou = () => { if (!--pendentes) resolve({ aceitos, motivos }); };
    for (const url of relays) {
      let contou = false;
      conectar(WS, url,
        (ws) => ws.send(JSON.stringify(['EVENT', ev])),
        (d, fim) => {
          if (d[0] === 'OK' && d[1] === ev.id) {
            if (d[2] === true || String(d[3] || '').startsWith('duplicate')) { if (!contou) { contou = true; aceitos++; } } else motivos.push(`${url}: ${d[3] || 'recusado'}`);
            fim();
          }
        },
        terminou, ms);
    }
  });
}

export function novoId() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(b, (x) => (x % 36).toString(36)).join('') + Date.now().toString(36).slice(-4);
}

/** Assina e publica uma oferta. */
export async function publicarOferta(sk, oferta, opcoes = {}) {
  const agora = Math.floor(Date.now() / 1000);
  const id = opcoes.id ?? novoId();
  const ev = await makeEvent(sk, KIND_OFERTA, etiquetas(id, oferta.lado, agora), JSON.stringify(oferta), agora);
  const r = await publicarEvento(ev, opcoes);
  return { ...r, id, evento: ev };
}

/** Substitui a oferta por um aviso de cancelamento (mesmo identificador). */
export async function cancelarOferta(sk, id, lado, opcoes = {}) {
  const agora = Math.floor(Date.now() / 1000);
  const ev = await makeEvent(sk, KIND_OFERTA, etiquetas(id, lado, agora), JSON.stringify({ v: 1, status: 'cancelada' }), agora);
  return publicarEvento(ev, opcoes);
}
