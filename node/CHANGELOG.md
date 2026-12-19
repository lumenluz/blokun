# blokund changelog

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
