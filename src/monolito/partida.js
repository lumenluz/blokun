// Um duelo valendo, visto por um dos dois aparelhos. As mensagens levam sempre o estado inteiro: perder, repetir ou trocar a
// ordem não estraga nada. A ordem que protege: a jogada só sai daqui quando a mesa E o aceite já estão à vista na rede.
//   a: assina a mesa com os dois lacres. b: confere a mesa e assina o aceite. Depois cada um mostra a sua.
import { abrir, conta, jogadaCerta } from './rodada.js';
import { fromHex } from '../core/bytes.js';

export class Partida {
  /**
   * trato: { papel: 'a'|'b', r, cartas, tipo, aposta, lacres: [meu, dele], rival: "tipo:endereço" }. segredo: a minha jogada.
   * rede: { eu, previa(), ultimos(rival), mesa(regra), aceite(id), jogada(segredo, deve), lacre(segredo), guardar(lacre, segredo), forca(h) }
   */
  constructor({ trato, segredo, rede, manda, fim, erro }) { Object.assign(this, { ...trato, segredo, rede, manda, avisa: fim, falha: erro }); this.k = trato.papel === 'a' ? 0 : 1; this.id = null; this.aceitou = this.mostrou = this.publicou = false; this.dele = null; this.acabou = false; this.vez = Promise.resolve(); }
  estado() { return { r: this.r, m: this.k ? null : this.id, s: this.mostrou ? this.segredo : null }; }
  recebe(e) { if (!e || e.r !== this.r || (e.m !== null && !/^[0-9a-f]{64}$/.test(e.m)) || (e.s !== null && !/^[0-9a-f]{64}$/.test(e.s))) return this.vez; if (this.k && e.m && !this.id) this.id = e.m; if (e.s) this.dele = e.s; return this.anda(); }
  anda() { const f = () => (this.acabou ? null : this.#anda().catch((x) => this.para(x.message))); return this.vez = this.vez.then(f, f); }
  para(texto) { if (this.acabou) return; this.acabou = true; this.falha(texto, { mesa: !!this.id, mostrou: this.mostrou }); }

  async #anda() {
    const { k, rede, cartas, tipo, aposta, rival } = this;
    if (!k && !this.id) { this.id = await rede.mesa({ cartas, tipo, aposta, rival, lacres: this.lacres, antes: await rede.ultimos(rival) }); this.manda(); }
    if (!this.id) return; const d = (await rede.previa()).rodadas.duelos.get(this.id); if (!d) return; // ainda não chegou aqui
    const lados = k ? [rival, rede.eu] : [rede.eu, rival], lacres = k ? [this.lacres[1], this.lacres[0]] : this.lacres;
    if (d.lados[0] !== lados[0] || d.tipo !== tipo || d.cartas !== cartas || d.aposta !== aposta || d.lacres.some((l, i) => l !== lacres[i]) || !lados[1].split(':')[1].startsWith(d.rival)) return this.para('O rival mudou o combinado. O duelo foi anulado.');
    if (d.fim && !d.lados[1]) return this.para('O duelo passou do prazo e foi anulado.');
    if (k && !this.aceitou && !d.lados[1]) { this.aceitou = true; await rede.aceite(this.id); this.manda(); return; }
    if (d.lados[1] !== lados[1]) return;
    if (!this.mostrou) { this.mostrou = true; this.manda(); } if (!this.dele) return;
    if (await rede.lacre(this.dele) !== this.lacres[1]) { this.dele = null; return; } rede.guardar(this.lacres[1], this.dele);
    const js = [this.segredo, this.dele].map((s) => abrir(fromHex(s), cartas)); if (k) js.reverse();
    if (!js.every((j, i) => jogadaCerta(j, cartas, d.mesa[i]))) { await this.publica(null); return this.para('A jogada do rival não vale. Quando o prazo passar, ele perde como se tivesse perdido tudo.'); }
    const c = await conta(d, js, rede.forca); await this.publica(c.deve?.quem === k ? { valor: c.deve.valor, para: rival } : null);
    this.acabou = true; this.avisa({ id: this.id, r: this.r, jogadas: k ? [js[1], js[0]] : js, tipo, valor: aposta, n: cartas });
  }
  async publica(deve) { if (this.publicou) return; this.publicou = true; await this.rede.jogada(this.segredo, deve); }
  /** O rival sumiu depois de ver a minha jogada: registra a minha na rede, e o prazo passa a correr contra ele. */
  async desisteDeEsperar() { if (this.acabou) return; if (this.mostrou) await this.publica(null).catch(() => {}); this.para(this.mostrou ? 'O rival sumiu. A sua jogada está registrada: se ele não abrir a dele em 12 horas, você vence.' : this.id ? 'O rival sumiu antes de começar. O duelo é anulado, e as suas cartas voltam em cerca de 2 horas.' : 'O rival sumiu antes de começar. Nada foi gasto.'); }
}
