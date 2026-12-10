// Blokun — parâmetros de consenso da cadeia Blokun.
// Mudar qualquer valor aqui cria OUTRA rede: aparelhos com valores diferentes não se entendem.

export const COIN = 100_000_000; // 1 BLUN = 100.000.000 kostab (homenagem ao criador, como o satoshi)

export const NETWORKS = {
  // Rede de teste da Fase 1: blocos de 1 minuto para testar rápido. As moedas daqui NÃO valem nada
  // e morrem no lançamento da rede principal.
  teste: {
    id: 'blokun-teste-1',
    hrp: 'tblk1',                // prefixo dos endereços da rede de testes (rede oficial: blk1)
    blockTime: 60,               // segundos (rede principal: 600)
    lwmaN: 60,                   // janela do ajuste de dificuldade
    initialReward: 50 * COIN,
    halvingInterval: 210_000,
    maxSupply: 21_000_000 * COIN,
    powLimitBits: 16,            // dificuldade mínima: 16 bits zero (~65 mil hashes)
    maxBlockBytes: 65_536,
    maxFutureSeconds: 2 * 3600,
    coinbaseMaturity: 10,        // blocos até a recompensa poder ser gasta
    bondMinLockBlocks: 20,       // trava mínima da caução offline (rede principal: 144 = 24h)
    powAlgo: 'sha256',           // Fase 1/2: sha256 · Fase 3 (rede principal): 'argon2id'
    argon2: { memoryKiB: 4096, time: 1, parallelism: 1 },
    genesisTime: 1796860800,     // 10/12/2026 00:00 UTC
    genesisText: 'Blokun · rede pública de testes · 11/12/2026',
  },
  // Rede principal (Fase 3): pronta para ativação com Argon2id (anti-ASIC) e trava de caução de 24h.
  principal: {
    id: 'blokun-1',
    hrp: 'blk1',
    blockTime: 600,              // 10 minutos
    lwmaN: 60,
    initialReward: 50 * COIN,
    halvingInterval: 210_000,
    maxSupply: 21_000_000 * COIN,
    powLimitBits: 16,
    maxBlockBytes: 65_536,
    maxFutureSeconds: 2 * 3600,
    coinbaseMaturity: 100,
    bondMinLockBlocks: 144,      // ~24 horas
    powAlgo: 'argon2id',
    argon2: { memoryKiB: 4096, time: 1, parallelism: 1 },
    genesisTime: 1798761600,
    genesisText: 'Blokun · rede oficial',
  },
};

export const NET = NETWORKS.teste;

/** Recompensa do bloco na altura `height`, em kostab. Cai pela metade a cada `halvingInterval`. */
export function blockReward(height, net = NET) {
  if (height === 0) return 0;
  const halvings = Math.floor((height - 1) / net.halvingInterval);
  if (halvings >= 52) return 0;
  return Math.floor(net.initialReward / 2 ** halvings);
}

export function powLimit(net = NET) {
  return (1n << BigInt(256 - net.powLimitBits)) - 1n;
}

const COIN_BIG = 100_000_000n;
const MAX_SAFE_FOTONS = BigInt(Number.MAX_SAFE_INTEGER);

export function fmtLMN(fotons, decimals = 8) {
  const raw = typeof fotons === 'bigint' ? fotons : BigInt(Math.trunc(Number(fotons) || 0));
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const intPart = v / COIN_BIG;
  const fracPart = v % COIN_BIG;
  let s = intPart.toLocaleString('pt-BR');
  const f = fracPart ? fracPart.toString().padStart(8, '0').slice(0, decimals).replace(/0+$/, '') : '';
  if (f) s += ',' + f; // nunca "105," quando as casas mostradas são zero
  return (neg ? '−' : '') + s;
}

export function parseLMN(text) {
  const t = String(text).trim().replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,8})?$/.test(t)) throw new Error('Valor inválido');
  const [i, f = ''] = t.split('.');
  const total = BigInt(i) * COIN_BIG + BigInt(f.padEnd(8, '0'));
  if (total > MAX_SAFE_FOTONS) throw new Error('Valor fora do limite');
  return Number(total);
}
