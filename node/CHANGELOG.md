# blokund changelog

## 0.10.1 — 30 Dec 2026

Root Address schedule shortened before counting starts: windows of 144 blocks (about one day), 130 signals, still from block
3,200, so the earliest activation is block 3,488. The signal is now `/raiz2/`; `/raiz1/` does not count. **Update before
block 3,488.** Version 0.10.0 never activates under this schedule, rejects blocks that use fixed addresses, and splits.

## 0.10.0 — 27 Dec 2026

Root Address (`docs/ENDERECO-RAIZ.md`) on mainnet, by miner signalling. Counting starts at block 3,200 in windows of 1,008
blocks. When 907 blocks of a window carry `/raiz1/`, the rule is locked in and applies one window later. Until then nothing
changes: payments stay version 1 and fixed addresses are refused. Update before activation; older versions reject blocks
that use fixed addresses.

* Reads transaction versions 2 to 5 and fixed addresses; `testmempoolaccept` asks the consensus code for them.
* Withdrawals to fixed addresses, a signed return address on every withdrawal, and `blokun_recover`.
* A wallet restored from its phrase finds returned coins and the change made by the app after the upgrade.
* `blokun_getdepositaddress <customer>`: one fixed deposit address per customer, 512 deposits each, at most 1,000 in a row
  without a deposit; a one-time address when none is available. `blokun_assignfixed` after a restore. `-fixedpool`.
* Cold storage: `blokun-signer export-fixed`, withdrawals from and to fixed addresses, return address proven by the signer,
  and `blokun_recover` on a watch-only node without the signer. New `blokun_getunsigned`.
* `blokun_submitsigned` verifies every signature before keeping the file (all networks).
* A watch-only node marks imported signer keys spent on chain by another copy, and reports them in
  `blokun_signerreservations` (all networks).
* Fixed-address coins are spent only after a relay that keeps the signature history confirms it; `-spendunverified=1` accepts
  the risk. Minimum of 0.01 BLUN per payment to a fixed address.
* `-regtestraiz=start,window,threshold` enables the proposal on regtest.

## 0.9.4 — 25 Dec 2026

**Recommended for everyone.** No consensus change.

- **Payments.** Fairer queue for payments waiting to be verified, shared between relays, and less CPU when many are waiting.
  A node that reconnects also looks for older unconfirmed payments.

## 0.9.3 — 25 Dec 2026

- Known minimum work. Until the local chain has at least the work the network had done by block 2,000, the node reports
  itself as not synced (`initialblockdownload: true`, `credit_safe: false`) and refuses to pay. Not a consensus rule: the same blocks are valid.

## 0.9.2 — 25 Dec 2026

- A node that spent a long time (about 500 blocks or more) on another branch now finds where the two chains split and returns to the chain with the most work by itself. Consensus, wallets and RPC are unchanged.

## 0.9.1 — 25 Dec 2026

**Recommended for everyone.** No consensus change.

* **Relays.** Each relay now has to confirm a block or payment by itself; one relay's receipt no longer counts for the
  others. Heights announced by relays are checked before the node relies on them, and recovery reads less history.

## 0.9.0 — 24 Dec 2026

**Recommended before mainnet block 2,200.** Consensus rule tightened from that height; every block valid under the new
rule is also valid for older versions.

* **Block time.** From block 2,200 a block's time is never lower than its parent's (equal is allowed) and at most 30
  minutes ahead of the local clock (before: two hours). The median-time rule is unchanged. Keep the clock in sync (NTP).
* **Relay reconnection.** On Node 22.23 and older, a failed connection attempt made the node give up on that relay until
  restart; relays that accept and never answer, or go silent, are now dropped and retried.

## 0.8.0 — 19 Dec 2026

Reorganisation cost. The protocol and consensus rules are unchanged.

* **Reorganisations proportional to their depth.** Blocks keep undo data (last 1,000 blocks); a reorganisation undoes
  the old branch and applies the new one instead of rebuilding the UTXO set from genesis (20,000 blocks: 697 ms →
  5.8 ms for 3 blocks). Deeper ones fall back to the full rebuild. Opt-in hook `Chain.incrementalReorg` (the app does
  not use it). Differential test against the full rebuild over random histories (`node/test/reorg.test.mjs`).
* **Payment queue ordered by fee.** Blocks are filled by fee per byte (a child's fee also counts for its unconfirmed
  parent); ties, including no fee, go to larger and older coins. When the queue is full the worst payment leaves instead
  of the newest being refused; the node's saved payments never leave. Local policy only: block validity is unchanged.
* **One-time keys re-checked at the last moment.** If another copy of the wallet (same phrase) spends a key while a
  payment is being built, the payment is refused; before, both could be signed with the same one-time key. The periodic
  scan of used keys now runs behind the wallet lock (`node/test/wallet-lock.test.mjs`).
* **The offline signer proves the change output** (derives its key), lists the rest as `PAYMENT` with the total leaving
  the wallet, and has `-dryrun`.
* **`relay2.blokun.org` removed from the default relays.** That server was retired in December 2026.

## 0.7.0 — 19 Dec 2026

Restart time. The protocol and consensus rules are unchanged.

* **Restart without re-verifying signatures the node already verified.** `blocks/verified.json` records each
  best-chain block the node validated in full and the SHA-256 of its bytes; at start such blocks skip only the
  signature check (every other rule still runs). A block not listed, or whose bytes changed, is verified in full.
  Measured: 100 blocks with 4,530 signatures reopen in 0.65 s instead of 22.2 s. `-reverify` checks everything.
  The core change is one optional hook (`Chain.assumeValid`), unused by the app.
* Restore re-scan (0.6.0) derives only keys not yet in the journal, on the worker threads, and only once, after
  sync (the scan at restore time found nothing on an unsynced chain and blocked start-up and RPC for ~18 s).

## 0.6.0 — 19 Dec 2026

Signer and restore hardening. The protocol and consensus rules are unchanged.

* **The offline signer computes the fee itself (H-02).** `blokun_createunsigned` now includes `prevtxs`; `blokun-signer`
  verifies each previous transaction against its outpoint and shows the input total and fee it computed. It refuses
  a wrong `fee` field, a fee above `-maxfee` (default 0.1 BLUN) and outputs to an input address. Packages without
  `prevtxs` (blokund before 0.6.0) are refused.
* **Restored signer:** signs nothing until `blokun-signer reconcile` loads `blokun_signerreservations` from the node.
* **Restored hot wallet:** no addresses and no signing until synced, `-restorewait` seconds (default 120) of
  watching the network, and a full re-scan of keys and used keys (`blokun_walletrestore`). Before, a wallet restored
  on a fresh data directory scanned an empty chain and could hand out or spend a key the old wallet had used.
* **`blokun_createunsigned` has the hot path's checks:** live inputs, unbound keys, 64,000-byte limit.
* **`backupwallet` is atomic and consistent** (under the wallet lock; temp file, fsync, rename; mode 600).

## 0.5.0 — 19 Dec 2026

Health signal and RPC hardening. The protocol and consensus rules are unchanged.

* **Fix: a forged height can no longer stop an exchange.** The `h` tag of a relay event is not authenticated, and
  0.4.0 used it for `behind_relays`, `not_synced` and `headers`: one event with `h=999999999` kept the node
  "downloading" until restart. Now a relay's height counts only for a block the node has validated (height from
  the chain) or for an unknown block whose header has the event's hash and a proof of work worth a real block
  today (current target × 4, never easier than the network minimum). Such a claim expires after
  `-relayclaimwindow` (default 3600 s). `relays[].max_height` reports the proven height.
* **Fix: IPv6 `-rpcallowip` ranges.** `fd00::/8` used to match only the exact address `fd00::`; prefixes are now
  applied (IPv4 and IPv6), IPv4-mapped IPv6 matches the IPv4 rules, and malformed ranges are refused at start.
* **Batch time budget.** `-rpcbatchbudget` (default 30000 ms): a 1,000-call batch can no longer hold the node for
  minutes; calls that would start after the budget return error −1 with their `id` and are not run.
* The wallet's spendable-output record (`notePicks`) now runs inside the wallet lock, so a payment being built
  never sees it change half-way.

## 0.4.0 — 19 Dec 2026

Network view for exchanges. The protocol and consensus rules are unchanged.

* **`blokun_networkhealth`** (read role): `credit_safe` and the `reasons` it is false — `not_synced`,
  `relays_below_quorum`, `tip_not_confirmed_by_quorum`, `behind_relays`, `stale_tip`, `clock`, `recent_reorg` —
  plus per-relay state and the last reorganisation (depth, fork height, time). `getblockchaininfo.warnings`
  repeats the reasons.
* **Relay quorum.** `-minrelays` (default 2 on mainnet/testnet, 1 on regtest): the node counts as synced only with
  that many relays connected, and a tip is corroborated only when that many relays delivered the same block
  bytes **published by another key** (the node's own republication proves nothing about a relay).
* `-maxtipage` (default 7200 s), `-reorgalertdepth` (default 3) and `-reorgalertwindow` (default 3600 s).
* Behaviour change: with the default `-minrelays=2`, a mainnet node reachable by only one relay reports
  `initialblockdownload: true` and refuses wallet sends until a second relay is back.

## 0.3.0 — 18 Dec 2026

Custody hardening. The protocol and consensus rules are unchanged.

* **Hot wallets are encrypted from birth on mainnet and testnet.** `-walletpassphrasefile=<file>` creates (or,
  with `-restorephrasefile`, restores) the wallet with an encrypted first record: the seed is never written in
  plain text. The keypool is filled and the wallet starts locked. Without it, a new hot wallet is refused;
  use `-watchonly` or `-disablewallet`, or `-insecureplaintextwallet` for tests. Existing wallets open as before.
* **RPC roles.** `-rpcauth` (bitcoind format; `-genrpcauth=<user>` creates one) and `-rpcrole=<user>:read|send|admin`.
  `read` cannot pay, sign, export, back up, unlock or stop; `send` cannot export, back up, unlock or stop.
  Unlisted methods need `admin`. Refusals return HTTP 403 and are logged. `-rpcuser` and the cookie stay admin.
* **Fix: the spendable output of a reused address no longer flips after a reorganisation.** When an address
  received two payments (the second is stranded), a reorganisation that mined them in the opposite order made
  the second one spendable and stranded the first, already credited one. The wallet now journals the choice at
  the first confirmation (`pick` records). Found by the exchange simulator; covered by a deterministic test.
* Read-only tools (`tools/supply.mjs`, `tools/holders.mjs`, the mainnet smoke test) run with `-disablewallet`.

## 0.2.0 — 18 Dec 2026

Wallet and custody changes. The protocol and consensus rules are unchanged.

* **`request_id` is bound to the withdrawal.** New `blokun_send` and `blokun_createunsigned` requests
  record a SHA-256 digest of destinations, amounts and fee allocation in the journal. A retry with the
  same id and the same details returns the original txid. A retry with the same id and different details
  now fails with `-8` (before, it silently returned the original txid). Journal entries written by 0.1.0
  keep their old retry behaviour.
* **One writer per wallet journal.** `blokund` and `blokun-signer` take an exclusive lock
  (`<journal>.lock.sqlite`) before opening the journal; a second instance fails to start. Keep the journal
  on a local disk. Stop 0.1.0 processes before upgrading: they do not take the lock.
* **Requires Node.js 22.13+** (or 22.5–22.12 with `--experimental-sqlite`). The Docker image already
  meets this.
* **Faster recovery after a crash.** A withdrawal signed just before the node died, but not yet
  published, is put back on the network as soon as the node restarts (before: up to 60 s later).
* Documentation: reorganisation risk and withdrawal settlement are described without absolute
  guarantees; server handover procedure for custody wallets.

## 0.1.0 — 17 Dec 2026

First release of the exchange node.
