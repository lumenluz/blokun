// Entrar na pool quando ela ainda não está pronta: tenta de novo até dar certo ou a pessoa desistir. Nunca troca a pool pela
// mineração sozinha sem a pessoa escolher (decisão do Batista em 31/12/2026): num celular, sozinho quase nunca acha um bloco.
const PAUSAS = [3, 5, 10, 20, 30], dormir = (s) => new Promise((r) => { setTimeout(r, s * 1000); });
/** tenta(): true quando entrou. segue(): a pessoa ainda quer? Devolve true se entrou e ela ainda queria. */
export async function insistir({ tenta, segue, aoEsperar = () => {}, dorme = dormir }) {
  for (let i = 0; segue(); i++) {
    if (await tenta()) return segue(); if (!segue()) break;
    const s = PAUSAS[Math.min(i, PAUSAS.length - 1)]; aoEsperar(s); await dorme(s);
  }
  return false;
}
