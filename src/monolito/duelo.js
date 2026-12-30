// O duelo valendo cartas ou BLUN, com a carteira. As regras do resultado estão em donos.js: ninguém precisa confiar em ninguém.
// 1. Cada um escolhe as cartas, fecha a jogada num lacre e manda o seu lado. 2. Os dois montam o mesmo pagamento e conferem.
// 3. Um assina e manda, o outro confere, assina e envia. 4. Depois que ele entra num bloco, cada um abre a sua jogada.
// Nenhum valor vai para a Blokun: só a taxa da rede, metade de cada um.
import { concatBytes, fromHex, textEncoder, toHex, u32be } from '../core/bytes.js';
import { taggedHash } from '../core/hash.js';
import { txidOf } from '../core/tx.js';
import { MIN_RAIZ_NOS } from '../core/raiz.js';
import { jogadaValida } from '../bluncard/regras.js';
import { MAX_CARTAS, combinado, fechar, lacre, pessoa } from './donos.js';
import { alturaDa, conferirAssinatura, destino, entrada, guardar, juntar, minha, pagamento, saldoDeRaiz } from './negocio.js';

/** Sobra em cada lado para abrir a jogada depois, com a taxa: sem isso alguém perderia por falta de troco. */
export const FOLGA = 2 * MIN_RAIZ_NOS;
const erro = (m) => { throw new Error(m); };
const valida = ({ tipo, aposta = 0, taxa }, n) => n >= 1 && n <= MAX_CARTAS && Number.isSafeInteger(taxa) && taxa > 0 && taxa % 2 === 0 && (tipo === 'carta' ? aposta === 0 : tipo === 'blun' && Number.isSafeInteger(aposta) && aposta >= n * MIN_RAIZ_NOS);

/** O meu lado. regra: { tipo: 'carta'|'blun', aposta, taxa }. Guarda a jogada na carteira antes de mostrar o lacre. */
export async function meuLado(w, chain, donos, regra, jogada) {
  const cartas = jogada.map(([h]) => h); if (!valida(regra, cartas.length)) erro('Duelo inválido');
  const pecas = cartas.map((h) => donos.pecas.get(h)), dono = pecas[0]?.dono;
  if (pecas.some((p) => !p || !minha(w, p.dono) || p.dono !== dono) || !jogadaValida(jogada, cartas.length, (h) => cartas.includes(h)) || new Set(cartas).size !== cartas.length) erro('Escolha só Blokitas suas, uma vez cada');
  const moedas = cartas.map((h) => { const k = donos.aVenda(h, dono, alturaDa(chain)), u = k && chain.utxo.get(k); return u ? { key: k, ...u } : erro(`A Blokita #${h} ainda não está pronta`); });
  const { lista, troco } = juntar(saldoDeRaiz(w, chain, donos).filter((u) => `${u.type}:${u.addrHex}` === dono), regra.taxa / 2 + 1 + FOLGA + (regra.aposta ?? 0), moedas), volta = troco + FOLGA + (regra.aposta ?? 0);
  // o sorteio sai da carteira e da moeda da primeira carta: com as 17 palavras dá para achar a jogada de novo
  const sal = (await taggedHash('blokun/duelo/sal', w.master, textEncoder.encode(moedas[0].key), u32be(cartas.length))).slice(0, 14), s = fechar(jogada, sal), l = toHex(await lacre(s));
  w.guardarJogada(l, toHex(s));
  return { dono, cartas: cartas.length, entradas: lista.map((u) => [u.key, u.chave]), volta, lacre: l };
}
/** O pagamento do duelo: igual nos dois aparelhos. lados: [quem abriu a sala, quem entrou]. */
export const montarDuelo = (regra, lados) => pagamento(lados.flatMap((l) => l.entradas.map(([k, c]) => entrada(k, c))),
  [...lados.map((l) => ({ value: 1, type: 1, addr: fromHex(l.lacre) })), ...lados.map((l) => ({ value: l.volta, ...destino(l.dono) }))], combinado({ tipo: regra.tipo, cartas: lados[0].cartas, aposta: regra.aposta ?? 0 }));

/** Confere o duelo inteiro pela minha cadeia, antes de assinar. eu: 0 ou 1. meu: o que meuLado devolveu. */
export function conferirDuelo(w, chain, donos, regra, lados, eu, meu) {
  const dele = lados[1 - eu]; if (!valida(regra, meu.cartas) || JSON.stringify(lados[eu]) !== JSON.stringify(meu) || !w.jogadaDe(meu.lacre)) erro('O seu lado do duelo mudou');
  if (dele?.cartas !== meu.cartas || dele.dono === meu.dono || minha(w, dele.dono) || dele.lacre === meu.lacre || !/^[0-9a-f]{64}$/.test(dele.lacre) || !Array.isArray(dele.entradas) || dele.entradas.length > 40 || !Number.isSafeInteger(dele.volta)) erro('O outro lado do duelo não confere');
  let soma = 0, cartas = 0;
  for (const [k, c] of dele.entradas) {
    const u = chain.utxo.get(k), p = donos.ancoras.get(k); if (!u || u.chave !== c || pessoa(u) !== dele.dono) erro('O outro lado usa uma moeda que não é dele'); soma += u.value;
    if (p) { if (donos.aVenda(p.h, dele.dono, alturaDa(chain)) !== k) erro('Uma Blokita do outro lado não está pronta'); cartas++; }
  }
  // mesa com carta a mais mudaria qual carta garante a aposta: cada lado põe exatamente o combinado
  if (cartas !== meu.cartas) erro('O outro lado não pôs as cartas combinadas');
  if (dele.volta !== soma - regra.taxa / 2 - 1 || dele.volta < FOLGA + (regra.aposta ?? 0)) erro('O outro lado não tem o saldo da aposta');
  return montarDuelo(regra, lados);
}
/** Assina o meu lado. Devolve as minhas assinaturas, na ordem das minhas entradas. */
export async function assinarDuelo(w, chain, donos, regra, lados, eu, meu) {
  const { tx, minhas } = await w.assinarJunto(chain, conferirDuelo(w, chain, donos, regra, lados, eu, meu)); return minhas.map((i) => concatBytes(Uint8Array.of(tx.inputs[i].nos.length), ...tx.inputs[i].nos, tx.inputs[i].sigs[0]));
}
/** O segundo a assinar: confere as assinaturas do outro, assina o seu lado e devolve o pagamento pronto para enviar. */
export async function fecharDuelo(w, chain, donos, regra, lados, eu, meu, dele) {
  const corpo = conferirDuelo(w, chain, donos, regra, lados, eu, meu), txid = await txidOf(corpo), inicio = eu ? 0 : lados[0].entradas.length, prontas = [];
  if (dele?.length !== lados[1 - eu].entradas.length) erro('assinatura do outro lado inválida');
  for (const [n, b] of dele.entries()) prontas.push(await conferirAssinatura(txid, inicio + n, corpo.inputs[inicio + n], destino(lados[1 - eu].dono), b));
  const { tx, txidHex } = await w.assinarJunto(chain, corpo); prontas.forEach((p, n) => Object.assign(tx.inputs[inicio + n], p));
  return guardar(w, tx, txidHex, { amount: 0, to: lados[1 - eu].dono.split(':')[1], fee: regra.taxa });
}

/** Paga do endereço que duelou, e só dele: é assim que a cadeia sabe quem abriu a jogada ou pagou a aposta. */
async function doMeuEndereco(w, chain, donos, dono, saidas, taxa, devolucao, dados) {
  const total = saidas.reduce((s, o) => s + o.value, 0) + taxa, moedas = saldoDeRaiz(w, chain, donos).filter((u) => `${u.type}:${u.addrHex}` === dono);
  let { lista, troco } = juntar(moedas, total + (saidas.length ? 0 : MIN_RAIZ_NOS)); if (!saidas.length) troco += MIN_RAIZ_NOS;
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [...saidas, ...(troco ? [{ value: troco, ...destino(dono) }] : [])], devolucao));
  return guardar(w, tx, txidHex, { ...dados, fee: taxa });
}
export const meuLugar = (w, d) => d.lados.findIndex((x) => minha(w, x));
/** Abre a minha jogada na cadeia. Só a taxa sai do saldo. */
export async function abrirJogada(w, chain, donos, d, taxa) {
  const k = meuLugar(w, d), s = k >= 0 && w.jogadaDe(d.lacres[k]); if (d.fim || d.deve || d.jogadas[k]) erro('Não há jogada para abrir'); if (!s) erro('A jogada deste duelo não está neste aparelho');
  return doMeuEndereco(w, chain, donos, d.lados[k], [], taxa, { type: 1, addr: fromHex(s) }, { amount: 0, to: d.lados[k].split(':')[1] });
}
/** Paga a aposta perdida. Sem pagar no prazo, as cartas jogadas passam para quem ganhou. */
export async function pagarAposta(w, chain, donos, d, taxa) {
  if (!d.deve || d.fim || meuLugar(w, d) !== d.deve.quem) erro('Não há aposta para pagar'); const para = d.lados[1 - d.deve.quem];
  return doMeuEndereco(w, chain, donos, d.lados[d.deve.quem], [{ value: d.deve.valor, ...destino(para) }], taxa, null, { amount: d.deve.valor, to: para.split(':')[1] });
}
