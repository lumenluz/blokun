// Chaves já usadas de cada endereço fixo: 'tipo:endereço' → { comum, coinbase }. Nenhum nó pode esquecer uma raiz, então
// a tabela só cresce. Um Map para em 16.777.216 itens; aqui, quando uma parte enche, abre outra. As partes se enchem na
// ordem de chegada: dividir pelo endereço deixaria alguém escolher endereços e encher uma parte só.
import { fromHex, toHex } from './bytes.js';

const POR_PARTE = 2 ** 23, BASE = 65_536; // metade do teto, para o Map sempre poder se arrumar por dentro
const curta = (k) => String.fromCharCode(+k.slice(0, k.indexOf(':')), ...fromHex(k.slice(k.indexOf(':') + 1)));
const longa = (c) => `${c.charCodeAt(0)}:${toHex(Uint8Array.from(c.slice(1), (x) => x.charCodeAt(0)))}`;
const ler = (n) => ({ comum: n % BASE, coinbase: Math.floor(n / BASE) });
const vale = (n) => Number.isInteger(n) && n >= 0 && n < BASE;

export class FilasDeRaiz {
  constructor(porParte = POR_PARTE) { this.porParte = porParte; this.partes = [new Map()]; }
  get size() { let n = 0; for (const p of this.partes) n += p.size; return n; }
  _parte(c) { for (const p of this.partes) if (p.has(c)) return p; return null; }
  has(k) { return !!this._parte(curta(k)); }
  get(k) { const c = curta(k); for (const p of this.partes) { const n = p.get(c); if (n !== undefined) return ler(n); } return undefined; }
  set(k, { comum, coinbase }) {
    if (!vale(comum) || !vale(coinbase)) throw new Error('contador de raiz fora do limite');
    const c = curta(k); let p = this._parte(c) ?? this.partes.find((x) => x.size < this.porParte);
    if (!p) this.partes.push(p = new Map());
    p.set(c, comum + coinbase * BASE);
    return this;
  }
  delete(k) { const c = curta(k), p = this._parte(c); return !!p && p.delete(c); }
  * [Symbol.iterator]() { for (const p of this.partes) for (const [c, n] of p) yield [longa(c), ler(n)]; }
}
