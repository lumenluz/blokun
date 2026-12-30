// Valores sempre em kostab inteiros: 1 BLUN = 100.000.000 kostab.
export const BLUN = 1e8, INICIAL = 100 * BLUN;
const DEGRAUS = { blun: [0, .01, .05, .1, .25, .5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000].map((v) => Math.round(v * BLUN)), kostab: [0, 1, 5, 10, 50, 100, 500, 1e3, 5e3, 1e4, 5e4, 1e5, 5e5, 1e6] };
/** Próximo valor redondo para cima ou para baixo. */
export function degrau(v, sobe, un, teto) { const d = DEGRAUS[un], x = sobe ? d.find((k) => k > v) ?? v * 2 : d.findLast((k) => k < v) ?? 0; return Math.max(0, Math.min(x, teto)); }
export const numero = (v, un, loc) => un === 'blun' ? (v / BLUN).toLocaleString(loc, { maximumFractionDigits: 8 }) : v.toLocaleString(loc);
/** Escolhe a unidade mais curta de ler. */
export const texto = (v, loc) => v !== 0 && Math.abs(v) < 1e5 ? `${numero(v, 'kostab', loc)} Kostab` : `${numero(v, 'blun', loc)} BLUN`;
/** Lê o que a pessoa digitou. Devolve kostab ou null. Vírgula ou ponto como decimal. */
export function le(t, un) {
  t = String(t).trim().replace(/\s/g, ''); if (un === 'kostab') { t = t.replace(/[.,]/g, ''); return /^\d{1,14}$/.test(t) ? Number(t) : null; }
  const u = Math.max(t.lastIndexOf(','), t.lastIndexOf('.')), i = u < 0 ? t : t.slice(0, u).replace(/[.,]/g, ''), f = u < 0 ? '' : t.slice(u + 1); if (!/^\d{0,6}$/.test(i) || !/^\d{0,8}$/.test(f) || !(i + f)) return null; return Number(i || 0) * BLUN + Number((f + '00000000').slice(0, 8));
}
