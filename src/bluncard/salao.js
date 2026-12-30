// O salão: a lista de salas abertas. Ninguém guarda essa lista. Quem cria uma sala a anuncia, e cada aparelho monta a sua
// lista com os anúncios que chegam. Sala que fecha avisa; sala muda por 30 segundos some.
import { MAXIMO } from './mesa2.js';
const inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b, VIVA = 30000, BATIDA = 12000; export const MAX_SALAS = 60;
export const salaValida = (e) => !!e && typeof e === 'object' && e.v === 2 && e.k === 'sala' && typeof e.de === 'string' && /^[0-9a-f]{16}$/.test(e.de) && typeof e.cod === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(e.cod) && inteiro(e.n, 1, 5) && (e.tipo === 'blun' || e.tipo === 'carta') && inteiro(e.valor, 0, MAXIMO) && typeof e.aberta === 'boolean';
export class Salao {
  constructor({ de, manda, muda = () => {}, agora = Date.now }) { Object.assign(this, { de, manda, muda, agora, minha: null, salas: new Map(), ultima: 0, devo: false }); }
  anuncia(aberta = true) { this.ultima = this.agora(); this.devo = false; const { cod, n, tipo, valor } = this.minha; this.manda({ v: 2, k: 'sala', de: this.de, cod, n, tipo, valor, aberta }); }
  abre(sala) { this.minha = sala; this.anuncia(); this.muda(); }
  fecha() { if (this.minha) { this.anuncia(false); this.minha = null; this.muda(); } }
  /** Quem acaba de chegar pergunta quais salas existem. */
  pergunta() { this.manda({ v: 2, k: 'quem', de: this.de }); }
  recebe(e) {
    if (e?.v === 2 && e.k === 'quem') { this.devo = !!this.minha; return; } if (!salaValida(e) || e.cod === this.minha?.cod) return;
    const velha = this.salas.get(e.de); if (!e.aberta) { if (velha?.cod === e.cod) { this.salas.delete(e.de); this.muda(); } return; }
    if (!velha && this.salas.size >= MAX_SALAS) return; this.salas.set(e.de, { de: e.de, cod: e.cod, n: e.n, tipo: e.tipo, valor: e.valor, visto: this.agora(), desde: velha?.cod === e.cod ? velha.desde : this.agora() }); this.muda();
  }
  /** Uma vez por segundo: responde a quem perguntou, mantém a sala viva e tira as que sumiram. */
  pulsa() { const t = this.agora(); if (this.minha && ((this.devo && t - this.ultima >= 1000) || t - this.ultima >= BATIDA)) this.anuncia(); let foi = false; for (const [k, s] of this.salas) if (t - s.visto > VIVA) { this.salas.delete(k); foi = true; } if (foi) this.muda(); }
  lista() { return [...this.salas.values()].sort((a, b) => b.desde - a.desde); }
}
