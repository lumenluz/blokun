// O que a Carteira mostra das Blokitas: as minhas, as que estão à venda e em que passo está cada uma. As regras são de
// donos.js e os pagamentos, de negocio.js. Aqui fica o ritmo: ler a cadeia, buscar as provas da pool e enviar.
import { powHash } from '../core/block.js';
import { fromBase64, fromHex, toHex } from '../core/bytes.js';
import { KIND_PROVA, donoPelaProva } from '../pool/prova.js';
import { ESPERA, lacre, lerPasso } from './rodada.js';
import { FICHA, FICHAS, assinarAceite, assinarJogada, assinarMesa, assinarPagamento, lacrar, podeJogar, preparo, separarFichas, trazerCarta, trazerSaldo } from './duelo.js';
import { Posse, anunciar, compraDe, concluir, minha, minhasPecas, reservar } from './negocio.js';

const alvoDe = (bits) => BigInt(bits & 0x7fffff) << BigInt(8 * ((bits >>> 24) - 3));
export class Mercado {
  /** provas(hexes): conteúdos das provas da pool para esses blocos, em bytes. */
  constructor({ wallet, chain, taxa, provas = async () => [], mudou = () => {} }) { Object.assign(this, { w: wallet, chain, taxa, provas, mudou }); this.posse = null; this.graus = new Map(); this.pedidas = new Map(); /** Duelos com a tela aberta: a partida cuida deles, e o vigia não repete o pagamento. */ this.jogando = new Set(); }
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
  /** O bloco foi achado pela pool? */
  daPool(h) { return String.fromCharCode(...this.chain.entryAt(h).txs[0].tx.coinbase.extra.slice(0, 4)) === 'BKP1'; }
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
  // ---------- duelos na hora
  /** Como tudo fica quando a fila entrar num bloco. Refeita só quando a fila ou a cadeia mudam. */
  async previa() {
    const d = this.donos; if (!d) throw new Error('Este tipo de endereço ainda não está ativo na rede'); const k = `${d.altura}:${this.posse.hex}:${this.chain.mempool.mudancas}`;
    if (this.vista?.k !== k || this.vista.d !== d) this.vista = { k, d, p: d.previa([...this.chain.mempool.values()].flatMap((m) => { const de = m.tx.version === 2 && m.tx.devolucao ? m.tx.inputs.map((e) => this.chain._findOutput(`${toHex(e.prevTxid)}:${e.prevIndex}`)) : [null]; return de.every(Boolean) ? [lerPasso({ id: m.txidHex ?? toHex(m.txid), tx: m.tx, de: de.map((o) => ({ type: 1, ...o })) })].filter(Boolean) : []; })) };
    return this.vista.p;
  }
  /** O endereço que joga: o Endereço Raiz atual da carteira. */
  async raizDoJogo() { const r = await this.w.garantirRaiz(this.chain); return { tipo: r.tipo, addr: r.addr, nome: `${r.tipo}:${r.addr}` }; }
  /** Tudo o que a arena precisa saber antes do duelo. */
  async arena() {
    const d = await this.atualizar(); if (!d?.pecas.size) return { ativa: false }; const r = await this.raizDoJogo(), v = await this.previa(), prep = preparo(this.w, this.chain, d, r.nome, this.taxa), livres = v.rodadas.de(r.nome), firmes = new Set(d.mao(r.nome).map((p) => p.h));
    const fora = minhasPecas(this.w, d).filter((p) => p.dono !== r.nome && !p.venda && !p.duelo).map((p) => p.h);
    return { ativa: true, ...prep, alvo: FICHAS, ficha: FICHA, taxa: this.taxa, preparado: prep.fichas >= 2 || (!prep.vindo && prep.fichas + prep.grandes >= 2 && prep.saldo < FICHAS * FICHA + this.taxa), fora, ocupado: v.rodadas.ativo.has(r.nome), cartas: livres.map((h) => ({ h, pendente: !firmes.has(h) })) };
  }
  /** Separa as fichas e traz as cartas de outros endereços meus. Tudo volta a poder ser gasto em 12 blocos. */
  async preparar() {
    const d = await this.atualizar(); if (!d) throw new Error('Este tipo de endereço ainda não está ativo na rede'); const r = await this.raizDoJogo(), prep = preparo(this.w, this.chain, d, r.nome, this.taxa); let fez = 0;
    // primeiro as cartas: cada uma usa a moeda do endereço que a achou, e separar as fichas poderia gastá-la
    for (const p of minhasPecas(this.w, d)) if (p.dono !== r.nome && !p.venda && !p.duelo) { const x = await trazerCarta(this.w, this.chain, d, p.h, r, this.taxa).catch((e) => { if (/insuficiente|ainda está mudando/.test(e.message)) return null; throw e; }); if (x) { await this.#envia(x); fez++; } }
    const falta = FICHAS - prep.fichas - prep.vindo; if (falta > 0) { let x = await separarFichas(this.w, this.chain, d, r, falta, this.taxa); if (!x && !fez && !prep.vindo) x = await trazerSaldo(this.w, this.chain, r, this.taxa); if (x) { await this.#envia(x); fez++; } }
    if (!fez) throw new Error(falta > 0 ? 'Faltam 0,4 BLUN liberados para separar as fichas' : 'Está tudo pronto ou a caminho'); return fez;
  }
  /** Fecha a jogada. Depois daqui o rival vê o lacre, nunca as cartas. */
  async lacrar(regra, jogada) { const d = await this.atualizar(), r = await this.raizDoJogo(), nao = podeJogar(await this.previa(), r.nome, regra, jogada, preparo(this.w, this.chain, d, r.nome, this.taxa), this.taxa); if (nao) throw new Error(nao); return { ...await lacrar(this.w, jogada), raiz: r.nome }; }
  /** Os pagamentos de uma partida, como partida.js pede. */
  rede(eu) {
    const faz = async (f, ...a) => { const d = this.donos; return (await this.#envia(await f(this.w, this.chain, d, eu, ...a, this.taxa))).txidHex; };
    return { eu, previa: () => this.previa(), forca: (h) => this.grau(h), lacre: async (s) => toHex(await lacre(fromHex(s))), guardar: (l, s) => this.w.guardarJogada(l, s), ultimos: async (rival) => { const v = await this.previa(); return [eu, rival].map((q) => this.#ultimo(v, q)); },
      mesa: async (regra) => { const id = await faz(assinarMesa, regra); this.jogando.add(id); return id; }, aceite: (id) => { this.jogando.add(id); return faz(assinarAceite, id); }, jogada: async (s, deve) => { const d = this.donos; return (await this.#envia(await assinarJogada(this.w, this.chain, d, eu, s, this.taxa, deve))).txidHex; } };
  }
  /** O último duelo dessa pessoa, se ele ainda não terminou dentro de um bloco. */
  #ultimo(v, q) { const x = [...v.rodadas.duelos.values()].filter((d) => d.lados.includes(q)).at(-1); return x && !this.donos.rodadas.duelos.get(x.id)?.fim ? x.id : null; }
  /** O rival pode mesmo jogar isto? Olha só o que é público: quantas Blokitas livres ele tem. */
  async rivalPode(rival, cartas) { const v = await this.previa(); return !v.rodadas.ativo.has(rival) && v.rodadas.de(rival).length >= cartas; }
  /**
   * Termina o que ficou no meio: app fechado, queda, rival que sumiu. Mostra a minha jogada, mostra a do rival se ele a abriu
   * só para mim, e paga o que devo. Não pede senha de novo: a pessoa já autorizou este duelo inteiro.
   */
  async cuidar() {
    const d = this.donos; if (!d || this.cuidando || !this.w.master) return 0; this.cuidando = true; let fez = 0;
    try {
      const v = await this.previa(); for (const x of v.rodadas.duelos.values()) { const k = x.lados.findIndex((q) => q && minha(this.w, q)); if (k < 0 || x.fim || !x.lados[1] || this.jogando.has(x.id)) continue; const eu = x.lados[k], velho = d.altura - x.abriu >= 1, faz = async (p) => { await this.#envia(await p); fez++; };
        for (const q of [k, 1 - k]) { const s = !x.jogadas[q] && this.w.jogadaDe(x.lacres[q]); if (s && (q === k || velho)) await faz(assinarJogada(this.w, this.chain, d, eu, s, this.taxa)); }
        if (x.deve?.quem === k && !x.pagos.some((p) => p.saidas.some(([, n]) => n === x.deve.valor))) await faz(assinarPagamento(this.w, this.chain, d, eu, x.id, { valor: x.deve.valor, para: x.lados[1 - k] }, this.taxa)); }
    } catch { /* sem ficha livre agora: tenta de novo no próximo bloco */ } finally { this.cuidando = false; } return fez;
  }
  /** Os meus duelos, do mais novo ao mais velho. fase: 'pendente' | 'esperando' | 'pagar' | 'receber' | 'fim'. */
  async meusDuelos() {
    const d = this.donos; if (!d) return []; const v = await this.previa(); return [...v.rodadas.duelos.values()].flatMap((x) => {
      const eu = x.lados.findIndex((q) => q && minha(this.w, q)); if (eu < 0) return []; const certo = d.rodadas.duelos.get(x.id);
      return [{ id: x.id, eu, tipo: x.tipo, cartas: x.cartas, aposta: x.aposta, jogadas: x.jogadas, placar: x.placar, como: x.como, perdidas: x.perdidas, deve: x.deve, pendente: !certo?.fim, faltam: Math.max(0, (x.deve?.desde ?? x.abriu) + ESPERA - d.altura), fase: x.fim ? 'fim' : !x.lados[1] ? 'pendente' : x.deve ? (x.deve.quem === eu ? 'pagar' : 'receber') : x.jogadas[eu] ? 'esperando' : 'pendente' }];
    }).reverse();
  }
  async #envia(p) { const r = await this.chain.addTx(p.bytes); if (!['aceita', 'duplicada', 'confirmada'].includes(r.status)) throw new Error(r.reason || 'Não foi possível enviar.'); this.mudou(); return p; }
  async #faz(f, ...a) { const d = await this.atualizar(); if (!d) throw new Error('Este tipo de endereço ainda não está ativo na rede'); return this.#envia(await f(this.w, this.chain, d, ...a, this.taxa)); }
  anunciar(h, preco) { return this.#faz(anunciar, h, preco); }
  retirar(h) { return this.#faz(anunciar, h, 0); }
  reservar(h, preco) { return this.#faz(reservar, h, preco); }
  concluir(h) { return this.#faz(concluir, h); }
}
/** Provas guardadas no relay da Blokun. Uma conexão curta por pedido. */
export const provasDoRelay = (rede, { url = 'wss://relay.blokun.org', WS = globalThis.WebSocket, prazo = 12_000 } = {}) => (hexes) => new Promise((ok) => {
  const achadas = []; let ws; const fim = () => { clearTimeout(t); try { ws.close(); } catch { /* já fechada */ } ok(achadas); }, t = setTimeout(fim, prazo);
  try { ws = new WS(url); } catch { return fim(); } ws.onerror = ws.onclose = fim; ws.onopen = () => ws.send(JSON.stringify(['REQ', 'provas', { kinds: [KIND_PROVA], '#t': [rede], '#x': hexes }]));
  ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d[0] === 'EOSE') fim(); else if (d[0] === 'EVENT') achadas.push({ hex: d[2].tags.find((x) => x[0] === 'x')[1], bytes: fromBase64(d[2].content) }); } catch { /* mensagem estranha: ignora */ } };
});
