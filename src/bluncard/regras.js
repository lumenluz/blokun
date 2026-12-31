// As regras. A força da carta é o grau de mineração do bloco: quantas vezes a prova venceu o alvo. Sem ajuste nenhum.
//   Ataque: a carta mais forte vence.
//   Defesa: a força dobra, mas só segura. Não vence.
//   Reverte (um por duelo): a força do rival volta contra ele. A carta mais fraca vence. Sem ataque, não há o que reverter.
export const ATAQUE = 0;
export const DEFESA = 1;
export const REVERTE = 2;
export const INICIO = 10;
export const MINIMO = 5;
/** Arredonda como a carta mostra: o número que se lê é o que decide. */
export const grau = (x) => x < 10 ? Math.round(x * 100) / 100 : x < 100 ? Math.round(x * 10) / 10 : Math.round(x);
/** Força em jogo: dobra na Defesa. Conta em centésimos, para não sobrar resto de ponto flutuante. */
export const forca = (c) => Math.round(c.g * 100) * (c.p === DEFESA ? 2 : 1) / 100;
/** Inteiro de 0 a n-1, sem vício, com o sorteio criptográfico do aparelho. */
export function acaso(n) { const t = 2 ** 32 - 2 ** 32 % n, b = new Uint32Array(1); do crypto.getRandomValues(b); while (b[0] >= t); return b[0] % n; }
function coluna(x, y) {
  const f = [forca(x), forca(y)], maior = f[0] === f[1] ? -1 : f[0] > f[1] ? 0 : 1, perde = (v) => v < 0 ? -1 : 1 - v, r = (v, tipo) => ({ forca: f, perde: v, tipo });
  if (x.p === DEFESA && y.p === DEFESA) return r(-1, 'defesas');
  if (x.p === DEFESA || y.p === DEFESA) { const d = x.p === DEFESA ? 0 : 1; if ((d ? x : y).p === REVERTE) return r(-1, 'vazio'); return maior === 1 - d ? r(d, 'fura') : r(-1, 'segura'); }
  if (x.p === REVERTE && y.p === REVERTE) return r(perde(maior), maior < 0 ? 'iguais' : 'anula');
  if (maior < 0) return r(-1, 'iguais'); if (x.p === ATAQUE && y.p === ATAQUE) return r(perde(maior), 'ataque');
  const q = x.p === REVERTE ? 0 : 1; return maior === q ? r(q, 'falha') : r(1 - q, 'reverte');
}
export function julga(lados) { const colunas = lados[0].map((c, i) => coluna(c, lados[1][i])), placar = [0, 1].map((s) => colunas.filter((c) => c.perde === 1 - s).length); return { colunas, placar, vence: placar[0] === placar[1] ? -1 : placar[0] > placar[1] ? 0 : 1 }; }
/** Divide o valor pelas cartas. O que não divide vai de 1 em 1 kostab para as primeiras: nada some. */
export const parcelas = (valor, n) => Array.from({ length: n }, (_, i) => Math.floor(valor / n) + (i < valor % n ? 1 : 0));
/** Cada carta paga a quem a venceu. Coluna sem vencedor não paga. */
export function acerta(r, tipo, valor, lados) {
  const p = parcelas(valor, r.colunas.length), quais = (s) => r.colunas.flatMap((c, i) => c.perde === s ? [lados[s][i].h] : []);
  return tipo === 'carta' ? { moedas: 0, ganhas: quais(1), perdidas: quais(0) } : { moedas: r.colunas.reduce((t, c, i) => t + (c.perde === 1 ? p[i] : c.perde === 0 ? -p[i] : 0), 0), ganhas: [], perdidas: [] };
}
/** Jogada: [[altura do bloco, modo], …], uma por coluna. */
export const jogadaValida = (j, n, existe) => Array.isArray(j) && j.length === n && j.every((x) => Array.isArray(x) && x.length === 2 && Number.isSafeInteger(x[0]) && existe(x[0]) && [ATAQUE, DEFESA, REVERTE].includes(x[1])) && j.filter((x) => x[1] === REVERTE).length <= 1;
const tira = (m, n, ao) => { m = m.slice(); for (let i = 0; i < n; i++) { const j = i + ao(m.length - i); [m[i], m[j]] = [m[j], m[i]]; } return m.slice(0, n); };
/** Baralho de treino: quem fica com menos de 5 cartas volta a ter 10, sorteadas. */
export function completa(minhas, todas, ao = acaso) { if (minhas.length >= MINIMO) return minhas; return [...minhas, ...tira(todas.map((c) => c.h).filter((h) => !minhas.includes(h)), INICIO - minhas.length, ao)]; }
/** O computador tem uma mão de 10, como quem começa, e joga sem olhar a sua jogada. */
export function robo(todas, minhas, n, ao = acaso) {
  const livres = todas.filter((c) => !minhas.includes(c.h)), mao = tira(livres.length >= INICIO ? livres : todas, INICIO, ao).sort((a, b) => b.g - a.g), usa = tira(mao.slice(0, n + 2), n, ao).sort((a, b) => b.g - a.g), sorte = ao(100), rev = sorte < 72 ? n - 1 : sorte < 86 ? ao(n) : -1;
  return tira(usa.map((c, i) => [c.h, i === rev ? REVERTE : ao(100) < 66 ? ATAQUE : DEFESA]), n, ao);
}
