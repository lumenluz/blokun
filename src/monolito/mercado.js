// O que a Carteira mostra das Blokitas: as minhas, as que estão à venda e em que passo está cada uma. As regras são de
// donos.js e os pagamentos, de negocio.js. Aqui fica o ritmo: ler a cadeia, buscar as provas da pool e enviar.
import { powHash } from '../core/block.js';
import { fromBase64, toHex } from '../core/bytes.js';
import { KIND_PROVA, donoPelaProva } from '../pool/prova.js';
import { CONFIRMA, ESPERA, lerAceite, lerDesafio } from './donos.js';
import { abrirJogada, aceitar, aceiteNaFila, apostaNaFila, desafiar, firme, meuLugar, pagarAposta, ULTIMO_ACEITE } from './duelo.js';
import { Posse, alturaDa, anunciar, ancorar, compraDe, concluir, minha, minhasPecas, reservar, saldoDeRaiz } from './negocio.js';

const alvoDe = (bits) => BigInt(bits & 0x7fffff) << BigInt(8 * ((bits >>> 24) - 3));
export class Mercado {
  /** provas(hexes): conteúdos das provas da pool para esses blocos, em bytes. */
  constructor({ wallet, chain, taxa, provas = async () => [], mudou = () => {} }) { Object.assign(this, { w: wallet, chain, taxa, provas, mudou }); this.posse = null; this.graus = new Map(); this.pedidas = new Map(); }
  get donos() { return this.posse?.donos ?? null; }
  /** Já nasceu alguma? Antes disso a tela mostra a espera. */
  get nasceu() { return !!this.donos?.pecas.size; }
  async atualizar() {
    const { estado, ativaEm } = this.chain.estadoRaiz(); if (!this.chain.net.raiz || estado !== 'ativa') { this.posse = null; return null; }
    if (this.posse?.inicio !== ativaEm) this.posse = new Posse({ inicio: ativaEm, forca: (h) => this.grau(h) });
    let d = await this.posse.atualizar(this.chain); if (await this.#buscarProvas()) d = await this.posse.atualizar(this.chain);
    this.w.ancoras = new Set([...d.ancoras].filter(([, p]) => minha(this.w, p.dono)).map(([k]) => k)); this.mudou(); return d;
  }
  /** Bloco da pool sem prova não tem dono ainda. Pede de novo, no máximo a cada minuto por bloco. */
  async #buscarProvas() {
    const agora = Date.now(), falta = [...this.posse.semProva].filter(([hex]) => agora - (this.pedidas.get(hex) ?? 0) > 60_000).slice(-100); if (!falta.length) return false; for (const [hex] of falta) this.pedidas.set(hex, agora); let novas = 0;
    const porPedido = new Map(falta); for (const { hex, bytes } of await this.provas([...porPedido.keys()]).catch(() => [])) { if (!porPedido.has(hex)) continue; try { this.posse.prova(hex, await donoPelaProva(bytes, this.chain.entries.get(hex).txs[0].tx.coinbase.extra)); novas++; } catch { /* prova que não confere não vale */ } }
    return novas > 0;
  }
  hash(h) { return this.chain.best[h]; }
  bloco(h) { const a = this.chain.entryAt(h).header.time, b = this.chain.entryAt(h - 1).header.time; return { hora: a, demorou: Math.max(0, a - b) }; }
  /** Grau de mineração: quantas vezes a prova venceu o alvo. Refeito aqui, uma vez por bloco. */
  grau(h) { const hex = this.hash(h); if (!this.graus.has(hex)) { const e = this.chain.entries.get(hex); this.graus.set(hex, powHash(e.bytes.subarray(0, 81), this.chain.net).then((x) => Number(alvoDe(e.header.bits) * 100000n / BigInt('0x' + toHex(x))) / 100000)); } return this.graus.get(hex); }
  #naFila(h, quem) { return [...this.chain.mempool.values()].some((m) => { const d = m.tx.devolucao?.addr; return quem(m) && d && String.fromCharCode(...d.slice(0, 14)) === 'BLOKUN/VENDA/1' && Number(new DataView(d.buffer, d.byteOffset).getBigUint64(14)) === h; }); }
  minhas() { const d = this.donos; return d ? minhasPecas(this.w, d).sort((a, b) => b.h - a.h).map((p) => ({ h: p.h, ...this.situacao(p) })) : []; }
  /** { fase, preco?, faltam? } da minha peça: 'enviando' | 'duelo' | 'reservada' | 'mudando' | 'venda' | 'livre'. */
  situacao(p) {
    const d = this.donos, v = p.venda; if (this.#naFila(p.h, () => true)) return { fase: 'enviando', preco: v?.preco }; if (p.duelo) return { fase: 'duelo' };
    if (d.reservada(p)) return { fase: 'reservada', preco: v.preco, pago: v.reserva.pago, faltam: v.reserva.altura + ESPERA - d.altura };
    if (v?.muda) return { fase: 'mudando', preco: v.preco, novo: v.muda.preco, faltam: v.muda.vale - d.altura }; return v ? { fase: 'venda', preco: v.preco } : { fase: 'livre' };
  }
  /** À venda por outras pessoas. As que eu reservei vêm primeiro: têm prazo. */
  vitrine() {
    const d = this.donos; if (!d) return []; const peso = { pagar: 0, tarde: 0, confirmando: 1, enviada: 1, livre: 2, reservada: 3 };
    return [...d.anunciadas].filter((p) => !minha(this.w, p.dono)).map((p) => ({ h: p.h, preco: p.venda.preco, ...compraDe(this.w, this.chain, d, p.h) })).sort((a, b) => peso[a.fase] - peso[b.fase] || a.preco - b.preco || b.h - a.h);
  }
  // ---------- duelos
  #meu(m) { return m.tx.inputs.every((e) => { const u = this.chain.utxo.get(`${toHex(e.prevTxid)}:${e.prevIndex}`); return u && this.w.isMine(u.addrHex ?? toHex(u.addr)); }); }
  /** Minhas cartas para o duelo. estado: 'pronta' | 'preparando' | 'falta' | 'saldo'. faltam: blocos até ficar pronta. */
  mao() {
    const d = this.donos; if (!d) return []; const alt = alturaDa(this.chain), fila = [...this.chain.mempool.values()].filter((m) => this.#meu(m)), saindo = new Set(fila.flatMap((m) => m.tx.inputs.map((e) => `${toHex(e.prevTxid)}:${e.prevIndex}`))), marcas = new Set(fila.filter((m) => m.tx.version === 2).map((m) => m.tx.outputs.at(-1).value - 1_000_000));
    const livres = saldoDeRaiz(this.w, this.chain, d), novas = this.w.coins(this.chain).immature.filter((u) => u.chave !== undefined && !d.ancoras.has(u.key)), de = (l, dono) => l.filter((u) => `${u.type}:${u.addrHex}` === dono);
    // preparar gasta uma moeda do endereço que achou a peça: se ela ainda está confirmando, a tela diz quanto falta
    const saldo = (dono) => { if (de(livres, dono).length) return { estado: 'falta' }; const n = de(novas, dono); return { estado: 'saldo', faltam: n.length ? Math.max(1, Math.min(...n.map((u) => u.height + (u.coinbase ? Math.max(CONFIRMA, this.chain.net.coinbaseMaturity) : CONFIRMA) - 1 - d.altura))) : 0 }; };
    return minhasPecas(this.w, d).filter((p) => !p.duelo && !p.venda).map((p) => { const k = d.pronta(p.h, p.dono, alt), moeda = p.nova?.moeda ?? p.ancora; if (k && !saindo.has(k)) return { h: p.h, dono: p.dono, estado: 'pronta' };
      if (marcas.has(p.h)) return { h: p.h, dono: p.dono, estado: 'preparando', faltam: CONFIRMA + 1 }; if (!moeda || (k && saindo.has(k))) return { h: p.h, dono: p.dono, ...saldo(p.dono) }; return { h: p.h, dono: p.dono, estado: 'preparando', faltam: Math.max(1, p.nova ? p.nova.vale - d.altura : CONFIRMA - (d.altura + 1 - alt(moeda))) }; }).sort((a, b) => b.h - a.h);
  }
  /** Desafios de outras pessoas que ainda dá tempo de aceitar. */
  desafios() { const d = this.donos; return d ? d.duelos.filter((q) => !q.fim && !q.lados[1] && !minha(this.w, q.lados[0]) && d.altura - q.criou <= ULTIMO_ACEITE && !aceiteNaFila(this.chain, q.id)).map((q) => ({ id: q.id, tipo: q.tipo, cartas: q.cartas, aposta: q.aposta, mesa: q.mesa[0], dono: q.lados[0], faltam: ULTIMO_ACEITE + 1 - (d.altura - q.criou) })).reverse() : []; }
  /** fase: 'enviando' | 'aberto' | 'confirmando' | 'abrir' | 'esperando' | 'pagar' | 'receber' | 'fim'. */
  meusDuelos() {
    const d = this.donos; if (!d) return []; const l = [];
    for (const m of this.chain.mempool.values()) if (m.tx.version === 2 && this.#meu(m)) { const c = lerDesafio(m.tx.devolucao), a = c ? null : lerAceite(m.tx.devolucao), q = a && d.duelos.find((x) => x.id.startsWith(a)); if (c || q) l.push({ id: q?.id ?? 'fila', eu: c ? 0 : 1, tipo: (c ?? q).tipo, cartas: (c ?? q).cartas, aposta: (c ?? q).aposta, fase: 'enviando' }); }
    for (const q of [...d.duelos].reverse()) {
      const eu = meuLugar(this.w, q); if (eu < 0) continue; const x = { id: q.id, eu, tipo: q.tipo, cartas: q.cartas, aposta: q.aposta, mesa: q.mesa, jogadas: q.jogadas, graus: q.graus, placar: q.placar, como: q.como, perdidas: q.perdidas, deve: q.deve, lados: q.lados, faltam: (q.deve?.desde ?? q.abriu) + ESPERA - d.altura }, s = this.w.jogadaDe(q.lacres[eu]);
      if (q.fim) x.fase = 'fim'; else if (!q.lados[1]) x.fase = 'aberto';
      else if (q.deve) { x.valor = q.deve.valor; x.fase = q.deve.quem !== eu ? 'receber' : apostaNaFila(this.w, this.chain, q) ? 'enviando' : firme(d, q) ? 'pagar' : 'confirmando'; }
      else x.fase = q.jogadas[eu] ? 'esperando' : s && [...this.chain.mempool.values()].some((m) => m.tx.version === 2 && m.tx.devolucao && toHex(m.tx.devolucao.addr) === s) ? 'enviando' : firme(d, q) ? 'abrir' : 'confirmando';
      // o troco do próprio duelo leva 12 blocos para poder ser gasto: até lá, quem não tem outra moeda ainda não consegue agir
      if (x.fase === 'abrir' || x.fase === 'pagar') { const precisa = (x.fase === 'pagar' ? x.valor : 1_000_000) + this.taxa, livre = saldoDeRaiz(this.w, this.chain, d).filter((u) => `${u.type}:${u.addrHex}` === q.lados[eu]).reduce((s_, u) => s_ + u.value, 0), nova = Math.max(0, ...[...this.w.coins(this.chain).immature].filter((u) => `${u.type}:${u.addrHex}` === q.lados[eu]).map((u) => u.height)); if (livre < precisa && nova) { x.fase = 'troco'; x.prazo = x.faltam; x.faltam = Math.max(1, nova + CONFIRMA - 1 - d.altura); } }
      l.push(x);
    } return l;
  }
  async #envia(p) { const r = await this.chain.addTx(p.bytes); if (!['aceita', 'duplicada', 'confirmada'].includes(r.status)) throw new Error(r.reason || 'Não foi possível enviar.'); this.mudou(); return p; }
  async #faz(f, ...a) { const d = await this.atualizar(); if (!d) throw new Error('Este tipo de endereço ainda não está ativo na rede'); return this.#envia(await f(this.w, this.chain, d, ...a, this.taxa)); }
  anunciar(h, preco) { return this.#faz(anunciar, h, preco); }
  retirar(h) { return this.#faz(anunciar, h, 0); }
  reservar(h, preco) { return this.#faz(reservar, h, preco); }
  concluir(h) { return this.#faz(concluir, h); }
  desafiar(regra, jogada, mesa) { return this.#faz(desafiar, regra, jogada, mesa); }
  aceitar(q, jogada, mesa) { return this.#faz(aceitar, q, jogada, mesa); }
  #duelo(f, id) { return this.#faz((w, c, d, t) => f(w, c, d, d.duelos.find((q) => q.id === id) ?? (() => { throw new Error('Este duelo não está mais na cadeia'); })(), t)); }
  abrir(id) { return this.#duelo(abrirJogada, id); }
  pagar(id) { return this.#duelo(pagarAposta, id); }
  preparar(h) { return this.#faz(ancorar, h); }
}
/** Provas guardadas no relay da Blokun. Uma conexão curta por pedido. */
export const provasDoRelay = (rede, { url = 'wss://relay.blokun.org', WS = globalThis.WebSocket, prazo = 12_000 } = {}) => (hexes) => new Promise((ok) => {
  const achadas = []; let ws; const fim = () => { clearTimeout(t); try { ws.close(); } catch { /* já fechada */ } ok(achadas); }, t = setTimeout(fim, prazo);
  try { ws = new WS(url); } catch { return fim(); } ws.onerror = ws.onclose = fim; ws.onopen = () => ws.send(JSON.stringify(['REQ', 'provas', { kinds: [KIND_PROVA], '#t': [rede], '#x': hexes }]));
  ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d[0] === 'EOSE') fim(); else if (d[0] === 'EVENT') achadas.push({ hex: d[2].tags.find((x) => x[0] === 'x')[1], bytes: fromBase64(d[2].content) }); } catch { /* mensagem estranha: ignora */ } };
});
