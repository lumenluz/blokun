// Blokun — fila dos pagamentos que chegam pelos relays e ainda não foram conferidos.
//
// Conferir uma assinatura custa caro (milissegundos), então há um limite por segundo. Quem espera a vez é escolhido por
// sorteio em camadas: primeiro o tipo, depois o relay, depois a moeda. Assim nenhum relay e nenhuma moeda ocupa a vez dos outros.

/** Parte da vaga de cada tipo quando todos esperam. Nenhum fica sem vez. */
export const PARTES = { moeda: 6, minha: 3, desconhecida: 1 };
// Por tipo e por relay. Cabe a maior página que o aparelho pede de uma vez.
export const MAX_ESPERA = 1024, MAX_ESPERA_BYTES = 2 * 1024 * 1024;

const sorteia = (lista) => lista[Math.floor(Math.random() * lista.length)];

export class FilaPagamentos {
  constructor() { this.filas = new Map(Object.keys(PARTES).map((tipo) => [tipo, new Map()])); }

  get tamanho() { let n = 0; for (const relays of this.filas.values()) for (const f of relays.values()) n += f.ids.size; return n; }

  doRelay(relay) { let n = 0; for (const relays of this.filas.values()) n += relays.get(relay)?.ids.size ?? 0; return n; }

  /** item = { id, moeda, bytes, … }; id identifica os bytes exatos. Falso se este relay já tem os mesmos bytes esperando. */
  entra(relay, tipo, item) {
    const relays = this.filas.get(tipo);
    let f = relays.get(relay);
    if (!f) relays.set(relay, f = { moedas: new Map(), ids: new Set(), bytes: 0 });
    if (f.ids.has(item.id)) return false;
    const grupo = f.moedas.get(item.moeda);
    if (grupo) grupo.push(item); else f.moedas.set(item.moeda, [item]);
    f.ids.add(item.id); f.bytes += item.bytes.length;
    // Cheia: sai um da moeda mais repetida. Sem repetição, um sorteado.
    while (f.ids.size > 1 && (f.ids.size > MAX_ESPERA || f.bytes > MAX_ESPERA_BYTES)) {
      let maior = 1;
      for (const g of f.moedas.values()) if (g.length > maior) maior = g.length;
      this._tira(relays, relay, f, sorteia([...f.moedas].filter(([, g]) => g.length === maior))[0]);
    }
    return true;
  }

  /** O próximo a conferir, ou null. */
  sai() {
    const tipos = [...this.filas].filter(([, relays]) => relays.size).map(([tipo]) => tipo);
    if (!tipos.length) return null;
    let n = Math.random() * tipos.reduce((s, t) => s + PARTES[t], 0);
    const tipo = tipos.find((t) => (n -= PARTES[t]) < 0) ?? tipos[0];
    const relays = this.filas.get(tipo), relay = sorteia([...relays.keys()]), f = relays.get(relay);
    return { tipo, relay, ...this._tira(relays, relay, f, sorteia([...f.moedas.keys()])) };
  }

  _tira(relays, relay, f, moeda) {
    const grupo = f.moedas.get(moeda), [item] = grupo.splice(Math.floor(Math.random() * grupo.length), 1);
    if (!grupo.length) f.moedas.delete(moeda);
    f.ids.delete(item.id); f.bytes -= item.bytes.length;
    if (!f.ids.size) relays.delete(relay);
    return item;
  }

  limpa() { for (const relays of this.filas.values()) relays.clear(); }
}
