// O duelo com a carteira: separar as fichas, trazer as cartas para o endereço que joga e assinar cada passo. As regras estão em
// rodada.js. Nenhum valor vai para a Blokun: só a taxa da rede, e cada pessoa só assina o que é dela.
import { fromHex, toHex } from '../core/bytes.js';
import { MIN_RAIZ_NOS } from '../core/raiz.js';
import { valorDa } from './donos.js';
import { ESPERA, abrir, aceita, apostaValida, fechar, jogadaCerta, lacre, mesa, mostra, paga } from './rodada.js';
import { destino, doMeuEndereco, entrada, guardar, juntar, minha, pagamento, saldoDeRaiz } from './negocio.js';

/**
 * Fichas: moedas pequenas do próprio jogador. O troco de um Endereço Raiz leva 12 blocos para poder ser gasto; com uma moeda só,
 * daria para um passo a cada 2 horas. Cada duelo usa 2. Decisão do Batista em 31/12/2026: 20 de 0,02 BLUN.
 */
export const FICHAS = 20;
export const FICHA = 2_000_000;
const erro = (m) => { throw new Error(m); }, nomeDe = (r) => `${r.tipo}:${r.addr}`;

/** Moedas do endereço que joga, prontas para gastar e ainda amadurecendo. */
const doEndereco = (l, eu) => l.filter((u) => `${u.type}:${u.addrHex}` === eu);
export function preparo(w, chain, donos, eu, taxa) {
  const serve = (u) => u.value >= taxa + MIN_RAIZ_NOS, c = w.coins(chain), prontas = doEndereco(saldoDeRaiz(w, chain, donos), eu), novas = [...doEndereco(c.immature.filter((u) => u.chave !== undefined && !donos.ancoras.has(u.key)), eu), ...c.incoming.filter((u) => u.raizNaFila && u.addrHex === eu.split(':')[1]).map((u) => ({ ...u, height: chain.height + 1 }))].filter(serve);
  const miuda = (u) => u.value <= 5 * FICHA, vem = novas.filter(miuda), boas = prontas.filter(serve); // moeda grande também serve, mas prenderia o troco dela: só quando não há ficha
  return { fichas: boas.filter(miuda).length, grandes: boas.filter((u) => !miuda(u)).length, vindo: vem.length, faltam: vem.length ? Math.max(1, Math.min(...vem.map((u) => u.height)) + 12 - 1 - chain.height) : 0, saldo: prontas.reduce((s, u) => s + u.value, 0) };
}
/** Em quantas partes o saldo se divide junto com as fichas, e o menor tamanho de cada uma. Decisão do Batista em 31/12/2026. */
export const PARTES = 8;
const PARTE = 1e8;
/**
 * Parte um valor em moedas iguais, sem perder nem criar 1 kostab. Quem perde uma aposta paga com uma delas, e só o troco dessa
 * espera 12 blocos: com uma moeda só, o saldo inteiro esperaria.
 */
export function repartir(valor, partes = PARTES) { const n = Math.max(1, Math.min(partes, Math.floor(valor / PARTE))), base = Math.floor(valor / n); return valor ? Array.from({ length: n }, (_, i) => base + (i < valor % n ? 1 : 0)) : []; }
/** Separa as fichas. Devolve null quando não há saldo de Endereço Raiz para isso. */
export async function separarFichas(w, chain, donos, raiz, quantas, taxa) {
  const para = { type: raiz.tipo, addr: fromHex(raiz.addr) }, falta = quantas * FICHA + taxa, moedas = saldoDeRaiz(w, chain, donos).filter((u) => u.value >= 2 * FICHA), divide = moedas.filter((u) => u.value > 5 * FICHA).length < PARTES;
  // a menor moeda que rende as partes todas: as maiores continuam livres enquanto esta amadurece
  const boa = divide && moedas.filter((u) => u.value >= falta + PARTES * PARTE).sort((a, b) => a.value - b.value)[0]; let j; try { j = boa ? { lista: [boa], troco: boa.value - falta } : juntar(moedas, falta); } catch { return null; }
  const troco = divide ? repartir(j.troco) : j.troco ? [j.troco] : [], { tx, txidHex } = await w.assinarJunto(chain, pagamento(j.lista.map((u) => entrada(u.key, u.chave)), [...Array.from({ length: quantas }, () => ({ value: FICHA, ...para })), ...troco.map((value) => ({ value, ...para }))]));
  return guardar(w, tx, txidHex, { amount: 0, to: raiz.addr, fee: taxa });
}
/** Quem só tem saldo em endereços comuns passa primeiro um pouco para o Endereço Raiz. */
export const trazerSaldo = (w, chain, raiz, taxa) => w.pay(chain, fromHex(raiz.addr), FICHAS * FICHA + 10 * FICHA, taxa, { toType: raiz.tipo, propria: true, channel: 'internet' });
/** Traz para o endereço que joga uma peça que está em outro endereço meu, como as achadas pela pool. */
export async function trazerCarta(w, chain, donos, h, raiz, taxa) {
  const p = donos.pecas.get(h), eu = nomeDe(raiz); if (!p || !minha(w, p.dono) || p.dono === eu || p.duelo || p.venda) erro('Esta Blokita não pode ser trazida agora');
  const m = valorDa(h), para = destino(eu), ancora = p.ancora && w.coins(chain).spendable.find((u) => u.key === p.ancora), dela = doEndereco(saldoDeRaiz(w, chain, donos), p.dono).sort((a, b) => a.value - b.value); if (p.ancora && !ancora) erro('Esta Blokita ainda está mudando de endereço'); if (!ancora && !dela.length) return null;
  const { lista, troco } = juntar(saldoDeRaiz(w, chain, donos), 2 * m + taxa, ancora ? [ancora] : [dela.find((u) => u.value >= 2 * m + taxa + MIN_RAIZ_NOS) ?? dela.at(-1)]);
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [{ value: m, ...para }, ...(troco ? [{ value: troco, ...para }] : []), { value: m, ...para }]));
  return guardar(w, tx, txidHex, { amount: 0, to: raiz.addr, fee: taxa });
}

/** Fecha a jogada num lacre e guarda o segredo na carteira antes de qualquer outra coisa. */
export async function lacrar(w, jogada) { const s = fechar(jogada, crypto.getRandomValues(new Uint8Array(14))), l = toHex(await lacre(s)); w.guardarJogada(l, toHex(s)); return { lacre: l, segredo: toHex(s) }; }
/** Dá para começar? A conta que a tela mostra e que é refeita antes de assinar. */
export function podeJogar(previa, eu, { tipo, cartas, aposta = 0 }, jogada, prep, taxa) {
  if (!apostaValida(tipo, cartas, aposta)) return 'A aposta mínima é 0,01 BLUN por carta'; if (previa.rodadas.ativo.has(eu)) return 'O seu último duelo ainda não terminou';
  if (!jogadaCerta(jogada, cartas, previa.rodadas.de(eu))) return 'Escolha só Blokitas suas, uma vez cada'; if (prep.fichas + prep.grandes < 2) return 'As suas fichas ainda estão voltando'; if (prep.saldo < aposta + 2 * (taxa + MIN_RAIZ_NOS)) return 'O saldo liberado não cobre a aposta'; return null;
}
const passo = (w, chain, donos, eu, saidas, taxa, campo, amount = 0, to = eu) => doMeuEndereco(w, chain, donos, eu, saidas, taxa, campo, { amount, to: to.split(':')[1] });
/** lacres: [o meu, o do rival]. antes: último duelo de cada um que ainda espera bloco. */
export const assinarMesa = (w, chain, donos, eu, { lacres, rival, ...regra }, taxa) => passo(w, chain, donos, eu, lacres.map((l) => ({ value: 1, type: 1, addr: fromHex(l) })), taxa, mesa({ ...regra, rival }));
export const assinarAceite = (w, chain, donos, eu, id, taxa) => passo(w, chain, donos, eu, [], taxa, aceita(id));
/** Mostra uma jogada, minha ou do rival. deve: { valor, para } quando sou eu quem paga, no mesmo pagamento. */
export const assinarJogada = (w, chain, donos, eu, segredo, taxa, deve = null) => passo(w, chain, donos, eu, deve ? [{ value: deve.valor, ...destino(deve.para) }] : [], taxa, mostra(fromHex(segredo)), deve?.valor ?? 0, deve?.para ?? eu);
export const assinarPagamento = (w, chain, donos, eu, id, deve, taxa) => passo(w, chain, donos, eu, [{ value: deve.valor, ...destino(deve.para) }], taxa, paga(id), deve.valor, deve.para);
export const abrirSegredo = (s, cartas) => abrir(fromHex(s), cartas);
export const PRAZO = ESPERA;
