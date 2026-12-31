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
// Trocar de âncora sem gastar a antiga só vale depois de ESPERA blocos.
// Duelo: as regras estão em rodada.js.
import { toHex, textEncoder, concatBytes, u64be, readU64be, bytesEqual } from '../core/bytes.js';
import { TIPOS_RAIZ } from '../core/raiz.js';
import { ESPERA, MARCA, Rodadas, lerPasso, pessoa } from './rodada.js';

export const CONFIRMA = 12;
/** Sinal da reserva: 5% do preço (decisão do Batista em 30/12/2026), arredondado para cima, no mínimo 0,01 BLUN. */
const SINAL = 20, MAX_PRECO = 21e6 * 1e8;
export const MIN_PRECO = 2 * MARCA;
export const sinalDe = (preco) => Math.max(MARCA, Math.ceil(preco / SINAL), preco > MARCA && preco - Math.ceil(preco / SINAL) < MARCA ? preco - MARCA : 0);
export const precoValido = (p) => Number.isSafeInteger(p) && p >= MIN_PRECO && p <= MAX_PRECO;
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
export class Donos {
  /** nasce(h): { type, addr } do Endereço Raiz de quem achou o bloco, ou null. forca(h): grau de mineração do bloco. */
  constructor({ inicio, nasce, forca = () => 1 }) { Object.assign(this, { inicio, nasce, forca, pecas: new Map(), ancoras: new Map(), anunciadas: new Set(), maos: new Map(), altura: 0 }); this.rodadas = new Rodadas(this); }

  /** As peças de um endereço, sem percorrer a cadeia inteira. */
  mao(dono) { return [...(this.maos.get(dono) ?? [])].map((h) => this.pecas.get(h)); }
  poe(p, dono) { this.maos.get(p.dono)?.delete(p.h); p.dono = dono; if (!this.maos.has(dono)) this.maos.set(dono, new Set()); this.maos.get(dono).add(p.h); }

  solta(p) { if (p.ancora) this.ancoras.delete(p.ancora); if (p.nova) this.ancoras.delete(p.nova.moeda); p.ancora = p.nova = null; }
  prende(p, moeda) { this.solta(p); p.ancora = moeda; this.ancoras.set(moeda, p); }
  passa(p, dono, por) { this.solta(p); this.poe(p, dono); p.duelo = p.venda = null; this.anunciadas.delete(p); p.passos.push([this.altura, dono, por]); }

  /** Aplica um bloco inteiro. txs: [{ id, tx, de }], em que de[i] é a saída gasta pela entrada i. A coinbase fica de fora. */
  async bloco(h, txs) {
    if (this.altura && h !== this.altura + 1) throw new Error('bloco fora de ordem'); this.altura = h;
    for (const [k, p] of [...this.ancoras]) if (p.nova?.moeda === k && h >= p.nova.vale) this.prende(p, k);
    if (h >= this.inicio) { const d = await this.nasce(h); if (d && TIPOS_RAIZ.has(d.type)) { const p = { h, dono: null, ancora: null, nova: null, duelo: null, venda: null, passos: [[h, pessoa(d), 'nasceu']] }; this.pecas.set(h, p); this.poe(p, pessoa(d)); } }
    for (const p of [...this.anunciadas]) this.vira(p); // só as anunciadas: a cadeia inteira tem uma peça por bloco
    for (const t of txs) await this.pagamento(t);
    await this.rodadas.bloco(txs.map(lerPasso).filter(Boolean));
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
  }

  // ---------- duelo
  /**
   * Como tudo fica quando os pagamentos que ainda esperam bloco entrarem: é o que a tela mostra como pendente.
   * passos: o que lerPasso() achou na fila. Nada daqui volta para a leitura da cadeia.
   */
  async previa(passos) {
    const c = Object.assign(Object.create(Donos.prototype), this, { pecas: new Map([...this.pecas].map(([h, p]) => [h, { ...p, passos: [...p.passos] }])), ancoras: new Map(this.ancoras), anunciadas: new Set(), maos: new Map([...this.maos].map(([k, s]) => [k, new Set(s)])), altura: this.altura + 1 });
    c.rodadas = this.rodadas.copia(c); await c.rodadas.bloco(passos); return c;
  }

  // ---------- o que a carteira pergunta
  /** Dá para duelar agora? Devolve a moeda que carrega a peça, ou null. alturaDa(moeda): altura em que ela entrou. */
  pronta(h, dono, alturaDa) { const p = this.pecas.get(h); return p && p.dono === dono && p.ancora && !p.nova && !p.duelo && !p.venda && this.altura + 1 - alturaDa(p.ancora) >= CONFIRMA ? p.ancora : null; }
}
