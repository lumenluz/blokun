# blokund storage: measured limits (19 Dec 2026)

Measured with [`node/sim/longchain.mjs`](../node/sim/longchain.mjs), which drives the node's own chain engine
(`src/core/chain.js`), its block file and signature verification on regtest. One verification thread, 2-core
machine, Node.js 22. Re-run: `node --expose-gc node/sim/longchain.mjs --blocks=20000` and
`node --expose-gc node/sim/longchain.mjs --blocks=100 --txs=150`.

| Measure | Coinbase-only blocks (20,000) | Payments (15,411 txs, 15,100 signatures) |
| --- | --- | --- |
| Memory | ≈ 9.3 KB per block | ≈ 14.4 KB per payment (≈ 1.2 KB on disk) |
| Reopen from disk (RTO) | 3.0 s (≈ 150 µs per block) | 97.8 s (≈ 6.3 ms per signature: every signature is verified again) |
| Reorganisation (UTXO rebuilt from genesis) | 0.96 s (≈ 48 µs per block) | ≈ 19 µs per transaction |

## What this means

* **Today** (≈ 1,300 blocks, few payments) memory is tens of MB, restart takes seconds, reorganisations are instant.
* **Mostly empty blocks** cost ≈ 480 MB of RAM per year of chain: fine for years.
* **Full blocks** (52,560 blocks × 215 payments ≈ 11.3 M payments per year), projected linearly: ≈ 150 GB of RAM,
  ≈ 20 h to restart on one verification thread (≈ 2.5 h on 8), and ≈ 3.6 minutes of blocked event loop per
  reorganisation. A 4 GB node fits ≈ 300,000 payments.

## Restart from this node's own validation (blokund 0.7.0)

`blocks/verified.json` lists every best-chain block the node validated in full, with the SHA-256 of its bytes. At
start a block is trusted only when its hash is listed **and** its bytes still match; then only the signature check is
skipped (proof of work, merkle root, coinbase, amounts and UTXO rules still run). Anything else is verified in full.
`-reverify` ignores the record. Measured (`longchain.mjs --blocks=30 --txs=150`, 100 blocks, 4,530 signatures):
reopen **22.2 s → 0.65 s** (≈ 34× faster). For a year of full blocks the restart projection drops from ≈ 20 h to
well under an hour. Differential tests: `node/test/restart.test.mjs` (same tip, UTXO set and outputs with and without
the record; a changed signature byte, a forged or broken record, and a broken merkle root are all caught).

## Incremental reorganisation (blokund 0.8.0)

A reorganisation now undoes the blocks above the fork point with per-block undo data and applies the new branch,
instead of rebuilding the UTXO set from genesis. Undo data is kept for the last 1,000 blocks; a deeper reorganisation
falls back to the full rebuild. The choice of chain, invalid-block handling and the mempool result are unchanged.
Measured with `longchain.mjs`: 20,000 blocks, full rebuild 697 ms vs. a 3-block incremental reorganisation 5.8 ms;
100 blocks with 4,631 transactions, 46 ms vs. 0.5 ms. Opt-in (`Chain.incrementalReorg`): only blokund turns it on,
the app keeps the full rebuild. Differential test `node/test/reorg.test.mjs`: random histories with competing branches,
invalid blocks (double spends, immature coinbase), out-of-order blocks and mempool payments, checked block by block
against the full rebuild (a run of 60 histories: 8,871 blocks, 193 reorganisations up to 15 deep, 818 invalid blocks).

## Planned changes (node only, consensus rules unchanged)

1. Keep block bytes and decoded transactions on disk for buried blocks; keep headers, the UTXO set and recent blocks in memory.
2. ~~Reorganise with undo data~~ — done in 0.8.0 (above).
3. ~~Restart without re-verifying every signature~~ — done in 0.7.0 (above).

Each change must be checked by differential tests: the current engine and the new one, fed the same random chains with
reorganisations, invalid blocks and restarts, must reach the same tip, UTXO set and accept/reject decisions.
