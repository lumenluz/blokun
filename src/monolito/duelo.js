// O duelo valendo cartas ou BLUN, com a carteira. As regras do resultado estão em donos.js: ninguém precisa confiar em ninguém.
// 1. Um jogador lança o desafio: cartas na mesa e a jogada fechada num lacre. 2. Outro aceita, do mesmo jeito. 3. Cada um abre a
// sua jogada. 4. Na aposta em BLUN, quem perdeu paga. Cada passo é um pagamento só de quem o faz: se o outro sumir, nada meu
// fica preso, e os dois não precisam estar no app ao mesmo tempo. Nenhum valor vai para a Blokun: só a taxa da rede.
import { fromHex, textEncoder, toHex } from '../core/bytes.js';
import { taggedHash } from '../core/hash.js';
import { MIN_RAIZ_NOS } from '../core/raiz.js';
import { REVERTE, jogadaValida } from '../bluncard/regras.js';
import { ESPERA, MARCA, MAX_CARTAS, aceite, desafio, fechar, lacre, lerAceite, pessoa, valorDa } from './donos.js';
import { CONFIRMA_RESERVA, alturaDa, destino, doMeuEndereco, entrada, guardar, juntar, minha, pagamento, saldoDeRaiz } from './negocio.js';

/** Sobra para abrir a jogada depois, com a taxa: sem isso alguém perderia por falta de troco. */
export const FOLGA = 2 * MIN_RAIZ_NOS;
/** Perto do fim do prazo o aceite poderia chegar tarde: o app não deixa. */
export const ULTIMO_ACEITE = ESPERA - 6;
const erro = (m) => { throw new Error(m); };
const sorteio = async (w, semente) => (await taggedHash('blokun/duelo/sal', w.master ?? erro('Carteira trancada'), textEncoder.encode(semente))).slice(0, 14);

/** Põe as cartas na mesa com a jogada fechada. mesa: alturas; pode ter mais cartas do que a jogada usa, para esconder a escolha. */
async function porNaMesa(w, chain, donos, { cartas, aposta }, jogada, mesa, taxa, campo) {
  const pecas = mesa.map((h) => donos.pecas.get(h)), dono = pecas[0]?.dono;
  if (mesa.length < cartas || mesa.length > MAX_CARTAS || new Set(mesa).size !== mesa.length || pecas.some((p) => !p || !minha(w, p.dono) || p.dono !== dono)) erro('Escolha só Blokitas suas, uma vez cada');
  if (!jogadaValida(jogada, cartas, (h) => mesa.includes(h)) || new Set(jogada.map(([h]) => h)).size !== cartas) erro('Jogada inválida');
  const ordem = [...mesa].sort((a, b) => a - b), moedas = ordem.map((h) => { const k = donos.pronta(h, dono, alturaDa(chain)), u = k && chain.utxo.get(k); return u ? { key: k, ...u } : erro('Uma das cartas ainda não está pronta'); });
  const devolve = ordem.reduce((t, h) => t + valorDa(h), 0), falta = devolve + 1 + taxa + FOLGA + aposta, { lista, troco } = juntar(saldoDeRaiz(w, chain, donos).filter((u) => `${u.type}:${u.addrHex}` === dono), falta, moedas), para = destino(dono);
  // o sorteio sai da carteira e da moeda da primeira carta: com as 17 palavras dá para achar a jogada de novo
  const s = fechar(jogada, await sorteio(w, moedas[0].key)), l = await lacre(s); w.guardarJogada(toHex(l), toHex(s));
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [{ value: 1, type: 1, addr: l }, ...ordem.map((h) => ({ value: valorDa(h), ...para })), { value: troco + FOLGA + aposta, ...para }], campo));
  return guardar(w, tx, txidHex, { amount: 0, to: dono.split(':')[1], fee: taxa });
}
/** regra: { tipo: 'carta'|'blun', cartas, aposta }. */
export async function desafiar(w, chain, donos, regra, jogada, mesa, taxa) {
  const { tipo, cartas, aposta = 0 } = regra; if (!(cartas >= 1 && cartas <= MAX_CARTAS) || (tipo === 'carta' ? aposta !== 0 : tipo !== 'blun' || !Number.isSafeInteger(aposta) || aposta < cartas * MARCA)) erro('A aposta mínima é 0,01 BLUN por carta');
  return porNaMesa(w, chain, donos, { cartas, aposta }, jogada, mesa, taxa, desafio({ tipo, cartas, aposta }));
}
/** Alguém já aceitou, e o aceite espera o próximo bloco? O segundo gastaria a taxa à toa. */
export const aceiteNaFila = (chain, id) => [...chain.mempool.values()].find((m) => { const a = m.tx.version === 2 && lerAceite(m.tx.devolucao); return a && id.startsWith(a); }) ?? null;
/** d: o desafio como a pessoa o viu. Se a cadeia mostra outro, nada é assinado. */
export async function aceitar(w, chain, donos, d, jogada, mesa, taxa) {
  const x = donos.duelos.find((q) => q.id === d.id); if (!x || x.fim || x.lados[1] || aceiteNaFila(chain, d.id)) erro('Este desafio não está mais aberto'); if (minha(w, x.lados[0])) erro('Este desafio é seu');
  if (x.tipo !== d.tipo || x.cartas !== d.cartas || x.aposta !== d.aposta) erro('O desafio mudou. Veja de novo.'); if (donos.altura - x.criou > ULTIMO_ACEITE) erro('O prazo deste desafio está no fim');
  return porNaMesa(w, chain, donos, x, jogada, mesa, taxa, aceite(x.id));
}

export const meuLugar = (w, d) => d.lados.findIndex((x) => x && minha(w, x));
/** Blocos em cima do último passo. Antes de 3, uma troca de ramo poderia desfazer o aceite com a minha jogada já à vista. */
export const firme = (donos, d) => donos.altura - (d.deve?.desde ?? d.abriu) + 1 >= CONFIRMA_RESERVA;
/** A jogada que está no lacre: a guardada neste aparelho ou, numa carteira recuperada, refeita pelas 17 palavras. */
export async function acharJogada(w, d) {
  const k = meuLugar(w, d); if (k < 0) return null; const s = w.jogadaDe(d.lacres[k]); if (s) return s; const sal = await sorteio(w, d.sementes[k]); let n = 0;
  const tenta = async (j, revertes) => {
    if (j.length === d.cartas) { const f = fechar(j, sal); if (++n % 8 === 0) await new Promise((r) => { setTimeout(r, 0); }); return toHex(await lacre(f)) === d.lacres[k] ? toHex(f) : null; }
    for (const h of d.mesa[k]) if (!j.some(([x]) => x === h)) for (const p of revertes ? [0, 1] : [0, 1, REVERTE]) { const r = await tenta([...j, [h, p]], revertes || p === REVERTE); if (r) return r; } return null;
  };
  const r = await tenta([], false); if (r) w.guardarJogada(d.lacres[k], r); return r;
}
/** Abre a minha jogada na cadeia. Só a taxa sai do saldo. */
export async function abrirJogada(w, chain, donos, d, taxa) {
  const k = meuLugar(w, d); if (k < 0 || !d.lados[1] || d.fim || d.deve || d.jogadas[k]) erro('Não há jogada para abrir'); if (!firme(donos, d)) erro('Falta a rede confirmar o duelo. Tente em alguns minutos.');
  const s = await acharJogada(w, d); if (!s) erro('A jogada deste duelo não é desta carteira');
  return doMeuEndereco(w, chain, donos, d.lados[k], [], taxa, { type: 1, addr: fromHex(s) }, { amount: 0, to: d.lados[k].split(':')[1] });
}
/** A aposta já saiu e espera o próximo bloco? Pagar duas vezes não teria volta. */
export const apostaNaFila = (w, chain, d) => !!d.deve && [...chain.mempool.values()].some((m) => m.tx.outputs.some((o) => o.value === d.deve.valor && pessoa({ type: 1, ...o }) === d.lados[1 - d.deve.quem]) && m.tx.inputs.every((e) => { const u = chain.utxo.get(`${toHex(e.prevTxid)}:${e.prevIndex}`); return u && w.isMine(u.addrHex ?? toHex(u.addr)); }));
/** Paga a aposta perdida. Sem pagar no prazo, as cartas jogadas passam para quem ganhou. */
export async function pagarAposta(w, chain, donos, d, taxa) {
  if (!d.deve || d.fim || meuLugar(w, d) !== d.deve.quem) erro('Não há aposta para pagar'); if (apostaNaFila(w, chain, d)) erro('A aposta já foi enviada'); if (!firme(donos, d)) erro('Falta a rede confirmar o duelo. Tente em alguns minutos.'); const para = d.lados[1 - d.deve.quem];
  return doMeuEndereco(w, chain, donos, d.lados[d.deve.quem], [{ value: d.deve.valor, ...destino(para) }], taxa, null, { amount: d.deve.valor, to: para.split(':')[1] });
}
