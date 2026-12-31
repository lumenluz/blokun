// Regra da pool que esta versão conhece e a altura da rede em que a próxima mudança começa a valer.
// Sobe REGRA_POOL a cada mudança na divisão: o site e o minerador usam o número para avisar quem ficou para trás.
// 4 = a regra 3 com o sinal /raiz2/ (prazo curto do Endereço Raiz, 30/12/2026).
export const REGRA_POOL = 4;
/** Regra 2: os pequenos que somam menos de 0,1 BLUN também são sorteados e nada deles fica sem dono. */
export const ALTURA_REGRA_2 = 1750;
/**
 * Regra 3: o bloco da pool leva também o sinal do Endereço Raiz na coinbase. Só esse texto muda; a divisão, não.
 * Decisão do Batista em 26/12/2026: no mesmo bloco em que começa a contagem do sinal. O relay usa o mesmo número.
 */
export const ALTURA_REGRA_3 = 3200;
