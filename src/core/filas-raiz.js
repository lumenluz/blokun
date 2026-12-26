// Chaves já usadas de cada endereço fixo: 'tipo:endereço' → { comum, coinbase }. Nenhum nó pode esquecer uma raiz, então
// a tabela só cresce. Um Map para em 16.777.216 itens; aqui, quando uma parte enche, abre outra. As partes se enchem na
// ordem de chegada: dividir pelo endereço deixaria alguém escolher endereços e encher uma parte só.

const POR_PARTE = 2 ** 23, BASE = 65_536; // metade do teto, para o Map sempre poder se arrumar por dentro
const ler = (n) => ({ comum: n % BASE, coinbase: Math.floor(n / BASE) });
const vale = (n) => Number.isInteger(n) && n >= 0 && n < BASE;

export class FilasDeRaiz {
  constructor(porParte = POR_PARTE) { this.porParte = porParte; this.partes = [new Map()]; }
  get size() { let n = 0; for (const p of this.partes) n += p.size; return n; }
  _parte(k) { for (const p of this.partes) if (p.has(k)) return p; return null; }
  has(k) { return !!this._parte(k); }
  get(k) { for (const p of this.partes) { const n = p.get(k); if (n !== undefined) return ler(n); } return undefined; }
  set(k, { comum, coinbase }) {
    if (!vale(comum) || !vale(coinbase)) throw new Error('contador de raiz fora do limite');
    let p = this._parte(k) ?? this.partes.find((x) => x.size < this.porParte);
    if (!p) this.partes.push(p = new Map());
    p.set(k, comum + coinbase * BASE);
    return this;
  }
  delete(k) { const p = this._parte(k); return !!p && p.delete(k); }
  * [Symbol.iterator]() { for (const p of this.partes) for (const [k, n] of p) yield [k, ler(n)]; }
}
