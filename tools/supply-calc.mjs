// Cálculo puro da oferta do BLUN a partir dos blocos da cadeia principal (formato de getblock nível 2 do
// blokund, com as quantias já como texto). Usado por tools/supply.mjs e testado em tests/supply.test.mjs.
// Não toca em consenso: só soma o que a cadeia já validou.
//
//   total_supply        = soma de todas as saídas não gastas (moedas que existem)
//   immature_coinbase   = recompensas de mineração que ainda não podem ser gastas (regra de amadurecimento)
//   circulating_supply  = total_supply − immature_coinbase
//   used_key_outputs    = saídas paradas em endereços cuja chave de uso único já assinou um gasto
//                         (existem e contam na oferta, mas gastá-las com segurança exige cuidado: informativo)

export const KOSTAB = 100_000_000n;

/** Quantia exata em kostab a partir do texto do nó (até 8 casas), sem ponto flutuante. */
export function kostab(txt) {
  const m = /^(-?)(\d+)(?:\.(\d{1,8}))?$/.exec(String(txt));
  if (!m) throw new Error(`quantia inválida: ${txt}`);
  const v = BigInt(m[2]) * KOSTAB + BigInt((m[3] || '').padEnd(8, '0') || '0');
  return m[1] ? -v : v;
}

/** kostab → texto em BLUN sem zeros à direita ("12.5", "3"). */
export function blun(k) {
  const neg = k < 0n; const s = (neg ? -k : k).toString().padStart(9, '0');
  const int = s.slice(0, -8), frac = s.slice(-8).replace(/0+$/, '');
  return (neg ? '-' : '') + (frac ? `${int}.${frac}` : int);
}

/** Emissão máxima pelas regras: soma de todas as recompensas até a recompensa chegar a zero. */
export function emissaoMaxima({ initialReward, halvingInterval }) {
  let total = 0n;
  const r0 = BigInt(initialReward), n = BigInt(halvingInterval);
  for (let k = 0n; (r0 >> k) > 0n; k++) total += n * (r0 >> k);
  return total;
}

/** Teto da emissão até a altura h (recompensas cheias de todos os blocos 1..h). */
export function tetoEmissao(h, { initialReward, halvingInterval }) {
  let total = 0n;
  const r0 = BigInt(initialReward);
  for (let a = 1; a <= h; a++) total += r0 >> BigInt(Math.floor((a - 1) / halvingInterval));
  return total;
}

/**
 * Soma a oferta. `blocos` é a cadeia principal em ordem, do gênese (altura 0) até a ponta.
 * @returns {{altura:number, existe:bigint, imatura:bigint, circulante:bigint, emitidoCoinbase:bigint,
 *            comSaldo:number, chaveUsada:bigint, saidas:number}}
 */
export function calcularOferta(blocos, { coinbaseMaturity }) {
  const utxo = new Map();          // txid:vout → { a, v, cb, h }
  const assinou = new Set();       // endereços cuja chave de uso único já assinou um gasto
  let emitidoCoinbase = 0n, altura = -1;
  for (const b of blocos) {
    if (b.height !== altura + 1) throw new Error(`altura fora de ordem: ${b.height} depois de ${altura}`);
    altura = b.height;
    for (const t of b.tx) {
      const coinbase = t.vin[0]?.coinbase !== undefined;
      if (coinbase) for (const o of t.vout) emitidoCoinbase += kostab(o.value);
      else for (const i of t.vin) {
        const k = `${i.txid}:${i.vout}`;
        const u = utxo.get(k);
        if (!u) throw new Error(`entrada desconhecida ${k}`);
        utxo.delete(k);
        assinou.add(u.a);
      }
      for (const o of t.vout) utxo.set(`${t.txid}:${o.n}`, { a: o.scriptPubKey.address, v: kostab(o.value), cb: coinbase, h: b.height });
    }
  }
  let existe = 0n, imatura = 0n, chaveUsada = 0n;
  const porEndereco = new Map();
  for (const u of utxo.values()) {
    existe += u.v;
    // Mesma regra do consenso (src/core/chain.js): no próximo bloco, altura + 1 − h < amadurecimento.
    if (u.cb && altura + 1 - u.h < coinbaseMaturity) imatura += u.v;
    if (assinou.has(u.a)) chaveUsada += u.v;
    porEndereco.set(u.a, (porEndereco.get(u.a) || 0n) + u.v);
  }
  const comSaldo = [...porEndereco.values()].filter((v) => v > 0n).length;
  return { altura, existe, imatura, circulante: existe - imatura, emitidoCoinbase, comSaldo, chaveUsada, saidas: utxo.size };
}
