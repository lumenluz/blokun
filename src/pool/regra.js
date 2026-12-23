// Regra da pool que esta versão conhece e a altura da rede em que a próxima mudança começa a valer.
// Sobe REGRA_POOL a cada mudança na divisão: o site e o minerador usam o número para avisar quem ficou para trás.
export const REGRA_POOL = 2;
/** Regra 2: os pequenos que somam menos de 0,1 BLUN também são sorteados e nada deles fica sem dono. */
export const ALTURA_REGRA_2 = 1750;
/**
 * Regra 3: o bloco da pool leva também o sinal do Endereço Raiz na coinbase. Só esse texto muda; a divisão, não.
 * Sem data (Infinity = desligada). Ao marcar a altura, por decisão do Batista: REGRA_POOL = 3, aviso no site e no
 * minerador, e o mesmo número no relay.
 */
export const ALTURA_REGRA_3 = Infinity;
