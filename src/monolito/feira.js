// A feira: por onde vendedor e comprador se encontram. Os anúncios e as mensagens passam por relays públicos do Nostr; o
// relay da Blokun continua só com a moeda. Nada aqui é confiado: o dono, a voz e a moeda da peça vêm da cadeia do aparelho.
//   Anúncio: assinado pela voz que o dono escreveu na âncora. Morre sozinho quando a peça muda de mão ou de âncora.
//   Compra: o comprador manda o pagamento montado e a prova de que a moeda é dele. O vendedor, com o app aberto, confere e
//   assina. O comprador confere, assina por último e envia para a rede.
import { fromBase64, fromHex, toBase64, toHex, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { MIN_RAIZ_NOS, folhaRaiz, nivelDoTipo, raizDoCaminho } from '../core/raiz.js';
import { outKey } from '../core/tx.js';
import { makeEvent } from '../transport/nostr.js';
import { pessoa } from './donos.js';
import { alturaDa, fecharCompra, lerCorpo, minha, pedirCompra, venderPara } from './negocio.js';

export const RELAYS_FEIRA = ['wss://relay.primal.net', 'wss://nos.lol', 'wss://relay.damus.io'];
export const KIND_ANUNCIO = 30747, KIND_CONVERSA = 24748;
const MAXIMO = 21e6 * 1e8, MAX_TEXTO = 7000, HEX64 = /^[0-9a-f]{64}$/;
export const precoValido = (p) => Number.isSafeInteger(p) && p >= MIN_RAIZ_NOS && p <= MAXIMO;

/** Evento bem formado e assinado por quem diz ser. */
export async function eventoValido(e) {
  try {
    if (![KIND_ANUNCIO, KIND_CONVERSA].includes(e?.kind) || !HEX64.test(e.id) || !HEX64.test(e.pubkey) || !/^[0-9a-f]{128}$/.test(e.sig) || typeof e.content !== 'string' || e.content.length > MAX_TEXTO || !Number.isSafeInteger(e.created_at) || !Array.isArray(e.tags) || e.tags.length > 4) return false;
    const id = await sha256(textEncoder.encode(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])));
    return toHex(id) === e.id && globalThis.nobleSchnorr.schnorr.verify(fromHex(e.sig), id, fromHex(e.pubkey));
  } catch { return false; }
}
const tag = (e, n) => e.tags.find((x) => x?.[0] === n)?.[1];
/** A moeda oferecida é mesmo de quem pede? Sem isso, qualquer um travaria uma venda apontando a moeda de outra pessoa. */
export async function conferirProva(u, b) {
  const n = nivelDoTipo(u.type); if (!n || b.length !== 32 + n * 32) return false;
  return toHex(await raizDoCaminho(await folhaRaiz(u.chave, b.slice(0, 32)), u.chave, Array.from({ length: n }, (_, k) => b.slice(32 + k * 32, 64 + k * 32)), u.type)) === toHex(u.addr);
}

export class Feira {
  /** guarda: { get(chave), set(chave, valor) } do aparelho. publicar(bytes): põe o pagamento na rede. */
  constructor({ wallet, chain, posse, guarda, publicar, rede, taxa = () => 5000, relays = RELAYS_FEIRA, WS = globalThis.WebSocket, espera = 25_000, mudou = () => {}, agora = () => Date.now() }) {
    Object.assign(this, { w: wallet, chain, posse, guarda, publicar, taxa, relays, WS, espera, mudou, agora, tema: `blokita-${rede}` });
    this.vivos = new Set(); this.anuncios = new Map(); this.vistos = new Set(); this.conversas = new Map(); this.minhas = new Map(Object.entries(guarda.get('blokita.vendas') ?? {}).map(([h, p]) => [+h, p])); this.atendidos = new Map(Object.entries(guarda.get('blokita.atendidos') ?? {})); this.cota = 60; this.ultima = agora(); this.fila = Promise.resolve();
  }
  async abrir() { this.aberta = true; if (this.w?.master) this.voz = await this.w.vozDoMercado(); await this.posse.atualizar(this.chain); if (!this.aberta) return; for (const u of this.relays) this.#liga(u, 0); }
  fechar() { this.aberta = false; for (const ws of this.vivos) try { ws.close(); } catch { /* já fechada */ } this.vivos.clear(); for (const c of this.conversas.values()) c.falha(new Error('fechado')); }
  #liga(url, vez) {
    if (!this.aberta) return; let ws, caiu = false; const volta = () => { if (caiu) return; caiu = true; this.vivos.delete(ws); this.mudou(); if (this.aberta) setTimeout(() => this.#liga(url, vez + 1), Math.min(60_000, 2000 * 2 ** vez)); };
    try { ws = new this.WS(url); } catch { return volta(); }
    ws.onopen = () => {
      vez = 0; this.vivos.add(ws); this.#pergunta(ws);
      if (this.voz) ws.send(JSON.stringify(['REQ', 'eu', { kinds: [KIND_CONVERSA], '#p': [this.voz.pub], since: Math.floor(this.agora() / 1000) - 30 }]));
      void this.reanunciar(); this.mudou();
    };
    ws.onmessage = (m) => { this.fila = this.fila.then(() => this.#ouve(m.data)).catch(() => {}); }; ws.onclose = ws.onerror = volta;
  }
  /** Só pergunta pelas vozes que a cadeia mostra: anúncio falso não ocupa lugar na resposta. */
  #pergunta(ws) { const v = [...new Set([...(this.posse.donos?.pecas.values() ?? [])].map((p) => p.voz).filter(Boolean))].slice(-1000); if (v.length) try { ws.send(JSON.stringify(['REQ', 'feira', { kinds: [KIND_ANUNCIO], authors: v, limit: 1000 }])); } catch { /* cai e volta */ } }
  /** Chame a cada bloco novo: há vozes novas, peças vendidas e âncoras que ficaram prontas. */
  async bloco() { await this.posse.atualizar(this.chain); for (const ws of this.vivos) this.#pergunta(ws); await this.reanunciar(); this.mudou(); }
  async #ouve(t) {
    if (!this.aberta || typeof t !== 'string' || t.length > MAX_TEXTO + 1500) return; let d; try { d = JSON.parse(t); } catch { return; } const e = d?.[0] === 'EVENT' ? d[2] : null; if (!e || typeof e.id !== 'string' || this.vistos.has(e.id)) return;
    // Conferir assinatura custa: ninguém trava o aparelho com lixo. Anúncio de voz que não fala por peça nenhuma nem é conferido.
    const h = e.kind === KIND_ANUNCIO ? Number(tag(e, 'd')) : null; if (h !== null && this.posse.donos?.pecas.get(h)?.voz !== e.pubkey) return;
    const a = this.agora(); this.cota = Math.min(60, this.cota + (a - this.ultima) / 50); this.ultima = a; if (this.cota < 1) return; this.cota--;
    if (!await eventoValido(e)) return; this.vistos.add(e.id); if (this.vistos.size > 2000) this.vistos.delete(this.vistos.values().next().value);
    let x; try { x = JSON.parse(e.content); } catch { return; }
    if (h !== null) { const v = this.anuncios.get(h); if (tag(e, 't') !== this.tema || e.created_at * 1000 > a + 600_000 || (v && v.voz === e.pubkey && v.quando >= e.created_at)) return; this.anuncios.set(h, { h, preco: x.preco, ancora: x.ancora, voz: e.pubkey, quando: e.created_at }); return this.mudou(); }
    if (tag(e, 'p') !== this.voz?.pub || Math.abs(e.created_at * 1000 - a) > 600_000) return;
    if (x.tipo === 'pedido') return this.#atende(e.pubkey, x);
    const c = this.conversas.get(x.id); if (c && c.voz === e.pubkey) { this.conversas.delete(x.id); if (x.tipo === 'assinado' && typeof x.sig === 'string') c.ok(x.sig); else c.falha(new Error(x.motivo === 'preco' ? 'O preço mudou. Veja o anúncio de novo.' : 'O vendedor não concluiu a venda agora')); }
  }
  async #manda(kind, tags, dado) { const ev = await makeEvent(this.voz.sk, kind, tags, JSON.stringify(dado), Math.floor(this.agora() / 1000)); this.vistos.add(ev.id); const t = JSON.stringify(['EVENT', ev]); let n = 0; for (const ws of this.vivos) try { ws.send(t); n++; } catch { /* outro relay leva */ } return n; }

  // ---------- vender
  /** Peças à venda de verdade agora: a voz e a âncora do anúncio são as que a cadeia mostra. */
  vitrine() { const d = this.posse.donos; if (!d) return []; return [...this.anuncios.values()].filter((v) => { const p = d.pecas.get(v.h); return p && precoValido(v.preco) && p.voz === v.voz && p.ancora === v.ancora && d.aVenda(v.h, p.dono, alturaDa(this.chain)); }).sort((a, b) => b.h - a.h); }
  #salva() { this.guarda.set('blokita.vendas', Object.fromEntries(this.minhas)); }
  async anunciar(h, preco) {
    const d = await this.posse.atualizar(this.chain), p = d.pecas.get(h); if (!p || !minha(this.w, p.dono)) throw new Error('Esta Blokita não é sua'); if (!precoValido(preco)) throw new Error('O preço mínimo é 0,01 BLUN');
    if (!d.aVenda(h, p.dono, alturaDa(this.chain)) || p.voz !== this.voz.pub) throw new Error('Esta Blokita ainda não está pronta para vender');
    this.minhas.set(h, { preco, ancora: p.ancora }); this.#salva(); await this.#anuncia(h);
  }
  async retirar(h) { const v = this.minhas.get(h); this.minhas.delete(h); this.#salva(); if (v) await this.#anuncia(h, { preco: 0, ancora: v.ancora }); }
  /** Relógio de 1 s: dois anúncios no mesmo segundo teriam a mesma data, e o relay guardaria qualquer um. */
  async #anuncia(h, v = this.minhas.get(h)) {
    const antes = this.anuncios.get(h)?.quando ?? 0, quando = Math.max(Math.floor(this.agora() / 1000), antes + 1), ev = await makeEvent(this.voz.sk, KIND_ANUNCIO, [['d', String(h)], ['t', this.tema]], JSON.stringify({ preco: v.preco, ancora: v.ancora }), quando);
    this.vistos.add(ev.id); this.anuncios.set(h, { h, preco: v.preco, ancora: v.ancora, voz: this.voz.pub, quando }); for (const ws of this.vivos) try { ws.send(JSON.stringify(['EVENT', ev])); } catch { /* outro relay leva */ } this.mudou();
  }
  /** Ao ligar e depois de cada bloco: repete os anúncios que valem e esquece os de peças que já saíram. */
  async reanunciar() { if (!this.voz) return; const d = await this.posse.atualizar(this.chain); for (const [h, v] of [...this.minhas]) { const p = d.pecas.get(h); if (!p || !minha(this.w, p.dono) || p.ancora !== v.ancora) { this.minhas.delete(h); this.#salva(); } else await this.#anuncia(h); } }
  async #atende(para, x) {
    const nao = (motivo) => this.#manda(KIND_CONVERSA, [['p', para]], { tipo: 'nao', id: x.id, motivo }); if (typeof x.id !== 'string' || x.id.length > 64 || typeof x.corpo !== 'string' || typeof x.prova !== 'string') return;
    const v = this.minhas.get(x.h); if (!v) return nao('fora'); if (x.preco !== v.preco) return nao('preco');
    try {
      const d = await this.posse.atualizar(this.chain), corpo = lerCorpo(fromBase64(x.corpo)), de = corpo.inputs.map((e) => outKey(toHex(e.prevTxid), e.prevIndex)).filter((k) => k !== v.ancora), us = de.map((k) => this.chain.utxo.get(k));
      // Todas as moedas são de um endereço só, e quem pede prova que ele é seu. Quem pediu e sumiu não trava outra venda.
      const quem = us[0] && pessoa(us[0]); if (!us.length || us.some((u) => !u || u.chave === undefined || pessoa(u) !== quem) || !await conferirProva(us[0], fromBase64(x.prova))) return nao('prova');
      // Quem já recebeu a assinatura desta peça pode pedir de novo o mesmo pagamento (a resposta pode ter se perdido). Outro não:
      // quem pega a assinatura e some trava a peça por horas, e não trava duas vezes.
      const chave = `${x.h}|${quem}`, antes = this.atendidos.get(chave); if (antes && antes !== x.corpo) return nao('fora');
      const sig = await venderPara(this.w, this.chain, d, { h: x.h, preco: v.preco }, fromBase64(x.corpo)); this.atendidos.set(chave, x.corpo); this.guarda.set('blokita.atendidos', Object.fromEntries([...this.atendidos].slice(-200))); await this.#manda(KIND_CONVERSA, [['p', para]], { tipo: 'assinado', id: x.id, sig: toBase64(sig) });
    } catch { return nao('erro'); }
  }

  // ---------- comprar
  /** Compra inteira. passo(nome) avisa a tela. Só termina quando o pagamento já está na rede. */
  async comprar(h, preco, passo = () => {}) {
    const v = this.vitrine().find((x) => x.h === h); if (!v || v.preco !== preco) throw new Error('O preço mudou. Veja o anúncio de novo.'); if (!this.vivos.size) throw new Error('Sem conexão com o mercado');
    const d = await this.posse.atualizar(this.chain), taxa = this.taxa(); passo('montando');
    // Pedido que ficou sem resposta é repetido igual: se o vendedor já tinha assinado, a mesma assinatura volta.
    const guardados = this.guarda.get('blokita.pedidos') ?? {}, g = guardados[h], vale = g && g.ancora === v.ancora && g.preco === preco && g.taxa === taxa && lerCorpo(fromBase64(g.corpo)).inputs.every((e) => this.chain.utxo.has(outKey(toHex(e.prevTxid), e.prevIndex)));
    const pedido = vale ? fromBase64(g.corpo) : await pedirCompra(this.w, this.chain, d, { h, preco, taxa }); this.guarda.set('blokita.pedidos', { ...guardados, [h]: { ancora: v.ancora, preco, taxa, corpo: toBase64(pedido) } });
    const primeira = lerCorpo(pedido).inputs[1], prova = await this.w.provaDaMoeda(this.chain, outKey(toHex(primeira.prevTxid), primeira.prevIndex)), id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    passo('vendedor'); const sig = await new Promise((ok, falha) => {
      const t = setTimeout(() => { this.conversas.delete(id); falha(new Error('O vendedor não está com a Blokun aberta agora. Nada saiu da sua carteira.')); }, this.espera), fim = (f) => (r) => { clearTimeout(t); f(r); };
      this.conversas.set(id, { voz: v.voz, ok: fim(ok), falha: fim(falha) }); void this.#manda(KIND_CONVERSA, [['p', v.voz]], { tipo: 'pedido', id, h, preco, corpo: toBase64(pedido), prova: toBase64(prova) });
    });
    passo('enviando'); const p = await fecharCompra(this.w, this.chain, await this.posse.atualizar(this.chain), { h, preco, taxa }, pedido, fromBase64(sig)); await this.publicar(p.bytes, p.txidHex); return p;
  }
}
