// A comparação item por item, na ordem em que a tela mostra. Só usa o que está gravado no bloco e a regra do combate:
// quem perde precisa enxergar o motivo. Raridade é a forma da peça e não dá força; a tela diz isso.
import { DEFESA, forca } from './regras.js';
const METAIS = [['Aço', 'Steel', 1], ['Bronze', 'Bronze', 2], ['Prata', 'Silver', 5], ['Ouro', 'Gold', 20], ['Platina', 'Platinum', 100], ['Plasma', 'Plasma', 1000]], NIVEIS = { Comum: 'Common', Incomum: 'Uncommon', Rara: 'Rare', Épica: 'Epic', Lendária: 'Legendary', Mítica: 'Mythic' }, JOGADAS = [['Ataque', 'Attack'], ['Defesa', 'Defense'], ['Reverte', 'Reverse']];
const maior = (a, b) => a === b ? -1 : a > b ? 0 : 1;
/** cs: [a minha, a do rival], com a jogada em p. c: o que julga() deu para a coluna. conta: o item decide força ou combate. */
export function compara(cs, c, en = false) {
  const L = (pt, i) => en ? i : pt, loc = en ? 'en-US' : 'pt-BR', n = (v, casas = v < 10 ? 2 : v < 100 ? 1 : 0) => v.toLocaleString(loc, { maximumFractionDigits: casas }), x = (v) => v.toLocaleString(loc, v < 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 1 }) + '×';
  const sua = (v) => v ? L('A do rival', "The rival's") : L('A sua', 'Yours'), [a, b] = cs, g = cs.map((k) => k.g), rara = maior(-a.chance, -b.chance), metal = maior(a.m, b.m), forte = maior(...g), vezes = Math.max(...g) / Math.min(...g), f = cs.map(forca), d = cs.findIndex((k) => k.p === DEFESA);
  const linha = (id, nome, valores, vence, frase, conta = true, extra) => ({ id, nome, valores, vence, frase, conta, extra });
  return [
    linha('raridade', L('Raridade', 'Rarity'), cs.map((k) => L(k.nivel, NIVEIS[k.nivel] ?? k.nivel)), rara, rara < 0 ? L('Mesma raridade', 'Same rarity') : L(`${sua(rara)} é mais rara, mas raridade não dá força`, `${sua(rara)} is rarer, but rarity adds no strength`), false, cs.map((k) => L(`1 em ${n(1e4 / k.chance, 1e4 / k.chance < 20 ? 1 : 0)}`, `1 in ${n(1e4 / k.chance, 1e4 / k.chance < 20 ? 1 : 0)}`))),
    linha('metal', 'Metal', cs.map((k) => METAIS[k.m][en ? 1 : 0]), metal, metal < 0 ? L('Mesmo metal: a prova desempata', 'Same metal: the proof decides') : ((m) => L(`${m[0]} só sai com prova de ${n(m[2])}× ou mais`, `${m[1]} takes a proof of ${n(m[2])}× or more`))(METAIS[cs[metal].m])),
    linha('forca', L('Força', 'Strength'), g.map(x), forte, forte < 0 ? L('Forças iguais', 'Equal strength') : vezes >= 2 ? L(`${sua(forte)} tem ${n(vezes, vezes < 10 ? 1 : 0)} vezes a força da outra`, `${sua(forte)} has ${n(vezes, vezes < 10 ? 1 : 0)} times the other's strength`) : L(`${sua(forte)} é ${n(Math.max(1, Math.round((vezes - 1) * 100)))}% mais forte`, `${sua(forte)} is ${n(Math.max(1, Math.round((vezes - 1) * 100)))}% stronger`)),
    linha('jogada', L('Jogada', 'Move'), cs.map((k) => JOGADAS[k.p][en ? 1 : 0]), c.perde < 0 ? -1 : 1 - c.perde, {
      ataque: L('Ataque contra ataque: a mais forte vence', 'Attack against attack: the stronger wins'), iguais: L('Forças iguais: ninguém vence', 'Equal strength: no winner'), defesas: L('Duas defesas: ninguém vence', 'Two defenses: no winner'), vazio: L('Sem ataque, não há o que reverter', 'No attack, nothing to reverse'),
      segura: L(`A defesa dobra para ${x(f[d] ?? 0)} e segura`, `Defense doubles to ${x(f[d] ?? 0)} and holds`), fura: L(`A defesa dobra para ${x(f[d] ?? 0)}, mas não segura`, `Defense doubles to ${x(f[d] ?? 0)}, but breaks`), anula: L('Dois revertes se anulam: a mais forte vence', 'Two reverses cancel: the stronger wins'),
      falha: L('Reverte na carta mais forte vira contra ela', 'Reverse on the stronger card backfires'), reverte: L('O reverte vira a força: a mais fraca vence', 'Reverse flips strength: the weaker wins'),
    }[c.tipo]),
  ];
}
