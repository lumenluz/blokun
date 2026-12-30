// De quem é cada Blokita: uma leitura da cadeia, na ordem dos blocos. Não é regra de consenso e não guarda dinheiro.
//
// Nascer: a peça do bloco h é do Endereço Raiz de quem achou o bloco.
// Venda com sinal: ninguém precisa estar no app ao mesmo tempo, e a ordem dos blocos decide tudo.
//   Anúncio: pagamento do dono com o preço escrito no campo de devolução, que um pagamento só com moedas de raiz não usa.
//   Reserva: o comprador paga o sinal ao dono; a última saída, de 0,01 BLUN + h kostab, fica com ele e diz a peça e quem a leva.
//   Resto: outro pagamento igual, em até ESPERA blocos. Somou o preço, a peça passa. Desistiu, o sinal é do dono.
//   Mudar o preço ou retirar só vale depois de CONFIRMA blocos: o dono não troca a regra com um sinal a caminho.
// Âncora: uma moeda pequena da raiz do dono (0,01 BLUN + h kostab) que carrega a peça para o duelo.
// Marca: a primeira e a última saída com o valor exato da peça. As duas moedas ficam com o comprador e o vendedor.
// Âncora gasta sem marca: a peça não se perde. Continua da raiz do dono, que faz outra âncora.
// Trocar de âncora sem gastar a antiga só vale depois de ESPERA blocos: serve para quem assinou um duelo e o outro sumiu.
// Duelo: um pagamento assinado pelos dois gasta as âncoras das cartas que estão na mesa. Cada um deixa a jogada fechada numa
//   chave de uso único e abre em até ESPERA blocos. O resultado sai da conta, sem depender de quem perdeu.
import { wotsKeygen } from '../core/wots.js';
import { toHex, textEncoder, concatBytes, u64be, readU64be, bytesEqual } from '../core/bytes.js';
import { TIPOS_RAIZ } from '../core/raiz.js';
import { julga, parcelas, grau, jogadaValida } from '../bluncard/regras.js';

export const MARCA = 1_000_000;
export const ESPERA = 72;
export const CONFIRMA = 12;
export const MAX_CARTAS = 5;
const DUELO = textEncoder.encode('BLOKUN/DUELO/1'), CARTA = 1, MOEDA = 0;
/** Sinal da reserva: 5% do preço (decisão do Batista em 30/12/2026), arredondado para cima, no mínimo 0,01 BLUN. */
const SINAL = 20, MAX_PRECO = 21e6 * 1e8;
export const MIN_PRECO = 2 * MARCA;
export const sinalDe = (preco) => Math.max(MARCA, Math.ceil(preco / SINAL), preco > MARCA && preco - Math.ceil(preco / SINAL) < MARCA ? preco - MARCA : 0);
export const precoValido = (p) => Number.isSafeInteger(p) && p >= MIN_PRECO && p <= MAX_PRECO;
export const pessoa = (o) => `${o.type}:${toHex(o.addr)}`;
export const valorDa = (h) => MARCA + h;
/** Peça marcada num pagamento, ou null. */
export function marcada(outs) {
  const a = outs[0], z = outs.at(-1), h = a.value - MARCA;
  return outs.length > 1 && h > 0 && h < MARCA && z.value === a.value && TIPOS_RAIZ.has(a.type) && TIPOS_RAIZ.has(z.type) ? h : null;
}

// ---------- venda: o que vai escrito no pagamento do dono. preco 0 retira o anúncio.
const VENDA = textEncoder.encode('BLOKUN/VENDA/1');
export const anuncio = (h, preco) => ({ type: 1, addr: concatBytes(VENDA, u64be(h), u64be(preco), new Uint8Array(2)) });
function lerAnuncio(d) {
  if (d?.type !== 1 || !bytesEqual(d.addr.slice(0, 14), VENDA) || d.addr[30] || d.addr[31]) return null;
  try { const h = Number(readU64be(d.addr, 14)), preco = Number(readU64be(d.addr, 22)); return Number.isSafeInteger(h) && (preco === 0 || precoValido(preco)) ? { h, preco } : null; } catch { return null; }
}
// ---------- duelo: o que vai escrito no pagamento
/** O campo de devolução de um pagamento só com moedas de raiz nunca é usado. Aqui ele leva o combinado do duelo. */
export const combinado = ({ tipo, cartas, aposta = 0 }) => ({ type: 1, addr: concatBytes(DUELO, Uint8Array.of(tipo === 'carta' ? CARTA : MOEDA, cartas), u64be(aposta), new Uint8Array(8)) });
function lerCombinado(d) {
  if (d?.type !== 1 || !bytesEqual(d.addr.slice(0, 14), DUELO) || d.addr.slice(24).some((x) => x)) return null;
  const tipo = d.addr[14], cartas = d.addr[15]; let aposta; try { aposta = Number(readU64be(d.addr, 16)); } catch { return null; }
  if (tipo > 1 || cartas < 1 || cartas > MAX_CARTAS || !Number.isSafeInteger(aposta) || (tipo === CARTA) !== (aposta === 0)) return null;
  return { tipo: tipo === CARTA ? 'carta' : 'blun', cartas, aposta };
}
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

export class Donos {
  /** nasce(h): { type, addr } do Endereço Raiz de quem achou o bloco, ou null. forca(h): grau de mineração do bloco. */
  constructor({ inicio, nasce, forca = () => 1 }) { Object.assign(this, { inicio, nasce, forca, pecas: new Map(), ancoras: new Map(), anunciadas: new Set(), duelos: [], altura: 0 }); }

  solta(p) { if (p.ancora) this.ancoras.delete(p.ancora); if (p.nova) this.ancoras.delete(p.nova.moeda); p.ancora = p.nova = null; }
  prende(p, moeda) { this.solta(p); p.ancora = moeda; this.ancoras.set(moeda, p); }
  passa(p, dono, por) { this.solta(p); p.dono = dono; p.duelo = p.venda = null; this.anunciadas.delete(p); p.passos.push([this.altura, dono, por]); }

  /** Aplica um bloco inteiro. txs: [{ id, tx, de }], em que de[i] é a saída gasta pela entrada i. A coinbase fica de fora. */
  async bloco(h, txs) {
    if (this.altura && h !== this.altura + 1) throw new Error('bloco fora de ordem'); this.altura = h;
    for (const [k, p] of [...this.ancoras]) if (p.nova?.moeda === k && h >= p.nova.vale) this.prende(p, k);
    if (h >= this.inicio) { const d = await this.nasce(h); if (d && TIPOS_RAIZ.has(d.type)) this.pecas.set(h, { h, dono: pessoa(d), ancora: null, nova: null, duelo: null, venda: null, passos: [[h, pessoa(d), 'nasceu']] }); }
    for (const p of [...this.anunciadas]) this.vira(p); // só as anunciadas: a cadeia inteira tem uma peça por bloco
    for (const t of txs) await this.pagamento(t);
    for (const d of this.duelos) if (!d.fim) await this.confere(d, true);
    this.duelos = this.duelos.filter((d) => !d.fim || d.fim > h - 1000);
  }

  /** Mudança de preço ou retirada que já esperou: passa a valer, menos enquanto há reserva no prazo. */
  vira(p) { const v = p.venda, m = v?.muda; if (m && this.altura >= m.vale && !this.reservada(p)) p.venda = m.preco ? { preco: m.preco, desde: this.altura, muda: null, reserva: null } : null; if (!p.venda) this.anunciadas.delete(p); }
  /** Há alguém com o sinal pago e dentro do prazo? */
  reservada(p) { const r = p.venda?.reserva; return !!r && this.altura < r.altura + ESPERA; }
  anuncia({ h, preco }, quem) {
    const p = this.pecas.get(h); if (!p || p.duelo || !quem.every((x) => x === p.dono)) return;
    if (!p.venda) { if (preco) { p.venda = { preco, desde: this.altura, muda: null, reserva: null }; this.anunciadas.add(p); } } else p.venda.muda = { preco, vale: this.altura + CONFIRMA };
  }
  /** Sinal ou resto: primeira saída para o dono, última saída marcando a peça para quem compra. */
  compra(tx, id) {
    const a = tx.outputs[0], z = tx.outputs.at(-1), h = z.value - MARCA; if (tx.outputs.length < 2 || !TIPOS_RAIZ.has(z.type) || h <= 0) return;
    const p = this.pecas.get(h), v = p?.venda; if (!v || pessoa({ type: 1, ...a }) !== p.dono) return; const quem = pessoa(z); if (quem === p.dono) return;
    let r = v.reserva; if (!r || (r.quem !== quem && !this.reservada(p))) { if (a.value < sinalDe(v.preco)) return; r = v.reserva = { quem, pago: 0, altura: this.altura }; } else if (r.quem !== quem) return;
    r.pago += a.value; if (r.pago >= v.preco) { this.passa(p, quem, 'venda'); this.prende(p, `${id}:${tx.outputs.length - 1}`); }
  }

  async pagamento({ id, tx, de }) {
    const gastas = tx.inputs.map((e) => `${toHex(e.prevTxid)}:${e.prevIndex}`), quem = de.map(pessoa), soRaiz = de.every((o) => TIPOS_RAIZ.has(o.type));
    const presas = new Map(gastas.flatMap((g) => { const p = this.ancoras.get(g); return p ? [[g, p]] : []; }));
    if (tx.version === 2 && soRaiz && await this.abre({ id, tx, quem, presas })) return;
    const aviso = tx.version === 2 && soRaiz ? lerAnuncio(tx.devolucao) : null; if (aviso) this.anuncia(aviso, quem);
    const h = tx.version === 2 ? marcada(tx.outputs) : null, p = h === null ? null : this.pecas.get(h), veio = p && [...presas].some(([g, x]) => x === p && g === p.ancora), antes = p?.dono;
    // âncora gasta: solta a peça, que fica com o mesmo dono até a marca dizer outra coisa
    for (const [g, x] of presas) if (g === x.ancora) this.solta(x); else { this.ancoras.delete(g); x.nova = null; }
    // Peça anunciada não muda de mão por outro caminho: o sinal de alguém pode estar a caminho.
    if (p && !p.duelo) {
      const para = pessoa(tx.outputs[0]), moeda = `${id}:0`;
      if (veio) { if (para !== antes && !p.venda) this.passa(p, para, 'mudou'); if (para === p.dono) this.prende(p, moeda); }
      else if (quem.includes(p.dono) && !p.ancora) { if (para !== antes && !p.venda) this.passa(p, para, 'mudou'); if (para === p.dono) this.prende(p, moeda); } // o dono assinou: pode ir para outro endereço dele
      else if (quem.includes(p.dono) && para === p.dono) { if (!p.nova) { p.nova = { moeda, vale: this.altura + ESPERA }; this.ancoras.set(moeda, p); } }
    }
    this.compra(tx, id);
    for (const d of this.duelos) if (!d.fim) await this.lance(d, tx, quem);
  }

  // ---------- duelo
  async abre({ id, tx, quem, presas }) {
    const c = lerCombinado(tx.devolucao); if (!c || tx.outputs.length < 2 || tx.outputs[0].type !== 1 && tx.outputs[0].type !== undefined || tx.outputs[1].type !== 1 && tx.outputs[1].type !== undefined) return false;
    const a = quem[0], b = quem.find((x) => x !== a); if (!b || new Set(quem).size !== 2) return false;
    const mesa = [a, b].map((x) => [...presas].filter(([g, p]) => g === p.ancora && p.dono === x && !p.duelo && !p.venda).map(([, p]) => p)); if (mesa.some((m) => m.length < c.cartas)) return false;
    const d = { id, ...c, lados: [a, b], mesa: mesa.map((m) => m.map((p) => p.h)), lacres: tx.outputs.slice(0, 2).map((o) => toHex(o.addr)), jogadas: [null, null], abriu: this.altura, deve: null, fim: 0 };
    for (const p of presas.values()) this.solta(p); for (const p of mesa.flat()) p.duelo = id; this.duelos.push(d); return true;
  }
  async lance(d, tx, quem) {
    // jogada aberta: 32 bytes no campo de devolução, num pagamento do próprio jogador
    const s = tx.version === 2 && tx.devolucao?.addr;
    if (s && !d.deve) for (const k of [0, 1]) if (!d.jogadas[k] && quem.every((x) => x === d.lados[k]) && toHex(await lacre(s)) === d.lacres[k]) { const j = abrir(s, d.cartas); d.jogadas[k] = j && jogadaValida(j, d.cartas, (h) => d.mesa[k].includes(h)) && new Set(j.map((x) => x[0])).size === d.cartas ? j : 'falsa'; }
    if (d.deve && quem.every((x) => x === d.lados[d.deve.quem]) && tx.outputs.some((o) => pessoa({ type: 1, ...o }) === d.lados[1 - d.deve.quem] && o.value === d.deve.valor)) this.encerra(d, 'pago');
    else await this.confere(d, false);
  }
  fortes(d, k) { return [...d.mesa[k]].sort((x, y) => this.forca(y) - this.forca(x) || x - y).slice(0, d.cartas); }
  encerra(d, como, perdidas = [[], []]) {
    for (const k of [0, 1]) for (const h of perdidas[k]) this.passa(this.pecas.get(h), d.lados[1 - k], 'duelo');
    for (const h of d.mesa.flat()) this.pecas.get(h).duelo = null; Object.assign(d, { fim: this.altura, como, perdidas });
  }
  async confere(d, noFim) {
    const [x, y] = d.jogadas.map((j) => (Array.isArray(j) ? j : null)), venceu = noFim && this.altura >= (d.deve?.desde ?? d.abriu) + ESPERA;
    if (d.deve) { if (venceu) { const p = [[], []]; p[d.deve.quem] = d.deve.cartas; this.encerra(d, 'não pagou', p); } return; }
    if (x && y) {
      const lados = [x, y].map((j) => j.map(([h, p]) => ({ h, p, g: grau(this.forca(h)) }))), r = julga(lados); d.placar = r.placar;
      if (d.tipo === 'carta') return this.encerra(d, 'jogado', [0, 1].map((k) => r.colunas.flatMap((c, i) => (c.perde === k ? [lados[k][i].h] : []))));
      const ps = parcelas(d.aposta, d.cartas), saldo = r.colunas.reduce((t, c, i) => t + (c.perde === 1 ? ps[i] : c.perde === 0 ? -ps[i] : 0), 0); if (!saldo) return this.encerra(d, 'empate');
      const quem = saldo > 0 ? 1 : 0; d.deve = { quem, valor: Math.abs(saldo), desde: this.altura, cartas: lados[quem].map((c) => c.h) }; return;
    }
    if (!venceu) return;
    if (!x && !y) return this.encerra(d, 'ninguém abriu');
    const k = x ? 1 : 0; // não abriu a jogada: perde como se perdesse todas as cartas
    if (d.tipo === 'carta') { const p = [[], []]; p[k] = this.fortes(d, k); return this.encerra(d, 'não abriu', p); }
    d.deve = { quem: k, valor: d.aposta, desde: this.altura, cartas: this.fortes(d, k) };
  }

  // ---------- o que a carteira pergunta
  /** Dá para duelar agora? Devolve a moeda que carrega a peça, ou null. alturaDa(moeda): altura em que ela entrou. */
  pronta(h, dono, alturaDa) { const p = this.pecas.get(h); return p && p.dono === dono && p.ancora && !p.nova && !p.duelo && !p.venda && this.altura + 1 - alturaDa(p.ancora) >= CONFIRMA ? p.ancora : null; }
}
