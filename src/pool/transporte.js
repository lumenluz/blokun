// Pool Blokun — transporte das partes e listas pelo relay próprio (Nostr kinds 4749 e 4750).
// Funciona no navegador e no Node 22 (WebSocket nativo). Quem decide tudo é a CadeiaDePartes local:
// o relay só guarda e repassa.

import { toHex, toBase64, fromBase64 } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { makeEvent } from '../transport/nostr.js';

export const KIND_PARTE = 4749;
export const KIND_LISTA = 4750;
export const POOL_RELAYS = ['wss://relay2.blokun.org'];
const HISTORICO_S = 8 * 3600;   // um pouco mais que a janela de 6 h
const PAGINA = 1000;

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
  }

  get conectado() { return [...this.conns.values()].some((c) => c.ws.readyState === 1); }

  start() {
    this.rodando = true;
    for (const url of this.relays) this._conectar(url, 0);
  }

  stop() {
    this.rodando = false;
    for (const c of this.conns.values()) try { c.ws.close(); } catch { /* já fechada */ }
    this.conns.clear();
  }

  _conectar(url, tentativa) {
    if (!this.rodando) return;
    let ws;
    try { ws = new this.WS(url); } catch { return this._denovo(url, tentativa); }
    const c = { ws, url, hist: [], listas: [] };
    this.conns.set(url, c);
    ws.onopen = () => {
      tentativa = 0;
      c.desde = Math.floor(Date.now() / 1000) - HISTORICO_S;
      this._pedirHistorico(c);
      for (const ev of this.fila.splice(0)) this._enviar(ev);
      this.aoMudar();
    };
    ws.onmessage = (m) => { void this._mensagem(c, m.data); };
    ws.onclose = () => { this.conns.delete(url); this.aoMudar(); this._denovo(url, tentativa + 1); };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  }

  _denovo(url, tentativa) {
    if (!this.rodando) return;
    setTimeout(() => this._conectar(url, tentativa), Math.min(60_000, 2000 * 2 ** tentativa));
  }

  _pedirHistorico(c, ate) {
    const f = { kinds: [KIND_PARTE], '#t': [this.tag], since: c.desde, limit: PAGINA };
    if (ate) f.until = ate;
    c.ws.send(JSON.stringify(['REQ', 'hist', f]));
    if (!ate) c.ws.send(JSON.stringify(['REQ', 'listas', { kinds: [KIND_LISTA], '#t': [this.tag], limit: 1000 }]));
  }

  async _mensagem(c, data) {
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [tipo, sub, ev] = msg;
    if (tipo === 'EVENT' && ev && typeof ev.content === 'string') {
      if (sub === 'hist' && !c.histFeito) return void c.hist.push(ev);
      if (sub === 'listas' && !c.listasFeito) return void c.listas.push(ev);
      return this._aplicar([ev]); // ao vivo (ou chegando atrasado por uma assinatura antiga)
    }
    if (tipo === 'OK' && msg[2] === false) { this.recusadas = (this.recusadas || 0) + 1; this.ultimaRecusa = msg[3]; if (globalThis.process?.env?.BLOKUN_POOL_DEBUG) console.log('[pool] relay recusou:', msg[3]); }
    if (tipo === 'EOSE' && sub === 'listas') {
      c.listasFeito = true;
      c.ws.send(JSON.stringify(['CLOSE', 'listas'])); // senão o relay continua mandando listas novas por aqui
      await this._aplicar(c.listas.splice(0));
      return;
    }
    if (tipo === 'EOSE' && sub === 'hist') {
      // paginação: o relay devolve as mais novas primeiro, no máximo 1000 por vez
      const n = c.hist.length;
      const lote = c.hist.slice(c.loteAnterior || 0);
      c.loteAnterior = n;
      if (lote.length >= PAGINA) {
        const maisVelha = Math.min(...lote.map((e) => e.created_at));
        return this._pedirHistorico(c, maisVelha);
      }
      // aplica em ordem de altura (quase nada vira órfã), depois passa a ouvir ao vivo
      c.histFeito = true;
      c.ws.send(JSON.stringify(['CLOSE', 'hist']));
      const todas = c.hist.splice(0);
      c.loteAnterior = 0;
      todas.sort((a, b) => Number(tagDe(a, 'h')) - Number(tagDe(b, 'h')));
      await this._aplicar(todas);
      c.ws.send(JSON.stringify(['REQ', 'vivo', { kinds: [KIND_PARTE, KIND_LISTA], '#t': [this.tag], since: Math.floor(Date.now() / 1000) - 120 }]));
      this.pronto = true;
      this.aoMudar();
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
    this._enviar(await makeEvent(this.sk, KIND_PARTE, [['t', this.tag], ['x', hex], ['h', String(altura)]], toBase64(bytes)));
  }
}

function tagDe(ev, k) { return ev.tags?.find((t) => Array.isArray(t) && t[0] === k)?.[1]; }
