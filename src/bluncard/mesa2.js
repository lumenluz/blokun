// Duelo entre duas pessoas, sem juiz. Cada um escolhe cartas e jogadas e mostra só o lacre (SHA-256) da escolha, com um sal,
// preso ao que foi combinado. As escolhas só se abrem quando os dois lacres já chegaram: ninguém vê a jogada do outro antes,
// nem troca a sua depois.
// Cada mensagem leva o estado inteiro, então perder, repetir ou trocar a ordem não estraga nada.
// Limite conhecido: quem abre por último pode sumir ao ver que perdeu. No treino o duelo é anulado; com valor real, a
// aposta teria de estar travada antes, e sumir custaria a aposta. No treino, também não dá para provar que a carta é de quem
// joga; com Blokitas de verdade, a rede prova.
import { jogadaValida } from './regras.js';
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''), sha = async (t) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const segredo = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n))), LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const codigoNovo = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => LETRAS[b & 31]).join('');
export const MAXIMO = 1e14, inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b, H = /^[0-9a-f]{64}$/, S = /^[0-9a-f]{64}:\d{1,9}\.[012](,\d{1,9}\.[012]){0,4}$/;
const escreve = (j) => segredo() + ':' + j.map((x) => x.join('.')).join(','), le = (s) => s.slice(65).split(',').map((x) => x.split('.').map(Number));
export function valida(e) {
  if (!e || typeof e !== 'object' || e.v !== 2 || !/^[0-9a-f]{16}$/.test(e.de) || typeof e.de !== 'string' || (e.papel !== 'a' && e.papel !== 'b') || (e.par !== null && !(typeof e.par === 'string' && /^[0-9a-f]{16}$/.test(e.par)))) return false;
  const h = (x, q) => x === null || (typeof x === 'string' && q.test(x)); if ((e.tipo !== 'blun' && e.tipo !== 'carta') || !inteiro(e.r, 1, 1e9) || !inteiro(e.n, 1, 5) || !inteiro(e.valor, 0, MAXIMO) || !inteiro(e.ver, 0, 1e9) || !inteiro(e.saldo, 0, MAXIMO) || !h(e.c, H) || !h(e.s, S)) return false;
  return e.ant === null || (!!e.ant && inteiro(e.ant.r, 1, 1e9) && typeof e.ant.s === 'string' && S.test(e.ant.s) && inteiro(e.ant.ver, 0, 1e9));
}
export class Mesa2 {
  constructor({ papel, codigo, n, tipo = 'blun', valor = 0, saldo, existe = () => true, manda, fim, muda = () => {}, erro = () => {} }) { Object.assign(this, { papel, codigo, n, tipo, valor, saldo, existe, manda, fim, muda, erro, de: segredo(8), par: null, r: 1, ver: 0, c: null, s: null, aberto: false, ant: null, outro: null, visto: 0 }); this.fila = Promise.resolve(); }
  estado() { return { v: 2, de: this.de, papel: this.papel, par: this.par, r: this.r, n: this.n, tipo: this.tipo, valor: this.valor, ver: this.ver, saldo: Math.max(0, Math.min(MAXIMO, this.saldo())), c: this.c, s: this.aberto ? this.s : null, ant: this.ant }; }
  pulsa() { if (!this.morta) this.manda(this.estado()); }
  lacre(s, papel) { return sha(`bluncard/lacre/v2|${this.codigo}|${papel}|${this.r}|${this.n}|${this.tipo}|${this.valor}|${this.ver}|${s}`); }
  get teto() { return Math.min(this.saldo(), this.outro?.saldo ?? MAXIMO); }
  /** O outro já lacrou esta mesma aposta? */
  get outroPronto() { const o = this.outro; return !!o && o.r === this.r && o.ver === this.ver && o.valor === this.valor && o.tipo === this.tipo && o.n === this.n && !!o.c; }
  solta() { this.c = this.s = null; this.aberto = false; }
  /** Propõe outro valor. Quem já tinha aceitado precisa aceitar de novo. */
  propoe(valor, tipo = this.tipo) { if (this.aberto || (this.c && this.outroPronto)) return false; const v = Math.max(0, Math.min(Math.floor(valor), this.teto)); if (v === this.valor && tipo === this.tipo && !this.c) return true; this.valor = v; this.tipo = tipo; this.ver++; this.solta(); this.pulsa(); this.muda(); return true; }
  desiste() { if (this.c && !this.aberto) { this.ver++; this.solta(); this.pulsa(); this.muda(); } }
  /** Anula a rodada em que o outro sumiu. */
  anula() { this.ver++; this.solta(); this.pulsa(); this.muda(); }
  /** Lacra a jogada: [[bloco, modo], …], uma por coluna. */
  aceita(j) { return this.na(async () => { if (this.c || !this.par || (this.tipo === 'blun' && this.valor > this.teto) || !jogadaValida(j, this.n, this.existe)) return; const s = escreve(j); this.c = await this.lacre(s, this.papel); this.s = s; await this.confere(); this.pulsa(); this.muda(); }); }
  recebe(e) { if (!valida(e) || e.papel === this.papel || this.morta) return Promise.resolve(); return this.na(() => this.trata(e)); }
  na(f) { return this.fila = this.fila.then(f, f); }
  async trata(e) {
    if (this.par === null) { if (e.par !== null && e.par !== this.de) { if (this.papel === 'b') { this.morta = true; this.erro('cheia'); } return; } this.par = e.de; this.pulsa(); } else if (e.de !== this.par) return;
    // Mensagem atrasada: não volta no tempo.
    const o = this.outro; if (o && (e.r < o.r || (e.r === o.r && (e.ver < o.ver || (e.ver === o.ver && ((o.c && !e.c) || (o.s && !e.s))))))) return; this.outro = e; this.visto = Date.now();
    if (e.r === this.r + 1 && e.ant?.r === this.r && this.c && e.ant.ver === this.ver) { if (await this.fecha(e.ant.s)) return; }
    // O outro seguiu e esta rodada foi anulada aqui: volta a andar junto com ele.
    if (e.r > this.r) { this.r = e.r; this.ver = e.ver; this.valor = e.valor; this.tipo = e.tipo; this.n = this.papel === 'b' ? e.n : this.n; this.solta(); }
    if (e.r !== this.r) return this.muda();
    if (e.ver > this.ver || (e.ver === this.ver && this.papel === 'b' && (e.valor !== this.valor || e.tipo !== this.tipo || e.n !== this.n))) { this.ver = e.ver; this.valor = e.valor; this.tipo = e.tipo; if (this.papel === 'b') this.n = e.n; this.solta(); }
    if (this.outroPronto) this.lacreOutro = { r: e.r, ver: e.ver, c: e.c };
    await this.confere(); this.muda();
  }
  async confere() {
    if (!this.c || !this.outroPronto) return; if (!this.aberto) { this.aberto = true; this.pulsa(); } if (this.outro.s) await this.fecha(this.outro.s);
  }
  async fecha(s) {
    const o = this.papel === 'a' ? 'b' : 'a', esperado = this.lacreOutro?.r === this.r && this.lacreOutro.ver === this.ver ? this.lacreOutro.c : this.outro.r === this.r ? this.outro.c : null, c = await this.lacre(s, o);
    if (esperado && (c !== esperado || !jogadaValida(le(s), this.n, this.existe))) { this.morta = true; this.erro('trapaca'); return true; } if (!esperado) return false;
    const f = { r: this.r, n: this.n, tipo: this.tipo, valor: this.valor, jogadas: [le(this.s), le(s)] };
    this.ant = { r: this.r, s: this.s, ver: this.ver }; this.r++; this.ver = 0; this.lacreOutro = null; this.solta(); this.fim(f); this.pulsa(); return true;
  }
}
