// O acervo da galeria: lê os blocos que o relay guarda, segue a corrente de hashes a partir da ponta e diz quais Blokitas
// nasceram e quem achou cada uma. Não adivinha: com um bloco faltando, espera. As regras são as da cadeia (docs/ENDERECO-RAIZ.md).
import { readU32be, toHex } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { SINAL_RAIZ, TIPOS_RAIZ } from '../core/raiz.js';
import { donoPelaProva } from '../pool/prova.js';

const CABECALHO = 81, PASSO = 24, FUNDO = 6; // PASSO: alturas por pedido. FUNDO: daqui para baixo um ramo perdido não volta
const latim = (u) => String.fromCharCode(...u);

/** O que a galeria precisa de um bloco, direto dos bytes. */
export async function lerBloco(u) {
  if (!(u instanceof Uint8Array) || u.length < 134) throw new Error('bloco curto');
  if (u[86] !== 0) throw new Error('sem coinbase no começo');
  const cab = u.slice(0, CABECALHO), s = 92 + u[91], extra = u.slice(92, s); // depois do texto: nº de saídas, valor (8), tipo, endereço (32)
  if (!u[s] || u.length < s + 42) throw new Error('bloco sem saída');
  return { x: toHex(await sha256(cab)), prev: toHex(cab.slice(1, 33)), cab, hora: readU32be(u, 65), bits: readU32be(u, 69), h: readU32be(u, 87), extra, tipo: u[s + 9], addr: u.slice(s + 10, s + 42) };
}
const daPool = (b) => latim(b.extra.slice(0, 4)) === 'BKP1';

/** regra: { inicio, janela, limiar }. blocos({ alturas } ou { hashes }): bytes. provas(hashes): [{ hex, bytes }]. */
export class Acervo {
  constructor({ regra, blocos, provas }) { Object.assign(this, { regra, blocos, provas }); this.todos = new Map(); this.janelas = new Map(); this.donos = new Map(); this.ponta = null; this.ativaEm = null; this.fim = false; this.fila = Promise.resolve(); }

  #na(f) { const r = this.fila.then(f); this.fila = r.catch(() => {}); return r; }
  async #guarda(bytes) { try { const b = await lerBloco(bytes); this.todos.set(b.x, this.todos.get(b.x) ?? b); return b; } catch { return null; } }
  async #busca(pedido) { const l = []; for (const u of await this.blocos(pedido)) l.push(await this.#guarda(u)); return l.filter(Boolean); }
  /** O bloco de trás, pela corrente de hashes. Nulo se o relay não o entregou. */
  async #anterior(b, passo = PASSO) {
    if (!this.todos.has(b.prev) && b.h > 1) await this.#busca({ alturas: Array.from({ length: Math.min(passo, b.h - 1) }, (_, i) => b.h - 1 - i) });
    const a = this.todos.get(b.prev); return a?.h === b.h - 1 ? a : null;
  }

  /** Um bloco chegou. Só vira a ponta se for mais alto: no empate, fica o que já estava. */
  chega(bytes) { return this.#na(async () => {
    const b = await this.#guarda(bytes); if (!b) return false; const sobe = !this.ponta || b.h > this.ponta.h; if (sobe) this.ponta = b;
    if (sobe || this.ativaEm === null) await this.#ativacao(); return sobe;
  }); }

  /** Mesma conta da cadeia: janela inteira com sinais suficientes trava; liga uma janela depois. */
  async #ativacao() {
    const { inicio, janela, limiar } = this.regra;
    for (let s = inicio; s + janela - 1 <= this.ponta.h; s += janela) {
      const n = this.janelas.get(s) ?? await this.#sinais(s, s + janela - 1); if (n === null) return;
      if (n >= limiar) { this.ativaEm = s + 2 * janela; return; }
    }
    this.ativaEm = null;
  }
  async #sinais(de, ate) {
    const funda = ate + FUNDO <= this.ponta.h; let topos = [this.ponta];
    if (funda) topos = (await this.#busca({ alturas: Array.from({ length: ate + FUNDO - de + 1 }, (_, i) => de + i) })).filter((b) => b.h === ate + FUNDO);
    for (const topo of topos) {
      let b = topo, n = 0; while (b && b.h >= de) { if (b.h <= ate && latim(b.extra).includes(SINAL_RAIZ)) n++; b = b.h === de ? { h: 0 } : await this.#anterior(b, ate - de + 1 + FUNDO); }
      if (b) { if (funda) this.janelas.set(de, n); return n; }
    }
    return null;
  }

  /** Quem achou: na coinbase, ou na prova da pool. Só endereço raiz tem Blokita. */
  async #donosDe(l) {
    const falta = l.filter((b) => daPool(b) && !this.donos.has(b.x)), por = new Map(falta.map((b) => [b.x, b]));
    if (falta.length) for (const { hex, bytes } of await this.provas([...por.keys()]).catch(() => [])) { const b = por.get(hex); if (b) try { this.donos.set(hex, await donoPelaProva(bytes, b.extra)); } catch { /* prova que não confere não vale */ } }
    return l.map((b) => ({ ...b, pool: daPool(b), ...(daPool(b) ? this.donos.get(b.x) ?? { tipo: 0 } : {}) })).filter((b) => TIPOS_RAIZ.has(b.tipo));
  }

  /** Peças da mais nova para a mais antiga. abaixo: só as de altura menor. fim: não há mais antigas. */
  pecas({ quantas, abaixo = Infinity }) { return this.#na(async () => {
    const achadas = []; this.fim = false; if (this.ativaEm === null) return achadas; let b = this.ponta;
    while (b && b.h >= this.ativaEm && achadas.length < quantas) {
      const lote = []; while (b && b.h >= this.ativaEm && lote.length < quantas - achadas.length) { const a = await this.#anterior(b); if (!a) { b = null; break; } if (b.h < abaixo) lote.push({ ...b, demorou: Math.max(0, b.hora - a.hora) }); b = a; }
      achadas.push(...await this.#donosDe(lote));
    }
    this.fim = !!b && b.h < this.ativaEm; return achadas;
  }); }

  /** Uma peça pela altura, sem baixar as que vieram depois dela. */
  peca(h) { return this.#na(async () => {
    if (this.ativaEm === null || !(h >= this.ativaEm) || h > this.ponta.h) return null; let b = this.ponta;
    if (h + FUNDO < this.ponta.h) { const l = await this.#busca({ alturas: Array.from({ length: FUNDO + 2 }, (_, i) => h - 1 + i) }); b = l.find((q) => q.h === h + FUNDO); }
    while (b && b.h > h) b = await this.#anterior(b); const a = b && await this.#anterior(b); return a ? (await this.#donosDe([{ ...b, demorou: Math.max(0, b.hora - a.hora) }]))[0] ?? null : null;
  }); }
}
