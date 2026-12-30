// O que a Carteira mostra das Blokitas: as minhas, as que estão à venda e em que passo está cada uma. As regras são de
// donos.js e os pagamentos, de negocio.js. Aqui fica o ritmo: ler a cadeia, buscar as provas da pool e enviar.
import { powHash } from '../core/block.js';
import { fromBase64, toHex } from '../core/bytes.js';
import { KIND_PROVA, donoPelaProva } from '../pool/prova.js';
import { ESPERA } from './donos.js';
import { Posse, anunciar, ancorar, compraDe, concluir, minha, minhasPecas, reservar } from './negocio.js';

const alvoDe = (bits) => BigInt(bits & 0x7fffff) << BigInt(8 * ((bits >>> 24) - 3));
export class Mercado {
  /** provas(hexes): conteúdos das provas da pool para esses blocos, em bytes. */
  constructor({ wallet, chain, taxa, provas = async () => [], mudou = () => {} }) { Object.assign(this, { w: wallet, chain, taxa, provas, mudou }); this.posse = null; this.graus = new Map(); this.pedidas = new Map(); }
  get donos() { return this.posse?.donos ?? null; }
  /** Já nasceu alguma? Antes disso a tela mostra a espera. */
  get nasceu() { return !!this.donos?.pecas.size; }
  async atualizar() {
    const { estado, ativaEm } = this.chain.estadoRaiz(); if (!this.chain.net.raiz || estado !== 'ativa') { this.posse = null; return null; }
    if (this.posse?.inicio !== ativaEm) this.posse = new Posse({ inicio: ativaEm });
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
  async #envia(p) { const r = await this.chain.addTx(p.bytes); if (!['aceita', 'duplicada', 'confirmada'].includes(r.status)) throw new Error(r.reason || 'Não foi possível enviar.'); this.mudou(); return p; }
  async #faz(f, ...a) { const d = await this.atualizar(); if (!d) throw new Error('Este tipo de endereço ainda não está ativo na rede'); return this.#envia(await f(this.w, this.chain, d, ...a, this.taxa)); }
  anunciar(h, preco) { return this.#faz(anunciar, h, preco); }
  retirar(h) { return this.#faz(anunciar, h, 0); }
  reservar(h, preco) { return this.#faz(reservar, h, preco); }
  concluir(h) { return this.#faz(concluir, h); }
  preparar(h) { return this.#faz(ancorar, h); }
}
/** Provas guardadas no relay da Blokun. Uma conexão curta por pedido. */
export const provasDoRelay = (rede, { url = 'wss://relay.blokun.org', WS = globalThis.WebSocket, prazo = 12_000 } = {}) => (hexes) => new Promise((ok) => {
  const achadas = []; let ws; const fim = () => { clearTimeout(t); try { ws.close(); } catch { /* já fechada */ } ok(achadas); }, t = setTimeout(fim, prazo);
  try { ws = new WS(url); } catch { return fim(); } ws.onerror = ws.onclose = fim; ws.onopen = () => ws.send(JSON.stringify(['REQ', 'provas', { kinds: [KIND_PROVA], '#t': [rede], '#x': hexes }]));
  ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d[0] === 'EOSE') fim(); else if (d[0] === 'EVENT') achadas.push({ hex: d[2].tags.find((x) => x[0] === 'x')[1], bytes: fromBase64(d[2].content) }); } catch { /* mensagem estranha: ignora */ } };
});
