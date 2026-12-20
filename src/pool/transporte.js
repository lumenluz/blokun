// Pool Blokun — transporte das partes e listas pelo relay próprio (Nostr kinds 4749 e 4750).
// Funciona no navegador e no Node 22 (WebSocket nativo). Quem decide tudo é a CadeiaDePartes local:
// o relay só guarda e repassa.

import { toHex, toBase64, fromBase64 } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { makeEvent } from '../transport/nostr.js';

export const KIND_PARTE = 4749;
export const KIND_LISTA = 4750;
// O servidor próprio recebe as partes diretamente. O relay Cloudflare é a reserva.
export const POOL_RELAYS = ['wss://relay2.blokun.org', 'wss://relay.blokun.org'];
const PAGINA = 1000;
// Começa com aproximadamente duas zonas de âncora; busca mais apenas se faltar encadeamento.
const HISTORICO_PARTES = 1600;
const HISTORICO_MAXIMO = 4800;
const REANCORAR_INTERVALO = 10_000;
const novoCursor = () => ({ vistos: new Set(), ate: undefined, terminou: false, fila: [] });
const CACHE_EVENTOS = 6000;       // envelopes de partes recentes, para curar um relay que ficou para trás
const MAX_CURA = 3000;            // até quantas anteriores voltar para curar um relay
const CURA_INTERVALO_MS = 1700;   // ~35 partes por minuto: abaixo do limite por IP do relay (40)

/** Anterior e raiz da lista (hex), lidas da meta dentro dos bytes da parte. */
function metaDaParte(b) {
  if (b.length < 90 || b[0] !== 1) return null;
  let o = 82; const lc = (b[o] << 8) | b[o + 1]; o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr;
  if (o + 2 > b.length) return null;
  const lm = (b[o] << 8) | b[o + 1]; o += 2;
  if (lm < 74 || o + lm > b.length || b[o] !== 2) return null;
  return { anterior: toHex(b.subarray(o + 1, o + 33)), raiz: toHex(b.subarray(o + 37, o + 69)) };
}

export class PoolRelay {
  /**
   * @param {object} o
   * @param {import('./cadeia-partes.js').CadeiaDePartes} o.cadeia
   * @param {Uint8Array} o.sk         chave Nostr (só assina o envelope; não tem relação com as moedas)
   * @param {string} o.tag            rede (ex.: 'blokun-1')
   */
  constructor({ cadeia, sk, tag, relays = POOL_RELAYS, priorizarHistorico = relays === POOL_RELAYS, WebSocketImpl = globalThis.WebSocket, aoMudar = () => {} }) {
    Object.assign(this, { cadeia, sk, tag, relays, priorizarHistorico, WS: WebSocketImpl, aoMudar });
    this.conns = new Map();
    this.fila = [];                 // eventos esperando conexão
    this.recebidas = 0;
    this.rodando = false;
    this.pendentes = new Map(); // partes minhas esperando o "guardei" do relay: id → { ev, tentativas, em }
    this.confirmadas = 0;
    this.recusadas = 0;
    this.ultimaAncoragem = -Infinity;
    this.eventosPorX = new Map();   // x (hash da parte) → envelope assinado, como chegou
    this.listasPorRaiz = new Map(); // raiz → envelope da lista de endereços
    this.listasEnviadas = new Set(); // url + raiz já reenviadas a um relay
    this.minhasListas = [];
    this.minhasRecentes = new Map(); // id → envelope das últimas partes deste aparelho
  }

  _guardarEvento(ev) {
    const x = tagDe(ev, 'x');
    if (!x || this.eventosPorX.has(x)) return;
    this.eventosPorX.set(x, ev);
    if (this.eventosPorX.size > CACHE_EVENTOS) this.eventosPorX.delete(this.eventosPorX.keys().next().value);
  }

  /**
   * Um relay recusou uma parte porque não conhece a anterior (ficou para trás, ou um minerador antigo só
   * falou com o outro relay). Quem tem a cadeia descobre, perguntando ao próprio relay, quais anteriores
   * faltam lá e reenvia os envelopes originais (assinados por quem minerou), do mais antigo para o mais
   * novo, no ritmo do limite por IP. Um trabalho de cura por relay de cada vez; o relay confere tudo.
   */
  _curar(c, ev) {
    if (c.curaEmCurso) { c.curaDepois = ev; return true; } // a mais nova recusada durante a cura: cura de novo no fim
    c.curaEmCurso = true;
    void this._executarCura(c, ev).catch(() => {}).finally(() => {
      c.curaEmCurso = false;
      const prox = c.curaDepois; c.curaDepois = null;
      if (prox && this._ativa(c)) this._curar(c, prox);
    });
    return true;
  }

  async _executarCura(c, ev) {
    // anteriores conhecidas localmente, da mais nova para a mais antiga
    const cadeia = [];
    let atual = ev;
    for (let i = 0; i < MAX_CURA; i++) {
      let meta; try { meta = metaDaParte(fromBase64(atual.content)); } catch { break; }
      const pai = meta && this.eventosPorX.get(meta.anterior);
      if (!pai) break;
      cadeia.push(pai);
      atual = pai;
    }
    if (!cadeia.length || !this._ativa(c)) return;
    // pergunta ao relay quais já tem (consulta não conta no limite de envio)
    const existentes = new Set();
    let consultadas = 0;
    for (let k = 0; k < cadeia.length && this._ativa(c); k += 400) {
      const xs = cadeia.slice(k, k + 400).map((e) => tagDe(e, 'x'));
      const evs = await this._req(c, { kinds: [KIND_PARTE], '#t': [this.tag], '#x': xs, limit: xs.length });
      for (const e of evs) existentes.add(tagDe(e, 'x'));
      consultadas = k + xs.length;
      if (evs.length) break; // achou partes em comum: daqui para trás o relay já tem
    }
    const faltam = cadeia.slice(0, consultadas).filter((e) => !existentes.has(tagDe(e, 'x'))).reverse();
    // listas de endereços de quem minerou as que faltam
    const raizes = new Set();
    for (const e of faltam) { try { const m = metaDaParte(fromBase64(e.content)); if (m) raizes.add(m.raiz); } catch { /* */ } }
    const listas = [...raizes].map((r) => this.listasPorRaiz.get(r)).filter((l) => l && !this.listasEnviadas.has(c.url + tagDe(l, 'x')));
    if (listas.length) {
      const temListas = new Set((await this._req(c, { kinds: [KIND_LISTA], '#t': [this.tag], '#x': listas.map((l) => tagDe(l, 'x')), limit: listas.length })).map((e) => tagDe(e, 'x')));
      for (const l of listas) {
        this.listasEnviadas.add(c.url + tagDe(l, 'x'));
        if (temListas.has(tagDe(l, 'x')) || !this._ativa(c)) continue;
        try { c.ws.send(JSON.stringify(['EVENT', l])); } catch { return; }
        await new Promise((r) => setTimeout(r, 6500)); // limite do relay: 10 listas por minuto
      }
    }
    if (globalThis.process?.env?.BLOKUN_POOL_DEBUG) console.log('[pool] curando', c.url, ':', faltam.length, 'partes e', listas.length, 'listas');
    for (const e of faltam) {
      if (!this._ativa(c)) return;
      try { c.ws.send(JSON.stringify(['EVENT', e])); } catch { return; }
      await new Promise((r) => setTimeout(r, CURA_INTERVALO_MS));
    }
    // por fim, as partes deste aparelho que esperavam a cura
    for (const p of this.pendentes.values()) { try { c.ws.send(JSON.stringify(['EVENT', p.ev])); } catch { /* */ } }
    if (this._ativa(c)) { try { c.ws.send(JSON.stringify(['EVENT', ev])); } catch { /* */ } }
  }

  get conectado() { return [...this.conns.values()].some((c) => c.ws.readyState === 1); }
  get pronto() { return [...this.conns.values()].some(c => c.sincronizada && this._ativa(c)); }

  start() {
    if (this.rodando) return;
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
    const urls = this.priorizarHistorico ? this.relays.slice(0, 1) : this.relays;
    for (const url of urls) this._conectar(url, 0);
  }

  stop() {
    this.rodando = false;
    clearInterval(this.timerReenvio);
    for (const c of this.conns.values()) {
      clearTimeout(c.timerAbertura);
      clearTimeout(c.timerVivo);
      for (const pedido of c.pedidos.values()) pedido.falhar(new Error('Sincronização da pool encerrada.'));
      try { c.ws.close(); } catch { /* já fechada */ }
    }
    this.conns.clear();
    this.fonteHistorico = null;
    this.reservasAbertas = false;
  }

  _ativa(c) { return this.rodando && this.conns.get(c.url) === c && c.ws.readyState === 1; }

  _conectar(url, tentativa) {
    if (!this.rodando || this.conns.has(url)) return;
    let ws;
    try { ws = new this.WS(url); } catch {
      if (this.priorizarHistorico && url === this.relays[0]) this._abrirReservas();
      return this._denovo(url, tentativa);
    }
    const c = { ws, url, pedidos: new Map(), fila: Promise.resolve() };
    this.conns.set(url, c);
    if (this.priorizarHistorico) c.timerAbertura = setTimeout(() => this._derrubar(c), 15_000);
    ws.onopen = () => {
      if (!this._ativa(c)) return;
      clearTimeout(c.timerAbertura);
      tentativa = 0;
      for (const ev of this.fila.splice(0)) this._enviar(ev);
      // com mais de um relay, o que estava na fila só foi para o primeiro que abriu: as listas
      // deste aparelho vão para cada relay que conecta (repetir não faz mal, o relay ignora a cópia)
      for (const lista of this.minhasListas) { try { ws.send(JSON.stringify(['EVENT', lista])); } catch { /* */ } }
      if (this.priorizarHistorico) this._organizarHistorico();
      else void this._sincronizar(c).catch(() => this._derrubar(c));
      this.aoMudar();
    };
    // mensagens processadas uma de cada vez, na ordem em que chegaram (auditoria A1)
    ws.onmessage = (m) => { c.fila = c.fila.then(() => this._mensagem(c, m.data)).catch(() => {}); };
    c.tentativa = () => tentativa;
    ws.onclose = () => this._derrubar(c);
    ws.onerror = () => this._derrubar(c);
  }

  _abrirReservas() {
    if (this.reservasAbertas) return;
    this.reservasAbertas = true;
    for (const url of this.relays.slice(1)) this._conectar(url, 0);
  }

  // Uma conexão por vez ancora o histórico. Quando há uma fonte em dia,
  // as reservas acompanham ao vivo até precisarem assumir o histórico.
  _organizarHistorico() {
    if (this.fonteHistorico) return;
    const preferido = this.conns.get(this.relays[0]);
    const candidatos = preferido ? [preferido] : [...this.conns.values()];
    const fonte = candidatos.find(c => !c.sincronizada && this._ativa(c));
    if (fonte && (preferido || !this.pronto)) {
      this.fonteHistorico = fonte;
      if (fonte.orfasAoInscrever !== undefined) {
        clearTimeout(fonte.timerVivo);
        fonte.orfasAoInscrever = undefined;
        try { fonte.ws.send(JSON.stringify(['CLOSE', 'vivo'])); } catch { /* a consulta histórica tenta novamente */ }
      }
      void this._sincronizar(fonte).catch(() => this._derrubar(fonte));
      return;
    }
    if (!this.pronto) return;
    this._abrirReservas();
    for (const c of this.conns.values()) {
      if (this._ativa(c) && c.orfasAoInscrever === undefined) this._inscreverAoVivo(c, false);
    }
  }

  /**
   * Encerra uma conexão sem depender do evento de fechamento do WebSocket. Antes, ao fechar uma conexão
   * (prazo da inscrição ao vivo, consulta sem resposta, erro), a reconexão só vinha no onclose; se o socket
   * ficasse preso em "fechando" (rede parada, máquina carregada), a pool nunca voltava a sincronizar e o
   * minerador ficava parado. Agora a conexão sai da lista na hora e a nova tentativa é agendada aqui.
   */
  _derrubar(c) {
    if (this.conns.get(c.url) !== c) return; // já tratada
    clearTimeout(c.timerAbertura);
    clearTimeout(c.timerVivo);
    this.conns.delete(c.url);
    c.sincronizada = false;
    for (const pedido of c.pedidos.values()) pedido.falhar(new Error('O relay da pool desconectou.'));
    try { c.ws.close(); } catch { /* já fechada */ }
    if (this.priorizarHistorico) {
      if (this.fonteHistorico === c) this.fonteHistorico = null;
      if (c.url === this.relays[0]) this._abrirReservas();
      this._organizarHistorico();
    }
    this.aoMudar();
    this._denovo(c.url, (c.tentativa?.() ?? 0) + 1);
  }

  _denovo(url, tentativa) {
    if (!this.rodando) return;
    setTimeout(() => this._conectar(url, tentativa), Math.min(60_000, 2000 * 2 ** tentativa));
  }

  /** Uma página concluída por EOSE. Uma conexão interrompida deve tentar de novo. */
  _req(c, filtro) {
    const id = 'q' + (this.seq = (this.seq || 0) + 1);
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        clearTimeout(timer);
        c.pedidos.delete(id);
        fn(value);
      };
      const pedido = { evs: [], limite: filtro.limit, pronto: () => finish(resolve, pedido.evs), falhar: err => finish(reject, err) };
      const timer = setTimeout(() => pedido.falhar(new Error('O relay da pool não completou a consulta.')), 30_000);
      c.pedidos.set(id, pedido);
      try { c.ws.send(JSON.stringify(['REQ', id, filtro])); } catch (error) { pedido.falhar(error); }
    });
  }

  /** Reutiliza o cursor quando é preciso buscar partes mais antigas. */
  async _paginar(c, base, max, cursor = novoCursor()) {
    const consumir = () => {
      const eventos = cursor.fila.splice(0, max - cursor.vistos.size);
      for (const evento of eventos) cursor.vistos.add(evento.id);
      return eventos;
    };
    const novos = consumir();
    for (let pagina = 0; pagina < 200 && !cursor.terminou && cursor.vistos.size < max && this._ativa(c); pagina++) {
      const f = { ...base, limit: PAGINA };
      if (cursor.ate !== undefined) f.until = cursor.ate;
      const evs = await this._req(c, f);
      let min = Infinity;
      const ids = new Set();
      for (const e of evs) {
        if (!Number.isSafeInteger(e.created_at) || typeof e.id !== 'string') continue;
        min = Math.min(min, e.created_at);
        if (cursor.vistos.has(e.id) || ids.has(e.id)) continue;
        ids.add(e.id);
        cursor.fila.push(e);
      }
      cursor.terminou = evs.length < PAGINA || !Number.isFinite(min);
      if (!cursor.terminou) cursor.ate = ids.size ? min : min - 1;
      novos.push(...consumir());
    }
    return novos;
  }

  async _ancorar() {
    this.ultimaAncoragem = Date.now();
    await this.cadeia.ancorar();
    this.aoMudar();
  }

  /** Primeiro as listas, depois as partes em ordem e, por fim, as atualizações ao vivo. */
  async _sincronizar(c) {
    const filtro = { kinds: [KIND_PARTE], '#t': [this.tag] };
    const cursor = novoCursor();
    const listas = await this._paginar(c, { kinds: [KIND_LISTA], '#t': [this.tag] }, 100_000);
    await this._aplicar(listas, c);
    const aplicarHistorico = async limite => {
      const partes = await this._paginar(c, filtro, limite, cursor);
      this.historicoVisto = Math.max(this.historicoVisto || 0, cursor.vistos.size);
      partes.sort((a, b) => Number(tagDe(a, 'h')) - Number(tagDe(b, 'h')));
      await this._aplicar(partes, c);
      if (this._ativa(c) && this.cadeia.nOrfas > 0) await this._ancorar();
    };
    await aplicarHistorico(HISTORICO_PARTES);
    if (this._ativa(c) && !this.cadeia.ponta && this.cadeia.nOrfas > 0 && (!cursor.terminou || cursor.fila.length)) {
      await aplicarHistorico(HISTORICO_MAXIMO);
    }
    if (this._ativa(c)) this._inscreverAoVivo(c, true);
  }

  _inscreverAoVivo(c, historicoCompleto) {
    c.vivoConfirmado = false;
    c.historicoCompleto = historicoCompleto;
    c.orfasAoInscrever = this.cadeia.nOrfas;
    c.timerVivo = setTimeout(() => this._derrubar(c), 30_000);
    c.ws.send(JSON.stringify(['REQ', 'vivo', { kinds: [KIND_PARTE, KIND_LISTA], '#t': [this.tag], since: Math.floor(Date.now() / 1000) - 600 }]));
  }

  async _mensagem(c, data) {
    if (!this._ativa(c)) return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [tipo, sub, ev] = msg;
    const pedido = c.pedidos.get(sub);
    if (tipo === 'EVENT' && ev && typeof ev.content === 'string') {
      if (pedido) {
        if (pedido.evs.length < pedido.limite) pedido.evs.push(ev);
        return;
      }
      if (sub !== 'vivo') return;
      if (ev.kind === KIND_PARTE && !this.historicoVisto) this.historicoVisto = 1;
      await this._aplicar([ev], c);
      if (c.sincronizada && this._ativa(c) && !this.cadeia.ponta && this.cadeia.nOrfas >= this.cadeia.zona &&
        Date.now() - this.ultimaAncoragem >= REANCORAR_INTERVALO) await this._ancorar();
      return;
    }
    if (tipo === 'EOSE' && pedido) {
      try { c.ws.send(JSON.stringify(['CLOSE', sub])); } catch { /* */ }
      pedido.pronto();
      return;
    }
    if (tipo === 'EOSE' && sub === 'vivo' && c.orfasAoInscrever !== undefined && !c.vivoConfirmado) {
      clearTimeout(c.timerVivo);
      if (!this.cadeia.ponta && this.cadeia.nOrfas >= this.cadeia.zona && this.cadeia.nOrfas > c.orfasAoInscrever) {
        await this._ancorar();
      }
      c.vivoConfirmado = this._ativa(c);
      c.sincronizada = c.vivoConfirmado && c.historicoCompleto;
      if (this.fonteHistorico === c) {
        this.fonteHistorico = null;
        this._organizarHistorico();
      }
      this.aoMudar();
      return;
    }
    if (tipo === 'CLOSED') {
      if (pedido) pedido.falhar(new Error('O relay da pool encerrou a consulta.'));
      else if (sub === 'vivo') this._derrubar(c);
      return;
    }
    if (tipo === 'OK') {
      const ok = msg[2] === true || String(msg[3] || '').startsWith('duplicate');
      const motivo = String(msg[3] || '');
      const desconhecida = motivo.includes('anterior desconhecida');
      // parte minha que este relay não guardou (mesmo que o outro já tenha confirmado): cura este relay
      if (!ok && desconhecida && !this.pendentes.has(sub) && this.minhasRecentes.has(sub)) { this._curar(c, this.minhasRecentes.get(sub)); return; }
      if (!this.pendentes.has(sub)) return;
      const p = this.pendentes.get(sub);
      if (ok) { this.pendentes.delete(sub); this.confirmadas++; this.aoMudar(); }
      else if (/^(invalid|blocked)/.test(motivo)) {
        if (desconhecida && this._curar(c, p.ev)) { /* fica pendente: volta no fim da cura */ }
        else {
          // só conta como recusada se todos os relays ligados recusaram
          (p.recusas ??= new Set()).add(c.url);
          const ligados = [...this.conns.values()].filter((x) => x.ws.readyState === 1).map((x) => x.url);
          if (ligados.every((u) => p.recusas.has(u))) { this.pendentes.delete(sub); this.recusadas++; this.ultimaRecusa = motivo; this.aoMudar(); }
        }
      }
      // rate-limited ou erro passageiro: fica pendente e é reenviada
      if (globalThis.process?.env?.BLOKUN_POOL_DEBUG && !ok) console.log('[pool] relay respondeu:', motivo, c.url);
    }
  }

  async _aplicar(eventos, c) {
    for (const [index, ev] of eventos.entries()) {
      if (index > 0 && index % 48 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      if (!this._ativa(c)) return;
      let bytes; try { bytes = fromBase64(ev.content); } catch { continue; }
      if (ev.kind === KIND_LISTA) {
        const raiz = tagDe(ev, 'x');
        if (raiz && !this.listasPorRaiz.has(raiz)) this.listasPorRaiz.set(raiz, ev);
        await this.cadeia.adicionarLista(bytes);
      }
      else if (ev.kind === KIND_PARTE) {
        this._guardarEvento(ev);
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
    const ev = await makeEvent(this.sk, KIND_LISTA, [['t', this.tag], ['x', raiz]], toBase64(bytes));
    if (!this.listasPorRaiz.has(raiz)) this.listasPorRaiz.set(raiz, ev);
    if (!this.minhasListas.some((l) => tagDe(l, 'x') === raiz)) this.minhasListas.push(ev);
    this._enviar(ev);
    return raiz;
  }

  /** Publica uma parte já aceita pela cadeia local. */
  async publicarParte(bytes, hex, altura, podeEnviar) {
    const ev = await makeEvent(this.sk, KIND_PARTE, [['t', this.tag], ['x', hex], ['h', String(altura)]], toBase64(bytes));
    if (podeEnviar && (!podeEnviar() || !this.conectado)) return false;
    this.pendentes.set(ev.id, { ev, tentativas: 0, em: Date.now() });
    this.minhasRecentes.set(ev.id, ev);
    if (this.minhasRecentes.size > 200) this.minhasRecentes.delete(this.minhasRecentes.keys().next().value);
    this._guardarEvento(ev);
    this._enviar(ev);
  }
}

function tagDe(ev, k) { return ev.tags?.find((t) => Array.isArray(t) && t[0] === k)?.[1]; }
