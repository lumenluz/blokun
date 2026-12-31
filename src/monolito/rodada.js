// O duelo na hora. Os dois jogam com tudo ainda pendente, e os blocos só confirmam. Não é regra de consenso: é uma leitura da
// cadeia, como donos.js. A pergunta que decide o desenho: o que acontece se alguém trocar um pagamento antes do bloco?
//
// 1. Fora da cadeia, cada um mostra ao outro só o lacre da sua jogada.
// 2. Mesa: um jogador assina os DOIS lacres, a aposta e quem é o rival. 3. Aceite: o rival assina o número daquela mesa.
// 4. Só com mesa e aceite à vista cada um abre a jogada. 5. Na aposta em BLUN, quem perdeu paga.
//
// Quem troca a própria mesa muda o número dela, e o aceite não vale. Quem troca o aceite não consegue trocar o lacre, que está
// na mesa assinada pelo outro. Então trapacear só consegue anular: ninguém joga de novo sabendo a jogada do rival.
// As cartas não aparecem antes da hora: enquanto o duelo dura, todas as do endereço ficam travadas. Quem não abre a jogada
// entrega as mais fortes que tinha ao começar.
// A ordem dentro do bloco não muda nada: o que chega cedo espera, e cada mesa diz qual foi o duelo anterior de cada jogador.
import { wotsKeygen } from '../core/wots.js';
import { fromHex, toHex, textEncoder, concatBytes, u64be, readU64be, bytesEqual } from '../core/bytes.js';
import { TIPOS_RAIZ } from '../core/raiz.js';
import { julga, parcelas, grau, jogadaValida } from '../bluncard/regras.js';

/** 0,01 BLUN: o menor pagamento que a rede repassa a um Endereço Raiz. */
export const MARCA = 1_000_000;
/** Prazo, em blocos, para abrir a jogada e para pagar. */
export const ESPERA = 72;
export const MAX_CARTAS = 5;
export const pessoa = (o) => `${o.type}:${toHex(o.addr)}`;
/** Jogada em 32 bytes: 14 de sorteio e, por carta, 3 da altura; os modos em 3 bytes no fim. */
export function fechar(jogada, sal) {
  const s = new Uint8Array(32); s.set(sal.slice(0, 14)); let m = 0;
  jogada.forEach(([h, p], i) => { s.set([h >>> 16, h >>> 8 & 255, h & 255], 14 + i * 3); m |= (p + 1) << i * 2; }); s.set([m >>> 16, m >>> 8 & 255, m & 255], 29); return s;
}
export function abrir(s, cartas) {
  const m = s[29] << 16 | s[30] << 8 | s[31], j = []; for (let i = 0; i < MAX_CARTAS; i++) { const h = s[14 + i * 3] << 16 | s[15 + i * 3] << 8 | s[16 + i * 3], p = (m >>> i * 2 & 3) - 1; if (i < cartas) j.push([h, p]); else if (h || p !== -1) return null; }
  return m >>> MAX_CARTAS * 2 ? null : j;
}
/** Endereço de uso único que guarda a jogada fechada. Quem fez a jogada tem a chave dele: o kostab dali não se perde. */
export const lacre = async (s) => (await wotsKeygen(s, 0)).address;

/** Quanto tempo a mesa espera o aceite entrar num bloco, e o aceite espera a mesa. */
export const JANELA = 12;
const MESA = textEncoder.encode('BLKDUEL3'), ACEITA = textEncoder.encode('BLKACEI3'), PAGA = textEncoder.encode('BLKPAGO3'), ZERO = '0'.repeat(10), MAX_APOSTA = 21e6 * 1e8;
const comeca = (d, marca) => d?.type === 1 && bytesEqual(d.addr.slice(0, 8), marca), curto = (id) => (id ? id.slice(0, 10) : ZERO);
export const apostaValida = (tipo, cartas, aposta) => cartas >= 1 && cartas <= MAX_CARTAS && Number.isSafeInteger(aposta) && (tipo === 'carta' ? aposta === 0 : tipo === 'blun' && aposta >= cartas * MARCA && aposta <= MAX_APOSTA);
/** antes: [número do último duelo meu, número do último do rival] que ainda não estão confirmados, ou null. rival: "tipo:endereço". */
export const mesa = ({ tipo, cartas, aposta = 0, antes = [null, null], rival }) => ({ type: 1, addr: concatBytes(MESA, Uint8Array.of((tipo === 'carta' ? 16 : 0) | cartas), u64be(aposta).slice(1), fromHex(curto(antes[0])), fromHex(curto(antes[1])), fromHex(rival.split(':')[1].slice(0, 12))) });
export const aceita = (id) => ({ type: 1, addr: concatBytes(ACEITA, fromHex(id).slice(0, 24)) });
export const paga = (id) => ({ type: 1, addr: concatBytes(PAGA, fromHex(id).slice(0, 24)) });
export const mostra = (s) => ({ type: 1, addr: s });
export function lerMesa(d) {
  if (!comeca(d, MESA)) return null; const a = d.addr, tipo = a[8] >> 4 === 1 ? 'carta' : a[8] >> 4 === 0 ? 'blun' : null, cartas = a[8] & 15, b = new Uint8Array(8); b.set(a.slice(9, 16), 1); let aposta; try { aposta = Number(readU64be(b, 0)); } catch { return null; }
  return tipo && apostaValida(tipo, cartas, aposta) ? { tipo, cartas, aposta, antes: [toHex(a.slice(16, 21)), toHex(a.slice(21, 26))], rival: toHex(a.slice(26)) } : null;
}
const lerNumero = (d, marca) => (comeca(d, marca) ? toHex(d.addr.slice(8)) : null);
/** O que este pagamento quer dizer num duelo, ou null. Só moedas de um mesmo Endereço Raiz falam por ele. */
export function lerPasso({ id, tx, de }) {
  if (tx.version !== 2 || tx.devolucao?.type !== 1 || !de.length || !de.every((o) => TIPOS_RAIZ.has(o.type))) return null; const quem = pessoa(de[0]); if (de.some((o) => pessoa(o) !== quem)) return null;
  const m = lerMesa(tx.devolucao); if (m) { const [a, b] = tx.outputs; return a && b && (a.type ?? 1) === 1 && (b.type ?? 1) === 1 && !bytesEqual(a.addr, b.addr) ? { que: 'mesa', id, quem, ...m, lacres: [toHex(a.addr), toHex(b.addr)] } : null; }
  if (comeca(tx.devolucao, MESA)) return null; const n = lerNumero(tx.devolucao, ACEITA); if (n) return { que: 'aceite', id, quem, duelo: n };
  const p = lerNumero(tx.devolucao, PAGA), saidas = tx.outputs.map((o) => [pessoa({ type: 1, ...o }), o.value]); if (p) return { que: 'pago', id, quem, duelo: p, saidas };
  return { que: 'jogada', id, quem, s: tx.devolucao.addr, saidas };
}

/** A jogada vale? Cartas que a pessoa tinha ao começar, uma vez cada, e no máximo um Reverte. */
export const jogadaCerta = (j, cartas, mao) => !!j && jogadaValida(j, cartas, (h) => mao.includes(h)) && new Set(j.map(([h]) => h)).size === cartas;
/** O resultado de duas jogadas abertas: quem perde quais cartas, ou quem deve quanto. */
export async function conta({ tipo, cartas, aposta }, jogadas, forca) {
  const lados = await Promise.all(jogadas.map((j) => Promise.all(j.map(async ([h, p]) => ({ h, p, g: grau(await forca(h)) }))))), r = julga(lados), o = { lados, placar: r.placar, perdidas: [[], []], deve: null };
  if (tipo === 'carta') return { ...o, perdidas: [0, 1].map((k) => r.colunas.flatMap((c, i) => (c.perde === k ? [lados[k][i].h] : []))) };
  const ps = parcelas(aposta, cartas), saldo = r.colunas.reduce((t, c, i) => t + (c.perde === 1 ? ps[i] : c.perde === 0 ? -ps[i] : 0), 0), quem = saldo > 0 ? 1 : 0;
  return saldo ? { ...o, deve: { quem, valor: Math.abs(saldo), cartas: lados[quem].map((c) => c.h) } } : o;
}

export class Rodadas {
  #lacres = new Map();
  /** donos: a leitura de posse (pecas, altura, forca, passa). */
  constructor(donos, { lacra = lacre } = {}) { this.donos = donos; this.lacra = lacra; this.fila = []; this.duelos = new Map(); this.ativo = new Map(); }
  get h() { return this.donos.altura; }
  copia(donos) { const c = new Rodadas(donos, { lacra: this.lacra }); c.fila = [...this.fila]; c.ativo = new Map(this.ativo); for (const [id, d] of this.duelos) c.duelos.set(id, { ...d, lados: [...d.lados], mesa: [...d.mesa], jogadas: [...d.jogadas], pagos: [...d.pagos] }); return c; }
  de(quem) { return this.donos.mao(quem).filter((p) => !p.venda && !p.duelo).map((p) => p.h).sort((a, b) => a - b); }
  acha(n) { for (const d of this.duelos.values()) if (d.id.startsWith(n)) return d; return null; }

  /** Os passos de um bloco. O que ainda não tem com o que casar espera; o resultado não depende da ordem em que vieram. */
  async bloco(passos) {
    for (const p of passos) this.fila.push({ ...p, veio: this.h }); this.fila.sort((a, b) => a.veio - b.veio || (a.id < b.id ? -1 : 1));
    await this.anda(); for (const d of [...this.duelos.values()]) if (!d.fim) await this.vence(d); await this.anda();
    this.fila = this.fila.filter((p) => this.h - p.veio < (p.que === 'jogada' || p.que === 'pago' ? ESPERA : JANELA)); for (const [id, d] of this.duelos) if (d.fim && d.fim <= this.h - 1000) this.duelos.delete(id);
  }
  async anda() { for (let mexeu = true; mexeu;) { mexeu = false; for (const p of [...this.fila]) { const r = await this[p.que](p); if (r) { mexeu = true; this.fila.splice(this.fila.indexOf(p), 1); } } } }

  /** O duelo anterior dessa pessoa terminou como os dois viram? null: ainda não dá para saber. Só vale um de que ela participou: o número é curto, e outro duelo poderia imitar o começo. */
  terminou(n, dela) { if (n === ZERO) return true; for (const d of this.duelos.values()) if (d.id.startsWith(n) && d.lados.some((q) => q && dela(q))) return d.fim ? d.valeu : null; return null; }
  mesa(p) {
    const a = this.terminou(p.antes[0], (q) => q === p.quem), b = this.terminou(p.antes[1], (q) => q.split(':')[1].startsWith(p.rival)); if (a === false || b === false) return true; // o de antes foi anulado: as cartas podem não ser as que eles viram
    if (a === null || b === null || this.ativo.has(p.quem)) return false; const cartas = this.de(p.quem); if (cartas.length < p.cartas || p.quem.split(':')[1].startsWith(p.rival)) return false;
    const d = { id: p.id, tipo: p.tipo, cartas: p.cartas, aposta: p.aposta, rival: p.rival, antes: p.antes, lados: [p.quem, null], mesa: [cartas, null], lacres: p.lacres, jogadas: [null, null], pagos: [], criou: this.h, abriu: 0, deve: null, fim: 0, valeu: false };
    this.duelos.set(d.id, d); this.trava(d, 0); return true;
  }
  aceite(p) {
    const d = this.acha(p.duelo); if (!d) return false; if (d.fim || d.lados[1] || !p.quem.split(':')[1].startsWith(d.rival) || p.quem === d.lados[0]) return true;
    if (this.ativo.has(p.quem)) return false; const cartas = this.de(p.quem); if (cartas.length < d.cartas) return false; d.lados[1] = p.quem; d.mesa[1] = cartas; d.abriu = this.h; this.trava(d, 1); return true;
  }
  trava(d, k) { this.ativo.set(d.lados[k], d.id); for (const h of d.mesa[k]) this.donos.pecas.get(h).duelo = d.id; }
  async jogada(p) {
    const abertos = [...this.duelos.values()].filter((d) => d.lados[1] && !d.fim && d.jogadas.includes(null)); if (!abertos.length) return false; const s = toHex(p.s); let l = this.#lacres.get(s); if (!l) { l = toHex(await this.lacra(p.s)); this.#lacres.set(s, l); if (this.#lacres.size > 500) this.#lacres.delete(this.#lacres.keys().next().value); }
    // quem sabe a jogada pode mostrá-la, de qualquer endereço: o lacre já está na mesa, e assim quem perdeu não consegue escondê-la
    for (const d of abertos) for (const k of [0, 1]) if (!d.jogadas[k] && d.lacres[k] === l) { const j = abrir(p.s, d.cartas); d.jogadas[k] = jogadaCerta(j, d.cartas, d.mesa[k]) ? j : 'falsa'; if (d.lados[k] === p.quem) d.pagos.push(p); await this.julga(d); return true; }
    return false;
  }
  pago(p) { const d = this.acha(p.duelo); if (!d || !d.lados[1]) return false; if (d.fim) return true; d.pagos.push(p); this.quita(d); return true; }

  async julga(d) {
    if (!d.jogadas.every(Array.isArray) || d.deve) return; const r = await conta(d, d.jogadas, this.donos.forca); d.placar = r.placar;
    if (d.tipo === 'carta') return this.encerra(d, 'jogado', r.perdidas); if (!r.deve) return this.encerra(d, 'empate'); d.deve = { ...r.deve, desde: this.h }; this.quita(d);
  }
  quita(d) { if (d.deve && d.pagos.some((p) => p.quem === d.lados[d.deve.quem] && p.saidas.some(([para, v]) => para === d.lados[1 - d.deve.quem] && v === d.deve.valor))) this.encerra(d, 'pago'); }
  async fortes(d, k) { const g = await Promise.all(d.mesa[k].map(async (h) => [h, await this.donos.forca(h)])); return g.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, d.cartas).map(([h]) => h); }
  encerra(d, como, perdidas = [[], []]) {
    for (const [k, l] of d.mesa.entries()) for (const h of l ?? []) { const p = this.donos.pecas.get(h); if (perdidas[k].includes(h)) this.donos.passa(p, d.lados[1 - k], 'duelo'); p.duelo = null; }
    for (const q of d.lados) if (this.ativo.get(q) === d.id) this.ativo.delete(q); Object.assign(d, { fim: this.h, como, perdidas, valeu: ['jogado', 'empate', 'pago'].includes(como) });
  }
  /** Fim de prazo. */
  async vence(d) {
    if (!d.lados[1]) { if (this.h - d.criou >= JANELA) this.encerra(d, 'ninguém aceitou'); return; } if (this.h - (d.deve?.desde ?? d.abriu) < ESPERA) return;
    if (d.deve) { const p = [[], []]; p[d.deve.quem] = d.deve.cartas; return this.encerra(d, 'não pagou', p); }
    const abriu = d.jogadas.map(Array.isArray); if (!abriu[0] && !abriu[1]) return this.encerra(d, 'ninguém abriu'); const k = abriu[0] ? 1 : 0, cartas = await this.fortes(d, k);
    if (d.tipo === 'carta') { const p = [[], []]; p[k] = cartas; return this.encerra(d, 'não abriu', p); } d.deve = { quem: k, valor: d.aposta, desde: this.h, cartas }; this.quita(d);
  }
}
