// blokund · network parameters.
//
// mainnet and testnet are cloned from the consensus parameters the app uses (src/core/params.js),
// then pinned to the genesis hash every published app computes. regtest is a private network for
// integration tests: SHA-256 proof of work with the easiest target, so blocks are created on demand.

import { NETWORKS, COIN } from '../../src/core/params.js';

export { COIN };

/** Genesis block hashes of the public networks. A mismatch means the consensus code changed. */
export const GENESIS = {
  mainnet: '06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428',
  testnet: 'c3434812b68f15e8677a2fb1a864736bc021f268bc730b8f8948895a021e1c58',
};

/** Default relays per network (the app's list). */
export const DEFAULT_RELAYS = {
  mainnet: ['wss://relay.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'],
  testnet: ['wss://relay.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'],
  regtest: [],
};

export const DEFAULT_RPC_PORT = { mainnet: 8747, testnet: 18747, regtest: 28747 };

const clone = (n) => ({ ...n, pow: { ...n.pow } });

/**
 * Builds the parameter object for a network.
 * @param {'mainnet'|'testnet'|'regtest'} name
 * @param {{ genesisTime?: number, maturity?: number, blockTime?: number, raiz?: object|null }} [regtest]
 */
export function networkParams(name, regtest = {}) {
  if (name === 'mainnet') return Object.freeze({ ...clone(NETWORKS.principal), name, label: 'Blokun mainnet' });
  if (name === 'testnet') return Object.freeze({ ...clone(NETWORKS.teste), name, label: 'Blokun testnet' });
  if (name === 'regtest') {
    const genesisTime = Number(regtest.genesisTime);
    if (!Number.isSafeInteger(genesisTime) || genesisTime <= 0) throw new Error('regtest needs a genesis time (-regtestgenesis=<unix seconds>)');
    return Object.freeze({
      ...clone(NETWORKS.principal),
      name,
      label: 'Blokun regtest',
      id: 'blokun-regtest',
      hrp: 'rblk1',
      blockTime: regtest.blockTime ?? 60,
      pow: { algo: 'sha256' },
      powLimitBits: 1,
      coinbaseMaturity: regtest.maturity ?? 100,
      // Generated blocks are spaced by blockTime and may run ahead of the wall clock.
      maxFutureSeconds: 10 * 365 * 86400,
      horarioDoPai: null,
      trabalhoMinimo: null,
      genesisTime,
      genesisText: 'Blokun regtest',
      raiz: regtest.raiz ?? null,
    });
  }
  throw new Error(`Unknown network "${name}" (use mainnet, testnet or regtest)`);
}
