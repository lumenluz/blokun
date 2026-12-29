// Refaz no aparelho a prova de quem achou o bloco (mesma regra de src/monolito/achador.js no repositório).
const Achador = (() => {
  const { sha, hex } = Monolito, u = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), igual = (a, b) => hex(a) === hex(b);
  const junta = (...p) => Uint8Array.from(p.flatMap((x) => [...x])), texto = (s) => new TextEncoder().encode(s), B32 = 'abcdefghijklmnopqrstuvwxyz234567';
  async function endereco(tipo, addr) {
    const c = (await sha(junta(texto('blokun/addrcheck/v2blk1'), [tipo], addr))).slice(0, 4);
    let bits = 0, v = 0, o = 'blk1';
    for (const b of [tipo, ...addr, ...c]) { v = (v << 8) | b; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } v &= 31; }
    return bits ? o + B32[(v << (5 - bits)) & 31] : o;
  }
  /** cabecalho: 81 bytes. p: { cb, ramo, meta?, lista? }. Devolve o endereço de quem achou, ou lança erro. */
  async function dono(cabecalho, p) {
    const cb = u(p.cb); let h = await sha(cb);
    for (const r of p.ramo) h = await sha(junta(h, u(r)));
    if (!igual(h, cabecalho.slice(33, 65))) throw new Error('merkle');
    const e = 7, extra = cb.slice(e, e + cb[6]);
    if (cb[1] !== 0) throw new Error('coinbase');
    if (new TextDecoder().decode(extra.slice(0, 4)) !== 'BKP1' || extra.length < 36) { const s = e + cb[6] + 1; return endereco(cb[s + 8], cb.slice(s + 9, s + 41)); }
    const meta = u(p.meta), lista = u(p.lista);
    if (!igual(await sha(meta), extra.slice(4, 36))) throw new Error('meta');
    if (!igual(await sha(lista), meta.slice(37, 69))) throw new Error('lista');
    return endereco(lista[2], lista.slice(3, 35));
  }
  const curto = (a) => a.slice(0, 9) + '…' + a.slice(-5);
  return { dono, endereco, curto };
})();

