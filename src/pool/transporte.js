// Pool Blokun — transporte das partes e listas pelo relay próprio (Nostr kinds 4749 e 4750).
// Funciona no navegador e no Node 22 (WebSocket nativo). Quem decide tudo é a CadeiaDePartes local:
// o relay só guarda e repassa.

import { toHex, toBase64, fromBase64 } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { makeEvent } from '../transport/nostr.js';

export const KIND_PARTE = 4749;
export const KIND_LISTA = 4750;
export const POOL_RELAYS = ['wss://relay2.blokun.org'];
const PAGINA = 1000;
// Partes a baixar ao entrar: o dobro da zona de âncora (janela de 720 + ajuste + folga), por quantidade e não por tempo.
const HISTORICO_PARTES = 1600;

export class PoolRelay {
  /**
   * @param {object} o
   * @param {import('./cadeia-partes.js').CadeiaDePartes} o.cadeia
   * @param {Uint8Array} o.sk         chave Nostr (só assina o envelope; não tem relação com as moedas)
   * @param {string} o.tag            rede (ex.: 'blokun-1')
   */
  constructor({ cadeia, sk, tag, relays = POOL_RELAYS, WebSocketImpl = globalThis.WebSocket, aoMudar = () => {} }) {
    Object.assign(this, { cadeia, sk, tag, relays, WS: WebSocketImpl, aoMudar });
    this.conns = new Map();
    this.fila = [];                 // eventos esperando conexão
    this.pronto = false;            // histórico carregado
    this.recebidas = 0;
    this.rodando = false;
    this.pendentes = new Map(); // partes minhas esperando o "guardei" do relay: id → { ev, tentativas, em }
    this.confirmadas = 0;
    this.recusadas = 0;
  }

  get conectado() { return [...this.conns.values()].some((c) => c.ws.readyState === 1); }

  start() {
    this.rodando = true;
    // reenvia o que o relay não confirmou (queda de conexão, relay reiniciando)
    this.timerReenvio = setInterval(() => {
      const agora = Date.now();
      for (const [id, p] of this.pendentes) {
        if (agora - p.em < 15_000) continue;
        if (p.tentativas >= 8) { this.pendentes.delete(id); continue; }
        p.tentativas++; p.em = agora; this._enviar(p.ev);
      }
    }, 5000);
    for (const url of this.relays) this._conectar(url, 0);
  }

  stop() {
    this.rodando = false;
    clearInterval(this.timerReenvio);
    for (const c of this.conns.values()) try { c.ws.close(); } catch { /* já fechada */ }
    this.conns.clear();
  }

  _conectar(url, tentativa) {
    if (!this.rodando) return;
    let ws;
    try { ws = new this.WS(url); } catch { return this._denovo(url, tentativa); }
    const c = { ws, url, pedidos: new Map(), fila: Promise.resolve() };
    this.conns.set(url, c);
    ws.onopen = () => {
      tentativa = 0;
      for (const ev of this.fila.splice(0)) this._enviar(ev);
      void this._sincronizar(c).catch(() => { try { ws.close(); } catch { /* */ } });
      this.aoMudar();
    };
    // mensagens processadas uma de cada vez, na ordem em que chegaram (auditoria A1)
    ws.onmessage = (m) => { c.fila = c.fila.then(() => this._mensagem(c, m.data)).catch(() => {}); };
    ws.onclose = () => { this.conns.delete(url); for (const p of c.pedidos.values()) p.res(p.evs); this.aoMudar(); this._denovo(url, tentativa + 1); };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  }

  _denovo(url, tentativa) {
    if (!this.rodando) return;
    setTimeout(() => this._conectar(url, tentativa), Math.min(60_000, 2000 * 2 ** tentativa));
  }

  /** Um pedido ao relay; devolve os eventos quando ele avisa que terminou (EOSE). */
  _req(c, filtro) {
    const id = 'q' + (this.seq = (this.seq || 0) + 1);
    return new Promise((res) => {
      c.pedidos.set(id, { evs: [], res });
      try { c.ws.send(JSON.stringify(['REQ', id, filtro])); } catch { res([]); }
      setTimeout(() => { const p = c.pedidos.get(id); if (p) { c.pedidos.delete(id); res(p.evs); } }, 30_000);
    });
  }

  /** Busca paginada (o relay devolve no máximo 1000 por vez, das mais novas para as mais velhas). */
  async _paginar(c, base, max) {
    const vistos = new Map();
    let ate;
    for (let pagina = 0; pagina < 200; pagina++) {
      const f = { ...base, limit: PAGINA };
      if (ate !== undefined) f.until = ate;
      const evs = await this._req(c, f);
      let novos = 0, min = Infinity;
      for (const e of evs) { min = Math.min(min, e.created_at); if (!vistos.has(e.id)) { vistos.set(e.id, e); novos++; } }
      if (evs.length < PAGINA || vistos.size >= max) break;
      // sem nada novo (muitos com o mesmo horário): pula para o segundo anterior, senão travaria
      ate = novos ? min : min - 1;
    }
    return [...vistos.values()];
  }

  /** Ao conectar: primeiro TODAS as listas, depois as partes recentes, depois ao vivo. */
  async _sincronizar(c) {
    const listas = await this._paginar(c, { kinds: [KIND_LISTA], '#t': [this.tag] }, 100_000);
    await this._aplicar(listas);
    const partes = await this._paginar(c, { kinds: [KIND_PARTE], '#t': [this.tag] }, HISTORICO_PARTES);
    this.historicoVisto = Math.max(this.historicoVisto || 0, partes.length);
    partes.sort((a, b) => Number(tagDe(a, 'h')) - Number(tagDe(b, 'h')));
    await this._aplicar(partes);
    // o relay não tem mais as partes mais antigas: parte de um ponto verificável (ver CadeiaDePartes.ancorar)
    if (this.cadeia.nOrfas > 0) await this.cadeia.ancorar();
    c.ws.send(JSON.stringify(['REQ', 'vivo', { kinds: [KIND_PARTE, KIND_LISTA], '#t': [this.tag], since: Math.floor(Date.now() / 1000) - 600 }]));
    this.pronto = true;
    this.aoMudar();
  }

  async _mensagem(c, data) {
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [tipo, sub, ev] = msg;
    const pedido = c.pedidos.get(sub);
    if (tipo === 'EVENT' && ev && typeof ev.content === 'string') {
      if (pedido) return void pedido.evs.push(ev);
      return this._aplicar([ev]); // ao vivo
    }
    if (tipo === 'EOSE' && pedido) {
      c.pedidos.delete(sub);
      try { c.ws.send(JSON.stringify(['CLOSE', sub])); } catch { /* */ }
      pedido.res(pedido.evs);
      return;
    }
    if (tipo === 'OK' && this.pendentes.has(sub)) {
      const ok = msg[2] === true || String(msg[3] || '').startsWith('duplicate');
      if (ok) { this.pendentes.delete(sub); this.confirmadas++; this.aoMudar(); }
      else if (/^(invalid|blocked)/.test(String(msg[3] || ''))) { this.pendentes.delete(sub); this.recusadas++; this.ultimaRecusa = msg[3]; this.aoMudar(); }
      // rate-limited ou erro passageiro: fica pendente e é reenviada
      if (globalThis.process?.env?.BLOKUN_POOL_DEBUG && !ok) console.log('[pool] relay respondeu:', msg[3]);
    }
  }

  async _aplicar(eventos) {
    for (const ev of eventos) {
      let bytes; try { bytes = fromBase64(ev.content); } catch { continue; }
      if (ev.kind === KIND_LISTA) await this.cadeia.adicionarLista(bytes);
      else if (ev.kind === KIND_PARTE) {
        const r = await this.cadeia.adicionar(bytes);
        if (r.status === 'aceita') this.recebidas++;
        else if (globalThis.process?.env?.BLOKUN_POOL_DEBUG) console.log('[pool] parte recebida:', r.status, r.motivo || '');
      }
    }
    if (eventos.length) this.aoMudar();
  }

  _enviar(ev) {
    let foi = false;
    for (const c of this.conns.values()) if (c.ws.readyState === 1) { try { c.ws.send(JSON.stringify(['EVENT', ev])); foi = true; } catch { /* */ } }
    if (!foi) this.fila.push(ev);
  }

  /** Publica a lista de endereços do minerador (uma vez; repetir não faz mal). */
  async publicarLista(bytes) {
    const raiz = toHex(await sha256(bytes));
    this._enviar(await makeEvent(this.sk, KIND_LISTA, [['t', this.tag], ['x', raiz]], toBase64(bytes)));
    return raiz;
  }

  /** Publica uma parte já aceita pela cadeia local. */
  async publicarParte(bytes, hex, altura) {
    const ev = await makeEvent(this.sk, KIND_PARTE, [['t', this.tag], ['x', hex], ['h', String(altura)]], toBase64(bytes));
    this.pendentes.set(ev.id, { ev, tentativas: 0, em: Date.now() });
    this._enviar(ev);
  }
}

function tagDe(ev, k) { return ev.tags?.find((t) => Array.isArray(t) && t[0] === k)?.[1]; }
