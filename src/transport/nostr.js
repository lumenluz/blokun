// Blokun — sincronização OPCIONAL pela internet, usando relays públicos do protocolo Nostr (NIP-01).
//
// Por que Nostr? São servidores públicos, gratuitos e independentes que só guardam e repassam
// mensagens assinadas. O Blokun não tem servidor próprio e não confia nos relays: todo bloco e toda
// transação que chega por eles passa pela MESMA validação completa do que chega por som ou luz.
// Se um relay mentir, omitir ou sumir, o pior que acontece é a sincronização atrasar.
//
// Eventos (tipo "regular", guardados pelos relays):
//   kind 4747 = bloco      tags: ["t","blokun-<rede>"], ["x", hash do bloco], ["h", altura]
//   kind 4748 = transação  tags: ["t","blokun-<rede>"], ["x", txid]
//   content  = base64 dos bytes
// A assinatura Schnorr (secp256k1, BIP-340) é exigida pelo Nostr só para o transporte. Ela usa uma
// chave aleatória deste aparelho, sem ligação com a sua carteira. As moedas continuam protegidas só
// pelas assinaturas W-OTS+ pós-quânticas.

import { FilaPagamentos } from './fila-pagamentos.js';
import { toHex, fromHex, toBase64, fromBase64, textEncoder, randomBytes, bytesEqual } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { HEADER_BYTES, compactToTarget, decodeBlock, hashMeetsTarget, headerHash, merkleRoot, powHash } from '../core/block.js';
import { powLimit } from '../core/params.js';
import { decodeTx, txidOf } from '../core/tx.js';
import { freshTipMatches, INTERNET_EVIDENCE_MS } from './sync-evidence.js';

// Desligados: saem também das listas já guardadas nos aparelhos.
const RETIRED_RELAYS = ['wss://relay2.blokun.org'];
export const RELAYS = ['wss://relay.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];
// Janela pedida ao reconectar quando o aparelho já tem cadeia (6 horas antes da ponta local).
export const RECONNECT_WINDOW = 6 * 3600;
export const KIND_BLOCK = 4747;
export const KIND_TX = 4748;
/** Só consulta no relay da Blokun: gastos de raiz que saíram da cadeia (relay/block-index.js). */
export const KIND_ORFAS = 4751;
const CONSULTA_ORFAS = 'orfas-';
// Orçamento de conferência de pagamentos alheios: entradas por segundo e rajada máxima.
export const TX_BUDGET = { perSecond: 20, burst: 120 };
const PARENT_BATCH_SIZE = 32;
const MAX_BLOCK_QUEUE_AHEAD = 256;
const PARENT_BATCH_INTERVAL = 25;
const PARENT_REPLY_TIMEOUT = 3_000;
const HEIGHT_RETRY_INTERVAL = 8_000;
// Quantos blocos abaixo da ponta reler quando falta algum. O que estiver mais fundo vem pela busca do pai (hash).
const REVISAO = 144;
// Depois de tantas buscas sem a cadeia andar, a altura anunciada deixa de valer, e daí em diante só conta altura
// provada (_alturaProvada).
const BUSCAS_EM_VAO = 2;
// Provas de trabalho conferidas por relay em cada procura do ponto de separação (Argon2id usa CPU).
const SONDA_CONFERENCIAS = 64, SONDA_TENTATIVAS = 5;
const MAX_ALTURAS_A_FRENTE = 512;
const MAX_FILA_POR_RELAY = 512;
// Relay que já entregou tantos blocos inválidos: os dele esperam a vez dos outros, no máximo 5 por segundo.
const RUINS_DEMAIS = 20;
// Bloco ou pagamento próprio: vai para cada relay até ele confirmar, enquanto ainda faz falta.
const PROPRIO_ATE = 12, MAX_PROPRIOS = 500, TENTATIVAS_POR_RELAY = 8;
const SCAN_SUBSCRIPTION = 'scan-publications-';
// Pagamentos por página, e até onde voltar se ainda houver pagamentos esperando bloco.
export const PAGINA_TX = 200, PAGINA_TX_MAIOR = 1000, MAX_PAGINAS_TX = 30, ESPERA_PARA_PAGINA = 20;
export const SCAN_PUBLICATION_WINDOW = 300;

const chaveDaMoeda = (entrada) => `${toHex(entrada.prevTxid)}:${entrada.prevIndex}`;

function schnorrLib() {
  const s = globalThis.nobleSchnorr?.schnorr;
  if (!s) throw new Error('Biblioteca Schnorr não carregada');
  return s;
}

/** Monta e assina um evento Nostr conforme o NIP-01. */
export async function makeEvent(sk, kind, tags, content, createdAt = Math.floor(Date.now() / 1000)) {
  const s = schnorrLib();
  const pubkey = toHex(s.getPublicKey(sk));
  const serial = JSON.stringify([0, pubkey, createdAt, kind, tags, content]);
  const id = await sha256(textEncoder.encode(serial));
  const sig = s.sign(id, sk, randomBytes(32));
  return { id: toHex(id), pubkey, created_at: createdAt, kind, tags, content, sig: toHex(sig) };
}

export class NostrSync {
  constructor(chain, { relays = RELAYS, WebSocketImpl = globalThis.WebSocket, store = null, onStatus = null, retainFor = null, backlog = 200, gapMs = 600, repairMs = 60_000, okTimeoutMs = 20_000, retryMs = 3000, connectTimeoutMs = 20_000, blockCooldownMs = 0 } = {}) {
    this.chain = chain;
    this.relays = [...relays];
    this.badAuthors = new Map();
    this.budget = { tokens: TX_BUDGET.burst, at: Date.now() };
    this.filaTx = new FilaPagamentos();
    this.conferindoTx = false;
    this.proximoTx = null;
    this.timerTx = null;
    if (relays === RELAYS && store) {
      try {
        const savedRelays = JSON.parse(store.get('blokun.nostr.relays') ?? 'null');
        if (Array.isArray(savedRelays)) {
          const valid = savedRelays.filter(u => typeof u === 'string' && /^wss:\/\/[^\s]+$/i.test(u) && !RETIRED_RELAYS.includes(u.replace(/\/+$/, '').toLowerCase()));
          if (valid.length) this.relays = [...new Set([RELAYS[0], ...valid])]; // o arquivo da rede Blokun fica sempre na lista
        }
      } catch { /* usa relays padrão */ }
    }
    this.WS = WebSocketImpl;
    this.store = store; // { get(key), set(key, value) } — localStorage no app
    this.onStatus = onStatus;
    this.retainFor = retainFor;
    this.backlogSize = backlog;
    this.gapMs = gapMs;
    this.blockCooldownMs = blockCooldownMs;
    this.blockPausedUntil = new Map();
    this.repairMs = repairMs;
    this.okTimeoutMs = okTimeoutMs;
    this.retryMs = retryMs;
    this.connectTimeoutMs = connectTimeoutMs;
    this.inflight = new Map();   // id do evento → item enviado, esperando o "OK" do relay
    this.tag = chain.net.id; // ex.: blokun-teste-1
    this.conns = new Map();
    this.known = new Set();      // blocos/transações que já vieram ou já foram publicados
    this.requested = new Set();  // pais já pedidos
    this.parentQueue = new Set();
    this.parentRequest = null;
    this.parentTimer = null;
    this.parentSequence = 0;
    this.reportedHeight = 0;
    this.soComProva = false;
    this.buscasEmVao = 0;
    this.alturaNaBusca = -1;
    this.outraCadeia = null;      // { hex, altura }: bloco com prova de trabalho que não se liga à nossa cadeia
    this.semLigacao = new Set();  // esses blocos, quando a procura não achou a ligação
    this.sonda = null;            // pergunta em andamento por alturas espalhadas
    this.confirmados = new Map(); // relay → o que ele confirmou com OK
    this.proprios = new Map();    // id → { q, tentativas: relay → quantas }
    this.heightCursor = chain.height;
    this.lastHeightRequested = 0;
    this.preferHeight = true;
    this.heightRetry = null;
    this.heightRetryDelay = HEIGHT_RETRY_INTERVAL;
    this.scanRequests = new Map();
    this.scanSequence = 0;
    this.consultasOrfas = new Map();
    this.sequenciaOrfas = 0;
    this.queue = [];
    this.blockQueue = [];
    this.queuedBlocks = new Set();
    this.applyingBlocks = false;
    this.stats = { received: 0, accepted: 0, published: 0 };
    this.running = false;
    const saved = store?.get('blokun.nostr.sk');
    this.sk = saved ? fromHex(saved) : randomBytes(32);
    this.epoch = 0;
    if (!saved) store?.set('blokun.nostr.sk', toHex(this.sk));
    // Só conta como publicado o que algum relay confirmou com OK (v0.2.2).
    this.published = new Set();
    try {
      const ids = JSON.parse(store?.get(`blokun.nostr.ok.${chain.net.id}`) ?? 'null');
      if (Array.isArray(ids)) this.published = new Set(ids.filter(id => /^[a-f0-9]{64}$/.test(id)));
    } catch { /* recibos locais ilegíveis serão reconstruídos pelo relay */ }
    this.salvos = new Set(this.published);
    this._off = chain.onChange((ev) => this._onChain(ev));
  }

  _saveRelays() {
    this.store?.set('blokun.nostr.relays', JSON.stringify(this.relays));
  }

  addRelay(rawUrl) {
    const url = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!/^wss:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s]*)?$/i.test(url)) {
      throw new Error('Endereço inválido · use wss://dominio.com');
    }
    if (this.relays.includes(url)) return false;
    this.relays = [...this.relays, url];
    this._saveRelays();
    if (this.running) this._connect(url, 0);
    this._status();
    return true;
  }

  removeRelay(url) {
    if (this.relays.length <= 1) throw new Error('Mantenha pelo menos 1 relay ativo');
    this.relays = this.relays.filter(u => u !== url);
    this._saveRelays();
    const c = this.conns.get(url);
    if (c) this._disconnect(c);
    this._status();
  }

  resetRelays() {
    const wasRunning = this.running;
    if (wasRunning) this.stop();
    this.relays = [...RELAYS];
    this._saveRelays();
    if (wasRunning) this.start();
    else this._status();
  }

  // ------------------------------------------------------------ conexão

  _takeBudget(inputs) {
    const now = Date.now(), b = this.budget;
    b.tokens = Math.min(TX_BUDGET.burst, b.tokens + ((now - b.at) / 1000) * TX_BUDGET.perSecond); b.at = now;
    if (b.tokens < Math.min(inputs, TX_BUDGET.burst)) return false;
    b.tokens -= inputs;
    return true;
  }

  /** Confere os pagamentos que esperam, até onde o limite por segundo deixa. */
  async _conferirPagamentos() {
    if (this.conferindoTx || this.timerTx) return;
    this.conferindoTx = true;
    try {
      while (this.running && (this.proximoTx ??= this.filaTx.sai())) {
        const { x, bytes, entradas, autor, remember } = this.proximoTx;
        // Já entrou por outro relay, ou gasta moeda que outro pagamento já gastou: sai sem gastar o limite.
        if (this.known.has(x) || (this.badAuthors.get(autor) || 0) > Date.now() || this.chain.moedasDe(entradas) === 'gasta') { this.proximoTx = null; continue; }
        if (!this._takeBudget(entradas.length)) {
          this.timerTx = setTimeout(() => { this.timerTx = null; void this._conferirPagamentos(); }, 50);
          return;
        }
        this.proximoTx = null;
        this.known.add(x);
        const r = await this.chain.addTx(bytes, { remember }).catch(() => null);
        if (r?.status === 'inválida' && /assinatura/.test(r.reason || '')) {
          this.badAuthors.set(autor, Date.now() + 30 * 60_000);
          if (this.badAuthors.size > 5000) this.badAuthors.clear();
        }
        if (!r || !['aceita', 'pendente', 'duplicada', 'confirmada'].includes(r.status)) this.known.delete(x);
        if (r?.status === 'aceita') this.stats.accepted++;
        if (this.running) this._status();
      }
    } finally { this.conferindoTx = false; }
    this._maisPaginas();
  }

  /** Anota o que veio numa página, na hora em que chega: o fim da página pode passar na frente das conferências. */
  _anotarPagina(p, ev) {
    p.recebidos++;
    if (Number.isSafeInteger(ev.created_at)) p.antigo = Math.min(p.antigo, ev.created_at);
    try {
      if (typeof ev.content === 'string' && ev.content.length <= Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) p.itens.push(decodeTx(fromBase64(ev.content), 0, { raiz: !!this.chain.net.raiz }).tx.inputs.map(chaveDaMoeda));
    } catch { /* malformado: conta como recebido */ }
  }

  /**
   * Página cheia e quase toda de pagamentos ainda fora de bloco: pode haver mais antigos. Pede a página anterior,
   * uma de cada vez e só com a espera daquele relay quase vazia. Pagamentos já em bloco não fazem voltar.
   */
  _maisPaginas() {
    if (!this.running || this.chain.height < this.reportedHeight || !this.chain.trabalhoSuficiente) return;
    for (const c of this.conns.values()) {
      const p = c.pagina;
      if (!p?.pronta || c.state !== 'conectado' || this.filaTx.doRelay(c.url) > ESPERA_PARA_PAGINA) continue;
      const abertas = p.itens.filter((e) => this.chain.moedasDe(e) !== 'gasta').length;
      if (p.recebidos < PAGINA_TX || abertas < p.recebidos / 2 || p.numero >= MAX_PAGINAS_TX || !Number.isFinite(p.antigo)) { c.pagina = null; continue; }
      // Página inteira no mesmo segundo: pede uma maior dele, e só depois passa ao segundo anterior.
      const preso = p.antigo === p.ate, limite = preso && p.limite === PAGINA_TX ? PAGINA_TX_MAIOR : PAGINA_TX;
      const ate = preso && p.limite !== PAGINA_TX ? p.antigo - 1 : p.antigo;
      c.pagina = { id: `pagamentos-${++this.parentSequence}`, numero: p.numero + 1, itens: [], recebidos: 0, antigo: Infinity, ate, limite, pronta: false };
      this._send(c, ['REQ', c.pagina.id, { kinds: [KIND_TX], '#t': [this.tag], limit: limite, until: ate }]);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    for (const url of this.relays) this._connect(url, 0);
    this.timer = setInterval(() => this._repair(), this.repairMs);
    // iPhone/celular: com a tela apagada ou o app em segundo plano o sistema mata a conexão
    // sem avisar. Ao voltar (ou ao recuperar a rede), reconecta e puxa o que perdeu.
    if (typeof document !== 'undefined' && typeof addEventListener === 'function') {
      this._wake = () => { if (document.visibilityState !== 'hidden') this.reconnect(); };
      document.addEventListener('visibilitychange', this._wake);
      addEventListener('online', this._wake);
      addEventListener('pageshow', this._wake);
    }
    this._status();
  }

  /** Fecha e reabre todas as conexões já (sem esperar o recuo exponencial). */
  reconnect() {
    if (!this.running) return;
    for (const c of [...this.conns.values()]) {
      this._disconnect(c);
      this._connect(c.url, 0);
    }
    this._status();
  }

  /**
   * Conserto periódico: reenvia o que nenhum relay confirmou, republica blocos recentes que
   * faltarem e volta a pedir pais de blocos órfãos (outro aparelho pode tê-los publicado depois).
   */
  _repair() {
    if (!this.running) return;
    const now = Date.now();
    for (const [evId, p] of this.inflight) {
      if (now - p.at > this.okTimeoutMs) { this.inflight.delete(evId); if (this._falta(p.q.id)) this._enqueue(p.q.id, p.q.kind, p.q.tags, p.q.bytes, p.q.novo); }
    }
    this.publishBacklog();
    // Puxa de novo só os últimos 20 minutos, sem derrubar conexões saudáveis ociosas. (Antes eram
    // 3 horas a cada minuto: com dezenas de aparelhos, isso estourava a cota de leitura do relay.)
    // Toda consulta tem resposta. Sem nenhuma em três consertos seguidos, a conexão morreu sem avisar.
    for (const c of [...this.conns.values()]) {
      if (c.state === 'conectado' && now - c.lastMsg > 3.5 * this.repairMs) this._caiu(c, 'fechado');
      else this._subscribe(c, Math.floor(now / 1000) - 20 * 60);
    }
    for (const prevHex of this.chain.orphans.keys()) {
      if (this.parentQueue.has(prevHex) || this.parentRequest?.hashes.has(prevHex)) continue;
      this.requested.delete(prevHex);
      this._requestParentHex(prevHex);
    }
    if (!this.parentRequest?.lastHeight && !this.blockQueue.length && !this.applyingBlocks && !this._nextHeightBatch()) {
      if (this._separada()) this._procurarSeparacao();
      else if (this.chain.height < this.reportedHeight) this._novaBusca();
    }
    this._scheduleParents();
  }

  /** Volta a pedir as alturas que faltam. Várias buscas sem a cadeia andar: a altura anunciada deixa de valer. */
  _novaBusca() {
    this.buscasEmVao = this.chain.height > this.alturaNaBusca ? 0 : this.buscasEmVao + 1;
    this.alturaNaBusca = this.chain.height;
    if (this.buscasEmVao >= BUSCAS_EM_VAO) {
      this.soComProva = true;
      this.buscasEmVao = 0;
      this.reportedHeight = this.chain.height;
    }
    this.heightCursor = this.chain.height < this.reportedHeight ? Math.max(0, this.chain.height - REVISAO) : this.chain.height;
    this.lastHeightRequested = this.heightCursor;
    this.preferHeight = true;
  }

  /** A outra cadeia que ainda não se ligou à nossa, ou null. */
  _separada() {
    if (this.outraCadeia && this.chain.entries.has(this.outraCadeia.hex)) this.outraCadeia = null;
    return this.outraCadeia;
  }

  /** Bloco sem pai: só vale como sinal de outra cadeia se custou o trabalho de um bloco perto do atual. */
  async _notarOutraCadeia(c, hex, altura, bytes) {
    if (this._separada() || this.semLigacao.has(hex) || !Number.isFinite(altura)) return;
    if (await this._alturaProvada(c, hex, altura, bytes) && !this.chain.entries.has(hex)) this.outraCadeia = { hex, altura, desde: null };
  }

  /**
   * Onde as duas cadeias se separaram? Pergunta por poucas alturas, cada vez mais distantes (1, 32, 64, 128… blocos antes).
   * A primeira em que ninguém mostra um bloco diferente do nosso fica antes da separação: a leitura começa ali, uma vez só.
   */
  _procurarSeparacao() {
    const outra = this.outraCadeia;
    if (this.sonda) return;
    if (outra.desde !== null) { this._desistirDaOutra(); return; } // já leu desde a separação e não ligou
    const alturas = [outra.altura - 1];
    for (let n = 32; outra.altura - n > 0; n *= 2) alturas.push(outra.altura - n);
    const id = `separacao-${++this.parentSequence}`;
    const pedido = ['REQ', id, { kinds: [KIND_BLOCK], '#t': [this.tag], '#h': alturas.filter((h) => h > 0).map(String), limit: 500 }];
    const faltam = new Set([...this.conns.values()].filter((c) => this._send(c, pedido)));
    if (!faltam.size) return;
    this.sonda = { id, outra, alturas, diferentes: new Set(), vistos: 0, completa: true, conferencias: new Map(), faltam, andamento: new Set(), timer: setTimeout(() => this._fimDaSonda(id), PARENT_REPLY_TIMEOUT * 3) };
  }

  /** Resposta da sonda: guarda só em que alturas existe um bloco diferente do nosso, com trabalho comparável ao nosso ali. */
  async _respostaDaSonda(c, ev) {
    const s = this.sonda;
    const x = ev?.tags?.find?.((t) => t?.[0] === 'x')?.[1], h = Number(ev?.tags?.find?.((t) => t?.[0] === 'h')?.[1]);
    if (typeof x !== 'string' || !s.alturas.includes(h)) return;
    s.vistos++;
    if (s.diferentes.has(h) || this.chain.entries.has(x)) return;
    const n = (s.conferencias.get(c) ?? 0) + 1;
    if (n > SONDA_CONFERENCIAS || typeof ev.content !== 'string' || ev.content.length > Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) return;
    s.conferencias.set(c, n);
    const nosso = this.chain.entries.get(this.chain.best[h]) ?? this.chain.tip;
    try { if (await this._provaDaAltura(x, h, fromBase64(ev.content), nosso)) s.diferentes.add(h); } catch { /* malformado */ }
  }

  _relayFimDaSonda(c, respondeu = false) {
    const s = this.sonda;
    if (!s?.faltam.delete(c)) return;
    if (!respondeu) s.completa = false;
    this._send(c, ['CLOSE', s.id]);
    if (!s.faltam.size) void this._fimDaSonda(s.id);
  }

  async _fimDaSonda(id) {
    const s = this.sonda;
    if (!s || s.id !== id || s.fechando) return;
    s.fechando = true;
    clearTimeout(s.timer);
    if (s.faltam.size) s.completa = false;
    for (const c of s.faltam) this._send(c, ['CLOSE', id]);
    await Promise.all(s.andamento);
    if (this.sonda !== s) return;
    this.sonda = null;
    if (!this.running || this._separada() !== s.outra) return;
    // Relay que não respondeu até o fim: pergunta de novo nos próximos consertos, com limite.
    if (!s.vistos && !s.completa && (s.outra.tentativas = (s.outra.tentativas ?? 0) + 1) < SONDA_TENTATIVAS) return;
    if (!s.diferentes.has(s.alturas[0])) { this._desistirDaOutra(); return; } // bloco solto: não há cadeia atrás dele
    s.outra.desde = s.alturas.find((h) => h <= 0 || !s.diferentes.has(h)) ?? 0;
    this.heightCursor = this.lastHeightRequested = Math.max(0, s.outra.desde);
    this.preferHeight = true;
    this._scheduleParents();
  }

  _desistirDaOutra() {
    this.semLigacao.add(this.outraCadeia.hex);
    if (this.semLigacao.size > 512) this.semLigacao.delete(this.semLigacao.values().next().value);
    this.outraCadeia = null;
  }

  /** Até que altura procurar: a anunciada ou a da outra cadeia, a que for maior. */
  _ateOnde() { const o = this._separada(); return Math.max(this.reportedHeight, o && o.desde !== null ? o.altura : 0); }

  stop() {
    for (const request of this.scanRequests.values()) request.finish();
    this.running = false;
    this.synced = false;
    this.epoch++;
    this.queue.unshift(...Array.from(this.inflight.values(), pending => pending.q));
    this.inflight.clear();
    clearTimeout(this.parentTimer);
    this.parentTimer = null;
    this.parentQueue.clear();
    this._endParentRequest();
    clearTimeout(this.timerTx);
    this.timerTx = this.proximoTx = null;
    this.filaTx.limpa();
    clearTimeout(this.sonda?.timer);
    this.sonda = null;
    if (this.outraCadeia) this.outraCadeia.desde = null;
    this.reportedHeight = this.lastHeightRequested = 0;
    this.heightCursor = this.chain.height;
    this.preferHeight = true;
    clearTimeout(this.heightRetry);
    this.heightRetry = null;
    this.heightRetryDelay = HEIGHT_RETRY_INTERVAL;
    for (const { hash } of this.blockQueue) this.known.delete(hash);
    for (const { connection } of this.blockQueue) connection.naFila = 0;
    this.blockQueue.length = 0;
    this.queuedBlocks.clear();
    clearInterval(this.timer);
    if (this._wake) {
      document.removeEventListener('visibilitychange', this._wake);
      removeEventListener('online', this._wake);
      removeEventListener('pageshow', this._wake);
      this._wake = null;
    }
    for (const c of this.conns.values()) this._disconnect(c);
    this.requested.clear();
    this._status();
  }

  _disconnect(c) {
    this._finishParentResponse(c, this.parentRequest?.id);
    this._relayFimDaSonda(c);
    for (const request of this.scanRequests.values()) request.done(c);
    clearTimeout(c.retry);
    clearTimeout(c.prazo);
    this.conns.delete(c.url);
    if (!c.ws) return;
    c.ws.onclose = null;
    try { c.ws.close(); } catch { /* ok */ }
  }

  _isCurrent(c) { return this.running && this.conns.get(c.url) === c; }

  destroy() { this.stop(); this._off?.(); }

  _connect(url, attempt) {
    if (!this.running) return;
    const c = { url, state: 'conectando', ws: null, attempt, subs: 0, pagina: { id: 'blokun', numero: 1, itens: [], recebidos: 0, antigo: Infinity, ate: null, limite: PAGINA_TX, pronta: false } };
    this.conns.set(url, c);
    let ws;
    try { ws = new this.WS(url); } catch { c.state = 'erro'; this._retry(c); return; }
    c.ws = ws;
    c.prazo = setTimeout(() => this._caiu(c, 'erro'), this.connectTimeoutMs); // aceitou a ligação e nunca respondeu
    ws.onopen = () => {
      if (!this._isCurrent(c) || c.state !== 'conectando') return;
      clearTimeout(c.prazo);
      c.state = 'conectado'; c.attempt = 0; c.lastMsg = Date.now();
      this._subscribe(c, this._sinceOnConnect());
      this._scheduleParents();
      this._status();
    };
    ws.onmessage = (m) => this._onMessage(c, m.data);
    // O Node até a versão 22.23 avisa a tentativa que falhou só com "error", sem "close": os dois contam.
    ws.onerror = () => this._caiu(c, 'erro');
    ws.onclose = () => this._caiu(c, 'fechado');
  }

  /** A conexão acabou, por qualquer motivo: marca uma nova tentativa, uma vez só por conexão. */
  _caiu(c, estado) {
    clearTimeout(c.prazo);
    if (!this._isCurrent(c) || c.caiu) return;
    c.caiu = true;
    c.state = estado;
    this._finishParentResponse(c, this.parentRequest?.id);
    this._relayFimDaSonda(c);
    for (const request of this.scanRequests.values()) request.done(c);
    try { c.ws?.close(); } catch { /* já fechada */ }
    this._status(); this._retry(c);
  }

  _retry(c) {
    if (!this._isCurrent(c)) return;
    const wait = Math.min(60_000, this.retryMs * 2 ** c.attempt);
    c.retry = setTimeout(() => { if (this._isCurrent(c)) this._connect(c.url, c.attempt + 1); }, wait);
  }

  _send(c, msg) {
    if (this._isCurrent(c) && c.ws && c.state === 'conectado') { try { c.ws.send(JSON.stringify(msg)); return true; } catch { /* ok */ } }
    return false;
  }

  /** Public envelopes for verified blocks. Separate from block and payment synchronization. */
  readBlockPublications(blocks, signal) {
    const timeByHash = new Map(blocks.slice(0, 24).map(block => [block.hex, block.header.time]));
    const relays = [...this.conns.values()].filter(c => c.state === 'conectado').slice(0, 3);
    if (!timeByHash.size || !relays.length || signal?.aborted) return Promise.resolve([]);
    const times = [...timeByHash.values()];
    const filter = {
      kinds: [KIND_BLOCK], '#t': [this.tag], '#x': [...timeByHash.keys()],
      since: Math.min(...times) - SCAN_PUBLICATION_WINDOW, until: Math.max(...times) + SCAN_PUBLICATION_WINDOW,
      limit: timeByHash.size * 4,
    };
    const id = SCAN_SUBSCRIPTION + ++this.scanSequence;
    return new Promise(resolve => {
      const waiting = new Set(relays);
      const events = [];
      let size = 0;
      const finish = () => {
        if (!this.scanRequests.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        for (const c of waiting) this._send(c, ['CLOSE', id]);
        resolve(events);
      };
      const done = c => {
        if (waiting.delete(c)) this._send(c, ['CLOSE', id]);
        if (!waiting.size) finish();
      };
      const receive = (c, ev) => {
        if (!waiting.has(c) || ev?.kind !== KIND_BLOCK || !Array.isArray(ev.tags)
          || !ev.tags.some(t => t?.[0] === 't' && t[1] === this.tag)
          || typeof ev.content !== 'string' || ev.content.length > Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) return;
        const time = timeByHash.get(ev.tags.find(t => t?.[0] === 'x')?.[1]);
        if (time === undefined || !Number.isSafeInteger(ev.created_at) || Math.abs(ev.created_at - time) > SCAN_PUBLICATION_WINDOW) return;
        size += ev.content.length;
        if (size > 4 * 1024 * 1024 || events.length >= 240) { finish(); return; }
        events.push(ev);
      };
      const timer = setTimeout(finish, 5000);
      this.scanRequests.set(id, { finish, done, receive });
      signal?.addEventListener('abort', finish, { once: true });
      for (const c of relays) {
        if (!this.scanRequests.has(id)) break;
        if (!this._send(c, ['REQ', id, filter])) done(c);
      }
    });
  }

  /**
   * Quem já tem cadeia pede só a janela recente ao (re)conectar: os blocos que faltarem vêm pela busca
   * por altura/hash. Antes, cada reconexão relia os últimos 500 blocos + 200 pagamentos do relay, e com
   * centenas de aparelhos isso estourou a cota diária de leitura do relay da Cloudflare (17/12/2026).
   */
  _sinceOnConnect() {
    const tip = this.chain.tip;
    if (!(this.chain.height > 0) || !tip?.header) return undefined;
    const now = Math.floor(Date.now() / 1000);
    return Math.min(tip.header.time, now) - RECONNECT_WINDOW;
  }

  _subscribe(connection, since) {
    const recent = since === undefined ? {} : { since };
    // Distinct limits in one subscription keep recent payments visible during a block backlog.
    this._send(connection, ['REQ', 'blokun',
      { kinds: [KIND_BLOCK], '#t': [this.tag], limit: 500, ...recent },
      { kinds: [KIND_TX], '#t': [this.tag], limit: PAGINA_TX, ...recent }]);
  }

  /**
   * Visão por relay (só quando `trackRelayBlocks` está ligado, no nó das corretoras): guarda os blocos
   * recentes que cada relay entregou, publicados por OUTRA chave (o que o próprio nó publicou não prova nada
   * sobre o relay), com o SHA-256 do conteúdo para conferir com o bloco que o nó validou.
   */
  async _noteRelayBlock(c, ev, x, height) {
    try {
      if (!/^[a-f0-9]{64}$/.test(ev.pubkey) || typeof ev.content !== 'string') return;
      if (ev.content.length > Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) return;
      this.pubkey ??= toHex(schnorrLib().getPublicKey(this.sk));
      if (ev.pubkey === this.pubkey) return;
      const bytes = fromBase64(ev.content);
      const digest = toHex(await sha256(bytes));
      if (!this._isCurrent(c)) return;
      c.seen ??= new Map();
      c.seen.delete(x);
      c.seen.set(x, { height: Number.isFinite(height) ? height : null, digest });
      if (c.seen.size > 300) c.seen.delete(c.seen.keys().next().value);
      await this._noteRelayClaim(c, x, height, bytes);
    } catch { /* evento malformado: não conta */ }
  }

  /**
   * Altura que o relay COMPROVA ter (para blokun_networkhealth e "synced" do nó das corretoras).
   * A etiqueta "h" do evento não é autenticada: qualquer um publica h=999999999. Por isso só conta:
   *  • bloco que o nó já validou (altura vem da própria cadeia, não da etiqueta), ou
   *  • bloco ainda desconhecido cujo cabeçalho tem o hash do evento e prova de trabalho com custo de um bloco
   *    real hoje (alvo atual × 4, no máximo o mínimo da rede). Forjar a altura custa um bloco de verdade, e a
   *    alegação vence depois de -relayclaimwindow (o nó guarda o horário em `at`).
   * Limite de 30 conferências de prova de trabalho por minuto por relay (Argon2id usa CPU).
   */
  async _noteRelayClaim(c, x, height, bytes) {
    const entry = this.chain.entries.get(x);
    let h = null;
    if (entry && entry.status !== 'invalid') h = entry.height;
    else if (Number.isFinite(height) && height > this.chain.height && bytes.length >= HEADER_BYTES) {
      if (await this._alturaProvada(c, x, height, bytes)) h = height;
    }
    if (h === null || !this._isCurrent(c)) return;
    const at = this.chain.clock();
    if (!c.claim || h >= c.claim.height || this._claimExpired(c.claim)) c.claim = { height: h, at, hash: x };
    c.maxHeight = Math.max(c.maxHeight ?? 0, h);
  }

  /**
   * Transações que gastaram estas chaves de raiz em ramos que saíram da cadeia. pedidos = [{ marcas, chaves }], uma raiz
   * por item (raiz.js: marcasDaRaiz). Devolve os bytes, sem conferir: quem usa confere a assinatura. Lê todas as páginas,
   * para lixo no arquivo não esconder a verdadeira. null = nenhum relay respondeu tudo. desde = altura a partir da qual
   * um relay que respondeu tudo declara guardar o histórico; null = respondeu, mas ninguém declarou (relay de terceiros).
   */
  async buscarOrfas(pedidos, prazo = 5_000) {
    const achadas = new Map(), partes = pedidos.flatMap(({ marcas, chaves }) => Array.from({ length: Math.ceil(chaves.length / 100) }, (_, i) => ({ marcas, chaves: chaves.slice(i * 100, i * 100 + 100) })));
    const ler = async (c) => {
      let desde = 0;
      for (const { marcas, chaves } of partes) {
        let declarado = null;
        for (let depois = 0; ;) {
          const pagina = await this._paginaOrfas(c, { kinds: [KIND_ORFAS], '#t': [this.tag], '#m': marcas, '#k': chaves.map(String), '#d': [String(depois)] }, prazo);
          if (!pagina) return false;
          let ultimo = depois;
          for (const ev of pagina) {
            const altura = ev?.tags?.find((t) => t?.[0] === 'desde')?.[1];
            if (ev?.kind === KIND_ORFAS && /^\d{1,9}$/.test(altura)) declarado = Number(altura);
            const d = Number(ev?.tags?.find((t) => t?.[0] === 'd')?.[1]);
            if (ev?.kind !== KIND_ORFAS || !Number.isSafeInteger(d) || typeof ev.content !== 'string' || ev.content.length > 90_000) continue;
            ultimo = Math.max(ultimo, d);
            achadas.set(ev.content, null);
          }
          if (ultimo === depois) break; // página vazia, ou relay que não anda
          depois = ultimo;
        }
        desde = declarado === null || desde === null ? null : Math.max(desde, declarado);
      }
      return { desde };
    };
    const respostas = (await Promise.all([...this.conns.values()].filter((c) => c.state === 'conectado').map(ler))).filter(Boolean);
    if (!respostas.length) return null;
    const alturas = respostas.flatMap(({ desde }) => (desde === null ? [] : [desde]));
    return { transacoes: [...achadas.keys()].flatMap((b) => { try { return [fromBase64(b)]; } catch { return []; } }), desde: alturas.length ? Math.min(...alturas) : null };
  }

  _paginaOrfas(c, filtro, prazo) {
    const id = CONSULTA_ORFAS + ++this.sequenciaOrfas, eventos = [];
    return new Promise((resolve) => {
      const fim = (completa) => { if (!this.consultasOrfas.delete(id)) return; clearTimeout(relogio); this._send(c, ['CLOSE', id]); resolve(completa ? eventos : null); };
      const relogio = setTimeout(() => fim(false), prazo);
      this.consultasOrfas.set(id, { c, fim, receber: (ev) => { if (eventos.length < 100) eventos.push(ev); } });
      if (!this._send(c, ['REQ', id, filtro])) fim(false);
    });
  }

  /**
   * O bloco prova a altura que anuncia? O hash é o do cabeçalho, o cabeçalho tem prova de trabalho perto da atual, e a
   * altura é a escrita na coinbase desse bloco. No máximo 30 conferências por minuto por relay (Argon2id usa CPU).
   */
  async _alturaProvada(c, x, height, bytes) {
    this._claimOk ??= new Map();
    const chave = `${x}:${height}`;
    let ok = this._claimOk.get(chave);
    if (ok !== undefined) return ok;
    try {
      if (!await this._blocoDizAltura(x, height, bytes)) return false;
      const minute = Math.floor(Date.now() / 60_000);
      if (c.claimMinute !== minute) { c.claimMinute = minute; c.claimChecks = 0; }
      if (++c.claimChecks > 30) return false;
      ok = await this._trabalhoPertoDe(bytes, this.chain.tip);
    } catch { return false; }
    this._claimOk.set(chave, ok);
    if (this._claimOk.size > 512) this._claimOk.delete(this._claimOk.keys().next().value);
    return ok;
  }

  async _blocoDizAltura(x, height, bytes) {
    if (toHex(await headerHash(bytes.subarray(0, HEADER_BYTES))) !== x) return false;
    const bloco = decodeBlock(bytes, { raiz: !!this.chain.net.raiz });
    if (bloco.txs[0]?.tx.coinbase?.height !== height) return false;
    return bytesEqual(await merkleRoot(await Promise.all(bloco.txs.map((t) => txidOf(t.tx)))), bloco.header.merkle);
  }

  /** Prova de trabalho de pelo menos um quarto da do bloco de comparação. */
  async _trabalhoPertoDe(bytes, entrada) {
    const limite = powLimit(this.chain.net), alvo = entrada?.header ? compactToTarget(entrada.header.bits) * 4n : limite;
    return hashMeetsTarget(await powHash(bytes.subarray(0, HEADER_BYTES), this.chain.net), alvo < limite ? alvo : limite);
  }

  async _provaDaAltura(x, height, bytes, entrada) { return await this._blocoDizAltura(x, height, bytes) && this._trabalhoPertoDe(bytes, entrada); }

  _claimExpired(claim) { return !claim || this.chain.clock() - claim.at > (this.claimWindow ?? 3600); }

  /** Maior altura comprovada (ver _noteRelayClaim) entre os relays conectados, ainda dentro da janela. */
  provenHeight() {
    let best = this.chain.height;
    for (const c of this.conns.values()) {
      if (c.state !== 'conectado' || !c.claim || this._claimExpired(c.claim)) continue;
      best = Math.max(best, c.claim.height);
    }
    return best;
  }

  get connected() { return [...this.conns.values()].filter((c) => c.state === 'conectado').length; }

  get hasSyncedRelay() {
    return [...this.conns.values()].some(c => c.state === 'conectado' && c.historyComplete && c.seenTip === this.chain.tipHex);
  }

  get verifiedTip() {
    if (!this.running) return null;
    for (const c of this.conns.values()) {
      if (c.state === 'conectado' && freshTipMatches(this.chain, c.tip)) return c.tip;
    }
    return null;
  }

  _status() {
    this.onStatus?.({
      running: this.running,
      connected: this.connected,
      relays: [...this.conns.values()].map((c) => ({ url: c.url, state: c.state })),
      ...this.stats,
    });
  }

  // ------------------------------------------------------------ receber

  async _onMessage(c, data) {
    if (!this._isCurrent(c) || c.state !== 'conectado') return;
    c.lastMsg = Date.now();
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    if (typeof msg[1] === 'string' && msg[1].startsWith(SCAN_SUBSCRIPTION)) {
      const request = this.scanRequests.get(msg[1]);
      if (msg[0] === 'EVENT') request?.receive(c, msg[2]);
      if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') request?.done(c);
      return;
    }
    if (typeof msg[1] === 'string' && msg[1].startsWith(CONSULTA_ORFAS)) {
      const consulta = this.consultasOrfas.get(msg[1]);
      if (consulta?.c !== c) return;
      if (msg[0] === 'EVENT') consulta.receber(msg[2]);
      if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') consulta.fim(msg[0] === 'EOSE');
      return;
    }
    if (this.sonda && msg[1] === this.sonda.id) {
      const s = this.sonda;
      if (msg[0] === 'EVENT') { const p = this._respostaDaSonda(c, msg[2]); s.andamento.add(p); p.finally(() => s.andamento.delete(p)); }
      if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') this._relayFimDaSonda(c, msg[0] === 'EOSE');
      return;
    }
    if (typeof msg[1] === 'string' && msg[1].startsWith('separacao-')) return;
    if (msg[0] === 'EOSE' && msg[1] === 'blokun') {
      c.historyComplete = true;
      if (c.pagina?.id === 'blokun') { c.pagina.pronta = true; this._maisPaginas(); }
      this.synced = true;
      for (const prevHex of this.chain.orphans.keys()) this._requestParentHex(prevHex);
      this._scheduleParents();
      this.publishBacklog();
      this._status();
      return;
    }
    if (msg[0] === 'CLOSED' && msg[1] === 'blokun') {
      c.historyComplete = false;
      this._status();
      return;
    }
    if ((msg[0] === 'EOSE' || msg[0] === 'CLOSED') && c.pagina && msg[1] === c.pagina.id) {
      if (msg[0] === 'EOSE') { this._send(c, ['CLOSE', msg[1]]); c.pagina.pronta = true; this._maisPaginas(); } else c.pagina = null;
      return;
    }
    if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') { this._finishParentResponse(c, msg[1]); return; }
    if (msg[0] === 'OK') { this._onOk(c, msg[1], msg[2], String(msg[3] || '')); return; }
    if (msg[0] !== 'EVENT' || !msg[2]) return;
    const ev = msg[2];
    if (ev.kind !== KIND_BLOCK && ev.kind !== KIND_TX) return;
    if (!Array.isArray(ev.tags) || !ev.tags.some((t) => t?.[0] === 't' && t[1] === this.tag)) return;
    const x = ev.tags.find((t) => t?.[0] === 'x')?.[1];
    if (!x) return;
    let blockHeight = Infinity;
    if (ev.kind === KIND_BLOCK) {
      if (this.parentRequest && msg[1] === this.parentRequest.id) this.parentRequest.received++;
      const height = ev.tags.find(t => t?.[0] === 'h')?.[1];
      if (typeof height === 'string' && /^\d{1,9}$/.test(height)) {
        blockHeight = Number(height);
        if (!this.soComProva && blockHeight > this.reportedHeight) { this.reportedHeight = blockHeight; this._scheduleParents(); }
      }
      if (this.trackRelayBlocks) await this._noteRelayBlock(c, ev, x, blockHeight);
      if (this.chain.entries.has(x) || this.chain.hasOrphan?.(x) || this.queuedBlocks.has(x)) {
        this.known.add(x);
        if (x === this.chain.tipHex) await this._verifyTip(c, ev);
        return;
      }
    } else {
      if (c.pagina && !c.pagina.pronta && msg[1] === c.pagina.id) this._anotarPagina(c.pagina, ev);
      if (this.known.has(x)) return;
    }
    let bytes, entradas = null;
    let remember = false;
    try {
      if (typeof ev.content !== 'string' || ev.content.length > Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) return;
      bytes = fromBase64(ev.content);
      if (ev.kind === KIND_TX) {
        const { tx, off } = decodeTx(bytes, 0, { raiz: !!this.chain.net.raiz });
        if (off !== bytes.length || tx.coinbase || toHex(await txidOf(tx)) !== x || !this._isCurrent(c)) return;
        remember = !!this.retainFor && tx.outputs.some(o => this.retainFor(toHex(o.addr)));
        entradas = tx.inputs.map(chaveDaMoeda);
      }
    } catch { return; }
    if (ev.kind === KIND_BLOCK) {
      // Só entra na fila com o hash certo.
      if (bytes.length < HEADER_BYTES || toHex(await headerHash(bytes.subarray(0, HEADER_BYTES))) !== x) return;
      if (!this._isCurrent(c) || this.chain.entries.has(x) || this.chain.hasOrphan?.(x) || this.queuedBlocks.has(x)) return;
      if ((c.naFila ?? 0) >= MAX_FILA_POR_RELAY) return; // volta pela busca por altura
      if ((c.ruins ?? 0) > RUINS_DEMAIS) { if (Date.now() - (c.ultimoRuim ?? 0) < 200) return; c.ultimoRuim = Date.now(); }
      if (this.soComProva && blockHeight !== Infinity && blockHeight > this.reportedHeight && await this._alturaProvada(c, x, blockHeight, bytes)) this.reportedHeight = Math.max(this.reportedHeight, blockHeight);
      if (this.queuedBlocks.has(x)) return;
    } else if (this.known.has(x)) {
      return;
    }
    const existing = ev.kind === KIND_TX && this.chain.mempool.get(x);
    if (existing && !bytesEqual(existing.bytes, bytes)) return;
    this.stats.received++;
    if (ev.kind === KIND_BLOCK) {
      this.known.add(x);
      this.queuedBlocks.add(x);
      c.naFila = (c.naFila ?? 0) + 1;
      this.blockQueue.push({ connection: c, hash: x, height: blockHeight, event: ev, bytes });
      if (!this.applyingBlocks) void this._applyIncomingBlocks();
      return;
    }
    // Conferir assinatura custa caro: quem não pode ser conferido na hora espera numa fila justa (fila-pagamentos.js): moeda que existe, pagamento para esta carteira e moeda ainda não vista.
    const moedas = this.chain.moedasDe(entradas);
    if (moedas === 'gasta' || (this.badAuthors.get(ev.pubkey) || 0) > Date.now()) return;
    const id = toHex(await sha256(bytes)); // o txid não cobre a assinatura
    if (!this._isCurrent(c) || this.known.has(x)) return;
    this.filaTx.entra(c.url, moedas === 'desconhecida' ? 'desconhecida' : remember ? 'minha' : 'moeda',
      { id, x, moeda: entradas[0], bytes, entradas, autor: ev.pubkey, remember });
    void this._conferirPagamentos();
  }

  async _applyIncomingBlocks() {
    this.applyingBlocks = true;
    try {
      while (this.running && this.blockQueue.length) {
        const depois = (item) => ((item.connection.ruins ?? 0) > RUINS_DEMAIS ? 1 : 0);
        if (this.blockQueue.length > 1) this.blockQueue.sort((a, b) => depois(a) - depois(b) || a.height - b.height);
        const { connection, hash, height, event, bytes } = this.blockQueue.shift();
        this.queuedBlocks.delete(hash);
        connection.naFila--;
        // Admit only one relay block to the chain at once, so local operations can take a turn.
        const result = await this.chain.addBlock(bytes).catch(() => null);
        if (!result || result.hex !== hash || result.status === 'inválido') { this.known.delete(hash); connection.ruins = (connection.ruins ?? 0) + 1; }
        else if (result.status === 'aceito') connection.ruins = Math.floor((connection.ruins ?? 0) / 2);
        if (!this._isCurrent(connection)) continue;
        if (result?.hex === hash && this.chain.entries.has(hash)) this.requested.delete(hash);
        if (result?.status === 'aceito') this.stats.accepted++;
        if (result?.tipChanged) {
          this.heightRetryDelay = HEIGHT_RETRY_INTERVAL;
          if (this.chain.height >= this.reportedHeight && !this.chain.orphans.size && !this._separada()) {
            this.heightCursor = Math.max(this.heightCursor, this.chain.height);
          }
        }
        if (result?.status === 'órfão') { this._requestParent(bytes); await this._notarOutraCadeia(connection, hash, height, bytes); }
        if (result?.hex === this.chain.tipHex && hash === result.hex) await this._verifyTip(connection, event, bytes);
        this._scheduleParents();
        this._status();
      }
    } finally {
      this.applyingBlocks = false;
      if (this.running) this._status();
    }
  }

  async _verifyTip(c, event, bytes) {
    const tip = this.chain.tip;
    if (event.tags.find(t => t?.[0] === 'x')?.[1] !== tip.hex ||
      typeof event.content !== 'string' || event.content.length > Math.ceil(this.chain.net.maxBlockBytes / 3) * 4) return;
    try {
      if (!bytesEqual(bytes ?? fromBase64(event.content), tip.bytes)) return;
    } catch { return; }
    if (c.seenTip !== tip.hex) {
      c.seenTip = tip.hex;
      this._status();
    }
    const now = Date.now();
    const signedAt = event.created_at * 1000;
    const expires = signedAt + INTERNET_EVIDENCE_MS;
    if (!Number.isSafeInteger(event.created_at) || signedAt > now + 30_000 || expires <= now) return;
    if (!/^[a-f0-9]{64}$/.test(event.pubkey) || !/^[a-f0-9]{128}$/.test(event.sig)) return;
    if (c.tip?.hex === tip.hex && c.tip.expires >= expires) return;
    try {
      const schnorr = schnorrLib();
      this.pubkey ??= toHex(schnorr.getPublicKey(this.sk));
      if (event.pubkey === this.pubkey) return;
      const serialized = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]);
      const digest = await sha256(textEncoder.encode(serialized));
      if (!this._isCurrent(c) || c.state !== 'conectado' || this.chain.tipHex !== tip.hex) return;
      if (c.tip?.hex === tip.hex && c.tip.expires >= expires) return;
      if (event.id !== toHex(digest) || !schnorr.verify(fromHex(event.sig), digest, fromHex(event.pubkey))) return;
      c.tip = { hex: tip.hex, height: tip.height, expires };
      this._status();
    } catch { /* evento sem prova verificável */ }
  }

  /** Resposta do relay a uma publicação. Recusado (ex.: limite de taxa) → tenta de novo mais tarde. */
  _onOk(connection, evId, accepted, message) {
    const p = this.inflight.get(evId);
    if (!p || !p.awaiting.delete(connection)) return;
    if (accepted || message.startsWith('duplicate')) {
      // Cada relay confirma por si: o "recebi" de um não prova nada sobre os outros.
      const ids = this.confirmados.get(connection.url) ?? new Set();
      ids.add(p.q.id); if (ids.size > 3000) ids.delete(ids.values().next().value);
      this.confirmados.set(connection.url, ids);
      if (!this.published.has(p.q.id)) { this.published.add(p.q.id); this.stats.published++; }
      this._savePublished();
      this._status();
    } else {
      if (this.blockCooldownMs && p.q.kind === KIND_BLOCK && message === 'rate-limited: devagar') {
        if (!this._blocosEmPausa(connection, p.q)) {
          this.blockPausedUntil.set(connection.url, Date.now() + this.blockCooldownMs);
          console.warn('[Blokun/Nostr] Limite de blocos em', connection.url, '· envios a este relay retomam em', this.blockCooldownMs / 1000, 's.');
        }
      } else {
        console.warn('[Blokun/Nostr] Relay recusou evento:', connection.url, p.q.kind, message || 'sem motivo');
      }
      p.rateLimited ||= message.startsWith('rate-limited');
    }
    if (p.awaiting.size) return;
    this.inflight.delete(evId);
    if (!this._falta(p.q.id)) return;
    const wait = p.rateLimited ? 10_000 : 30_000;
    setTimeout(() => { if (this.running && this._falta(p.q.id)) this._enqueue(p.q.id, p.q.kind, p.q.tags, p.q.bytes, p.q.novo); }, wait);
  }

  /** Ainda falta mandar isto? Sem nenhum "recebi", sim. Com algum, só o que é próprio e recente, ao relay que não confirmou. */
  _falta(id) {
    if (!this.published.has(id)) return true;
    const p = this.proprios.get(id);
    if (!p) return false;
    const e = this.chain.entries.get(id);
    if (e ? this.chain.best[e.height] !== id || this.chain.height - e.height >= PROPRIO_ATE : !this.chain.mempool.has(id)) { this.proprios.delete(id); return false; }
    return this._destinos(id).length > 0;
  }

  /** Relays conectados a quem mandar: quem já confirmou não recebe de novo, e quem só recusa tem um limite de tentativas. */
  _destinos(id) {
    const p = this.proprios.get(id);
    return [...this.conns.values()].filter((c) => c.state === 'conectado' && !this.confirmados.get(c.url)?.has(id)
      && (!this.published.has(id) || (p?.tentativas.get(c.url) ?? 0) < TENTATIVAS_POR_RELAY));
  }

  _blocosEmPausa(connection, q) {
    // Bloco recém-achado aqui não espera: cada segundo fora do relay é risco de outro bloco tomar o lugar dele.
    return q.kind === KIND_BLOCK && !q.novo && (this.blockPausedUntil.get(connection.url) ?? 0) > Date.now();
  }

  /** Bloco sem pai: pede o pai pelo hash (tag "x"). A cadeia se completa de trás para frente. */
  _requestParent(blockBytes) { this._requestParentHex(toHex(blockBytes.subarray(1, 33))); }

  _requestParentHex(prevHex) {
    if (this.requested.has(prevHex) || this.chain.entries.has(prevHex)) return;
    this.requested.add(prevHex);
    this.parentQueue.add(prevHex);
    this._scheduleParents();
  }

  _scheduleParents() {
    if (!this.running || this.parentTimer !== null || this.parentRequest || !this.connected) return;
    if (this.blockQueue.length >= MAX_BLOCK_QUEUE_AHEAD) {
      let minQueued = Infinity;
      for (const item of this.blockQueue) if (item.height < minQueued) minQueued = item.height;
      if (minQueued <= this.heightCursor) return;
    }
    if (!this.parentQueue.size && !this._nextHeightBatch()) return;
    this.parentTimer = setTimeout(() => {
      this.parentTimer = null;
      this._requestParentBatch();
    }, PARENT_BATCH_INTERVAL);
  }

  _nextHeightBatch() {
    const first = this.heightCursor + 1;
    const fim = this._ateOnde();
    if (first <= this.lastHeightRequested || first > fim || first > this.chain.height + MAX_ALTURAS_A_FRENTE) return null;
    return Math.min(fim, first + PARENT_BATCH_SIZE - 1);
  }

  _requestParentBatch() {
    if (!this.running || !this.connected) return;
    let lastHeight = this.preferHeight ? this._nextHeightBatch() : null;
    const hashes = new Set();
    if (!lastHeight) {
      for (const hex of this.parentQueue) {
        this.parentQueue.delete(hex);
        if (!this.chain.entries.has(hex)) hashes.add(hex);
        if (hashes.size === PARENT_BATCH_SIZE) break;
      }
      if (!hashes.size) lastHeight = this._nextHeightBatch();
    }
    if (!lastHeight && !hashes.size) return;
    const id = `parents-${++this.parentSequence}`;
    const filter = { kinds: [KIND_BLOCK], '#t': [this.tag], limit: 500 };
    if (lastHeight) {
      const start = this.heightCursor + 1;
      filter['#h'] = Array.from({ length: lastHeight - start + 1 }, (_, i) => String(start + i));
    } else filter['#x'] = [...hashes];
    const request = ['REQ', id, filter];
    const waiting = new Set([...this.conns.values()].filter(connection => this._send(connection, request)));
    if (!waiting.size) {
      for (const hex of hashes) this.parentQueue.add(hex);
      return;
    }
    const timer = setTimeout(() => this._endParentRequest(), PARENT_REPLY_TIMEOUT);
    if (lastHeight) this.lastHeightRequested = lastHeight;
    this.parentRequest = { id, hashes, waiting, timer, lastHeight, received: 0 };
  }

  _finishParentResponse(connection, id) {
    const request = this.parentRequest;
    if (!request || request.id !== id || !request.waiting.delete(connection)) return;
    this._send(connection, ['CLOSE', id]);
    if (!request.waiting.size) this._endParentRequest();
  }

  _endParentRequest() {
    const request = this.parentRequest;
    if (!request) return;
    clearTimeout(request.timer);
    this.parentRequest = null;
    for (const connection of request.waiting) this._send(connection, ['CLOSE', request.id]);
    if (this.running && request.lastHeight) {
      if (request.received > 0) {
        this.heightCursor = Math.max(this.heightCursor, request.lastHeight);
        this.preferHeight = true;
      } else {
        this.preferHeight = false;
      }
      if (this.chain.height < request.lastHeight) this._retryMissingHeights(request.lastHeight);
    }
    this._scheduleParents();
  }

  _retryMissingHeights(lastHeight) {
    clearTimeout(this.heightRetry);
    this.heightRetry = setTimeout(() => {
      this.heightRetry = null;
      if (!this.running || this.lastHeightRequested !== lastHeight || this.chain.height >= lastHeight) return;
      if (this.blockQueue.length || this.applyingBlocks) {
        this._retryMissingHeights(lastHeight);
        return;
      }
      this._novaBusca();
      this.heightRetryDelay = Math.min(this.repairMs, this.heightRetryDelay * 2);
      this._scheduleParents();
    }, this.heightRetryDelay);
  }

  // ------------------------------------------------------------ publicar

  _onChain(ev) {
    if (!this.running) return;
    if (ev.type === 'block' && this.chain.height >= this.reportedHeight && !this.chain.orphans.size && !this._separada()) {
      this.heightCursor = Math.max(this.heightCursor, this.chain.height);
    }
    if (ev.type === 'block' && ev.hex) this.publishBlock(ev.hex, true);
    if (ev.type === 'sync') this.publishBacklog();
    if (ev.type === 'tx' && ev.txidHex) this.publishTx(ev.txidHex);
  }

  /** Blocos que vieram de fonte pública (cópia do site, histórico de um relay): a rede já tem, não há o que reenviar. */
  jaPublicos(hexes) { for (const hex of hexes) this.known.add(hex); }

  /** novo: acabou de nascer neste aparelho. Cada segundo de atraso dele é chance de outro bloco ganhar a altura. */
  publishBlock(hex, novo = false) {
    if (this.known.has(hex) || this.published.has(hex)) return; // veio de um relay = já está lá
    const e = this.chain.entries.get(hex);
    if (!e || e.status !== 'valid') return;
    this._proprio(hex, KIND_BLOCK, [['t', this.tag], ['x', hex], ['h', String(e.height)]], e.bytes, novo);
  }

  publishTx(txidHex) {
    if (this.known.has(txidHex) || this.published.has(txidHex)) return;
    const m = this.chain.mempool.get(txidHex);
    const bytes = m?.bytes || this.chain.pendingTx.get(txidHex);
    if (!bytes) return;
    this._proprio(txidHex, KIND_TX, [['t', this.tag], ['x', txidHex]], bytes);
  }

  /** Publica os blocos recentes da cadeia principal que os relays talvez não tenham (ex.: minerados offline). */
  publishBacklog() {
    const from = Math.max(1, this.chain.height - this.backlogSize + 1);
    for (let h = from; h <= this.chain.height; h++) this.publishBlock(this.chain.best[h]);
    for (const txid of this.chain.mempool.keys()) this.publishTx(txid);
    for (const [id, { q }] of this.proprios) if (this.published.has(id) && this._falta(id)) this._enqueue(q.id, q.kind, q.tags, q.bytes, q.novo);
  }

  _proprio(id, kind, tags, bytes, novo = false) {
    if (!this.proprios.has(id)) this.proprios.set(id, { q: { id, kind, tags, bytes, novo }, tentativas: new Map() });
    if (this.proprios.size > MAX_PROPRIOS) this.proprios.delete(this.proprios.keys().next().value);
    this._enqueue(id, kind, tags, bytes, novo);
  }

  _enqueue(id, kind, tags, bytes, novo = false) {
    if (this.queue.some((q) => q.id === id) || [...this.inflight.values()].some((p) => p.q.id === id)) return;
    this.queue.push({ id, kind, tags, bytes, novo });
    if (!this._draining) this._drain();
  }

  async _drain() {
    this._draining = true;
    try {
      while (this.queue.length && this.running) {
        if (!this.connected) { await new Promise((r) => setTimeout(r, 1000)); continue; }
        // Vez: bloco que acabou de nascer aqui, depois pagamento, depois o que é antigo. Dentro de cada um, a ordem de chegada.
        const podeSair = q => !this.blockCooldownMs || q.kind !== KIND_BLOCK
          || !this._falta(q.id) || this._destinos(q.id).some(c => !this._blocosEmPausa(c, q));
        const novo = this.queue.findIndex(q => q.novo && podeSair(q));
        const tx = novo < 0 ? this.queue.findIndex(q => q.kind === KIND_TX) : -1;
        const i = novo >= 0 ? novo : tx >= 0 ? tx : this.queue.findIndex(podeSair);
        if (i < 0) { await new Promise((r) => setTimeout(r, 1000)); continue; }
        const [q] = this.queue.splice(i, 1);
        const epoch = this.epoch;
        try {
          const ev = await makeEvent(this.sk, q.kind, q.tags, toBase64(q.bytes));
          const awaiting = epoch === this.epoch ? new Set(this._destinos(q.id).filter(connection =>
            !this._blocosEmPausa(connection, q) && this._send(connection, ['EVENT', ev]))) : new Set();
          const p = this.proprios.get(q.id);
          if (p) for (const c of awaiting) p.tentativas.set(c.url, (p.tentativas.get(c.url) ?? 0) + 1);
          if (awaiting.size) this.inflight.set(ev.id, { q, awaiting, at: Date.now() });
          else if (!this.published.has(q.id)) this.queue.push(q); // ninguém conectado: guarda para depois
        } catch (err) {
          console.warn('[Blokun/Nostr] Erro ao assinar/enviar evento:', err?.message || err);
          this.queue.push(q);
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        await new Promise((r) => setTimeout(r, this.gapMs)); // respeita o limite de taxa dos relays
      }
    } finally {
      this._draining = false;
    }
  }

  _savePublished() {
    // Ao reabrir, só não reenvia o que o primeiro relay da lista (o da Blokun) ou pelo menos dois confirmaram.
    const firme = (id) => { let n = 0; for (const [url, ids] of this.confirmados) if (ids.has(id)) { if (url === this.relays[0]) return true; n++; } return n > 1; };
    const list = [...this.published].filter((id) => this.salvos.has(id) || firme(id)).slice(-3000);
    this.store?.set(`blokun.nostr.ok.${this.chain.net.id}`, JSON.stringify(list));
  }
}
