// Semente de cada peça: sai só do hash do bloco. A mesma entrada dá sempre a mesma peça, em qualquer aparelho.
const Monolito = (() => {
  const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
  const bytes = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
  const sha = async (u) => new Uint8Array(await crypto.subtle.digest('SHA-256', u));
  /** O hash já cobre horário, transações e bloco anterior; a posição separa as peças do mesmo bloco. */
  const seedDe = (hash, seq = 1) => sha(Uint8Array.from([...new TextEncoder().encode('blokun/monolito/v1'), ...bytes(hash), 0, 0, 0, seq]));
  return { hex, bytes, sha, seedDe };
})();
