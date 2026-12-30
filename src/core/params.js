// Blokun — parâmetros de consenso da cadeia Blokun.
// Mudar qualquer valor aqui cria OUTRA rede: aparelhos com valores diferentes não se entendem.

export const COIN = 100_000_000; // 1 BLUN = 100.000.000 kostab

export const NETWORKS = {
  // Rede de testes: blocos de 1 minuto. As moedas daqui não valem nada e somem no lançamento oficial.
  teste: {
    id: 'blokun-teste-3',
    hrp: 'tblk1',                // prefixo dos endereços da rede de testes (rede oficial: blk1)
    blockTime: 60,               // segundos (rede principal: 600)
    lwmaN: 60,                   // janela do ajuste de dificuldade
    initialReward: 50 * COIN,
    halvingInterval: 210_000,
    maxSupply: 21_000_000 * COIN,
    pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 }, // 4 MiB por tentativa
    powLimitBits: 10,            // dificuldade mínima: ~1.000 tentativas Argon2id
    maxBlockBytes: 262_144,      // 256 KB: assinaturas nível 5 têm 1,1 KB por entrada
    maxFutureSeconds: 2 * 3600,
    horarioDoPai: null,          // só na rede oficial
    trabalhoMinimo: null,
    coinbaseMaturity: 10,        // blocos até a recompensa poder ser gasta
    raiz: null,                  // Endereço Raiz: proposta desligada (docs/ENDERECO-RAIZ.md)
    genesisTime: 1796958060,     // 11/12/2026 00:01 (Brasília) = 03:01 UTC — antes disso ninguém minera
    genesisText: 'Blokun · rede pública de testes 3 · 11/12/2026 · W-OTS+ nível 5 · 2FA',
  },
  // Rede oficial: abre 11/12/2026 00:01 (Brasília).
  principal: {
    id: 'blokun-1',
    hrp: 'blk1',
    blockTime: 600,              // 10 minutos
    lwmaN: 60,
    initialReward: 50 * COIN,
    halvingInterval: 210_000,
    maxSupply: 21_000_000 * COIN,
    pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 }, // 4 MiB por tentativa: máquinas de Bitcoin não ajudam
    powLimitBits: 10,            // dificuldade mínima: ~1.000 tentativas (um celular leva dezenas de segundos)
    maxBlockBytes: 262_144,      // 256 KB: cabe nos relays públicos de Nostr (1 MB não caberia)
    maxFutureSeconds: 2 * 3600,
    // Decisão do Batista em 24/12/2026: a partir do bloco 2.200, horário nunca menor que o do anterior e até 30 min à frente.
    horarioDoPai: { inicio: 2_200, futuro: 1_800 },
    // Trabalho já feito pela rede até o bloco 2.000. Não é consenso: abaixo dele o aparelho sabe que ainda não viu a
    // rede verdadeira inteira, e por isso não confirma, não paga e não minera.
    trabalhoMinimo: 1_242_276_970_091n,
    coinbaseMaturity: 100,
    // Endereço Raiz: a contagem do sinal começa no bloco 3.200 (decisão do Batista em 26/12/2026). Só vale uma janela depois
    // de 130 dos 144 blocos de uma janela sinalizarem; sem isso, nada muda (docs/ENDERECO-RAIZ.md, seção 9). Em 30/12/2026 a
    // janela passou de 1.008 blocos para 144, e o sinal, de /raiz1/ para /raiz2/.
    raiz: { inicio: 3_200, janela: 144, limiar: 130 },
    genesisTime: 1796958060,     // 11/12/2026 00:01 (Brasília) = 03:01 UTC — antes disso ninguém minera
    // Bloco 979.621 do Bitcoin (hash 00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3),
    // minerado às 22:1x de 10/12/2026 (Brasília): prova de que ninguém minerou o Blokun antes disso.
    genesisText: 'Blokun 11/12/2026 BTC#979621 1c47fda8af7f5c265f0f69e371d86d81',
  },
};

export const NET = NETWORKS[globalThis.BLOKUN_TEST_NET ?? globalThis.process?.env?.BLOKUN_TEST_NET] || NETWORKS.principal; // BLOKUN_TEST_NET: só simulador
// Só para testes automáticos e simulador: abrir a rede antes da hora. Nunca definido no app publicado.
{ const t = Number(globalThis.BLOKUN_TEST_GENESIS ?? globalThis.process?.env?.BLOKUN_TEST_GENESIS);
  // Testes de lógica (milhares de blocos) usam SHA-256 para rodar rápido; o Argon2id tem teste próprio (tests/pow.test.mjs).
  const sha = (globalThis.BLOKUN_TEST_POW ?? globalThis.process?.env?.BLOKUN_TEST_POW) === 'sha256';
  // BLOKUN_TEST_RAIZ='inicio,janela,limiar': liga o Endereço Raiz só em testes e no simulador, junto com BLOKUN_TEST_GENESIS.
  const raiz = String(globalThis.BLOKUN_TEST_RAIZ ?? globalThis.process?.env?.BLOKUN_TEST_RAIZ ?? '').split(',').map(Number);
  const maturity = Number(globalThis.BLOKUN_TEST_MATURITY ?? globalThis.process?.env?.BLOKUN_TEST_MATURITY);
  const minimo = Number(globalThis.BLOKUN_TEST_TRABALHO ?? globalThis.process?.env?.BLOKUN_TEST_TRABALHO); // só junto com BLOKUN_TEST_GENESIS
  // BLOKUN_TEST_HORARIO='inicio,futuro': liga a regra de horário só em testes, junto com BLOKUN_TEST_GENESIS.
  const horario = String(globalThis.BLOKUN_TEST_HORARIO ?? globalThis.process?.env?.BLOKUN_TEST_HORARIO ?? '').split(',').map(Number);
  for (const n of Object.values(NETWORKS)) {
    if (t > 0 && horario.length === 2 && horario.every((v) => v > 0)) n.horarioDoPai = { inicio: horario[0], futuro: horario[1] };
    if (t > 0) { n.genesisTime = t; n.trabalhoMinimo = minimo > 0 ? BigInt(minimo) : null; }
    if (t > 0 && raiz.length === 3 && raiz.every((v) => v > 0)) n.raiz = { inicio: raiz[0], janela: raiz[1], limiar: raiz[2] };
    if (sha) { n.pow = { algo: 'sha256' }; n.powLimitBits = 16; }
    if (maturity > 0) n.coinbaseMaturity = maturity;
  } }

/** Segundos que faltam para a rede abrir (0 = aberta). */
export function launchWait(net = NET, now = Date.now()) {
  return Math.max(0, Math.ceil(net.genesisTime - now / 1000));
}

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
