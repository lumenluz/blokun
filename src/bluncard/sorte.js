// O jogo é sorte: as cartas, a posição na mesa e qual número vale. O maior número vence a coluna; quem vence mais colunas
// leva o duelo, e a soma desempata. Os dois lados saem do mesmo baralho.
/** Inteiro de 0 a n-1, sem vício, com o sorteio criptográfico do aparelho. */
export function acaso(n) { const t = 2 ** 32 - 2 ** 32 % n, b = new Uint32Array(1); do crypto.getRandomValues(b); while (b[0] >= t); return b[0] % n; }
export function sorteia(cartas, n, ao = acaso) { const m = cartas.slice(); for (let i = 0; i < 2 * n; i++) { const j = i + ao(m.length - i); [m[i], m[j]] = [m[j], m[i]]; } return [0, 1].map((s) => m.slice(s * n, s * n + n).map((c) => ({ ...c, p: ao(2) }))); }
export const forca = (c) => c.p ? c.d : c.a;
export function julga(lados) {
  const colunas = lados[0].map((c, i) => { const f = [forca(c), forca(lados[1][i])], perde = f[0] === f[1] ? -1 : f[0] > f[1] ? 1 : 0; return { forca: f, perde }; }), placar = [0, 1].map((s) => colunas.filter((c) => c.perde === 1 - s).length), soma = [0, 1].map((s) => colunas.reduce((t, c) => t + c.forca[s], 0));
  const d = placar[0] - placar[1] || soma[0] - soma[1]; return { colunas, placar, soma, vence: d > 0 ? 0 : d < 0 ? 1 : -1, desempate: placar[0] === placar[1] && d !== 0 };
}
