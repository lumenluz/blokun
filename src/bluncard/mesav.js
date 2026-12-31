// A mesa a dois valendo BLUN ou Blokitas. A conversa da sala é a mesma do treino (mesa2.js): quem está, o que está em jogo e
// quem já lacrou. O lacre, a rede e o resultado são da carteira, do lado de fora: aqui só passam os recados dos dois.
import { MAXIMO, Mesa2 } from './mesa2.js';
const H = /^[0-9a-f]{64}$/, K = /^[0-9a-f]{16}$/, vazio = (x, q) => x === null || (typeof x === 'string' && q.test(x));
export const recadoValido = (x) => x === null || (!!x && typeof x === 'object' && K.test(x.r) && vazio(x.m, H) && vazio(x.s, H));
export class MesaV extends Mesa2 {
  /** app: { lacra(jogada, trato), joga(trato), recado(x), sumiu() } */
  constructor({ app, ...o }) { super(o); this.app = app; this.raiz = null; this.x = null; this.lacrando = false; }
  estado() { return { ...super.estado(), saldo: MAXIMO, s: null, ant: null, raiz: this.raiz, x: this.x }; }
  get teto() { return this.saldo(); }
  get rodada() { return (this.papel === 'a' ? this.c : this.outro?.c)?.slice(0, 16) ?? null; }
  recebe(e) { return recadoValido(e?.x ?? null) && vazio(e?.raiz ?? null, /^\d{1,3}:[0-9a-f]{64}$/) ? super.recebe(e) : Promise.resolve(); }
  async aceita(j) {
    if (this.c || this.lacrando || !this.par) return; this.lacrando = true; const { ver, r } = this; let l = null; try { l = await this.app.lacra(j, { tipo: this.tipo, n: this.n, valor: this.tipo === 'carta' ? 0 : this.valor }); } finally { this.lacrando = false; }
    // enquanto a senha era digitada o rival pode ter proposto outra coisa: aí a jogada lacrada não vale para isto
    if (l) await this.na(async () => { if (this.ver !== ver || this.r !== r || this.c || this.morta) return; this.c = l.lacre; this.raiz = l.raiz; await this.confere(); this.pulsa(); }); this.muda();
  }
  async trata(e) {
    if (e.de === this.par && this.aberto) { this.visto = Date.now(); if (e.x?.r === this.rodada) this.app.recado(e.x); if (e.r === this.r + 1) return; }
    await super.trata(e);
  }
  async confere() {
    if (!this.c || !this.outroPronto || !this.outro.raiz || this.aberto) return; this.aberto = true; this.x = null;
    this.app.joga({ papel: this.papel, r: this.rodada, tipo: this.tipo, n: this.n, valor: this.tipo === 'carta' ? 0 : this.valor, lacres: [this.c, this.outro.c], rival: this.outro.raiz }); this.pulsa(); if (this.outro.x?.r === this.rodada) this.app.recado(this.outro.x);
  }
  /** A partida tem novidade para o rival. */
  leva(x) { this.x = x; this.pulsa(); }
  /** A carteira terminou: os dois já viram as jogadas, e os pagamentos estão na rede. O último recado segue até a próxima rodada. */
  acabou(f) { this.r++; this.ver = 0; this.lacreOutro = null; this.solta(); this.fim({ ...f, valor: f.valor }); this.pulsa(); }
  anula() { if (this.aberto) this.app.sumiu(); else super.anula(); }
}
