# Blokun (BLUN) · Exchange integration guide

This guide is for exchange, custody and payment engineers integrating BLUN. It covers the node
(`blokund`), its Bitcoin Core-compatible JSON-RPC, the deposit and withdrawal flows, cold storage,
and the one property that makes Blokun different from every UTXO coin you have integrated before:
**addresses are one-time post-quantum keys**.

Everything described here is implemented in [`node/`](../node) and covered by automated tests and
simulators (see [Testing before you go live](#testing-before-you-go-live)).

---

## 1. Asset facts

| Item | Value |
| --- | --- |
| Name / ticker | Blokun / **BLUN** |
| Smallest unit | 1 BLUN = 100,000,000 kostab (**8 decimals**) |
| Maximum supply | 21,000,000 BLUN |
| Consensus | Proof of work, Argon2id (RFC 9106, 4 MiB, t=1, p=1), heaviest valid chain |
| Block target | 600 s, LWMA difficulty over 60 blocks |
| Block size | 256 KiB maximum |
| Reward | 50 BLUN, halving every 210,000 blocks; coinbase maturity 100 blocks |
| Signatures | W-OTS+ (hash-based, SHA-256, n = 32, w = 256), 1,120 bytes, **one-time keys** |
| Address format | `blk1` + base32(type ‖ 32-byte key hash ‖ 4-byte checksum), 64 characters, lowercase |
| Mainnet id / genesis | `blokun-1` · `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |
| Launch | 11 Dec 2026, 03:01 UTC. No premine, no ICO, no founder allocation |
| Source | MIT licence, <https://github.com/lumenluz/blokun> |
| Block explorer | <https://blokun.org/#scan> (verified in the browser). Direct links: `#scan/bloco/<height or hash>`, `#scan/tx/<txid>`, `#scan/endereco/<address>` |
| Supply API | <https://blokun.org/api/circulating-supply.txt> · <https://blokun.org/api/total-supply.txt> · <https://blokun.org/api/max-supply.txt> (plain numbers) · <https://blokun.org/api/supply.json> (with height, tip hash and time). Recomputed every 30 minutes from the UTXO set by `blokund`. `total` = all unspent outputs; `circulating` = total minus mining rewards that are still immature (fewer than 100 confirmations, listed as `immature_coinbase`). See [`tools/supply.mjs`](../tools/supply.mjs) |
| Transport | Blocks and transactions travel as signed Nostr events (kinds 4747/4748) through public relays |

Protocol details: [PROTOCOL.md](PROTOCOL.md).

## 2. What is different: one-time addresses

A W-OTS+ key may sign **one** message. A second signature with the same key leaks enough of the
private key for an attacker to forge signatures. Consequences for an exchange:

1. **One deposit per deposit address.** Show the user a new address after every credited deposit
   (`getnewaddress`). `blokund` never hands out an address that has appeared on chain.
2. **A second payment to the same address cannot be spent by the exchange.** The node reports it:
   `listunspent` → `"spendable": false, "blokun_status": "stranded"`, `listsinceblock` rows carry
   `"blokun_stranded": true`, and `getbalances` shows `blokun_stranded` / `blokun_key_used`.
   Do not credit those rows automatically — send them to manual review.
3. **Withdrawals to an address that already received are refused** with error `-5`
   (`validateaddress` returns `"blokun_used": true`). Ask the user for a fresh address. The Blokun
   app always shows a fresh one.
4. **Funds are a set of outputs, one per address.** Batch withdrawals with `sendmany`/`blokun_send`
   (up to 254 outputs) and consolidate small deposits with `blokun_consolidate`.

How the wallet guarantees that its keys never sign twice, even across crashes, is described in
[§7](#7-durability-and-crash-safety).

### Planned upgrade: Root Address (not active on any public network)

The proposal in [ENDERECO-RAIZ.md](ENDERECO-RAIZ.md) adds fixed addresses, which receive many payments. Until miners
activate it, the rules above apply and the node behaves exactly as described. Once active, this node:

* **pays fixed addresses.** `validateaddress` returns `blokun_fixed: true`, `blokun_room` (payments it can still
  receive) and `blokun_active`. The minimum is 0.01 BLUN. Paying the same fixed address again is allowed;
* **signs a return address on every withdrawal** (34 bytes more). If the withdrawal can never confirm, for example
  because the fixed address filled first, the coins can only go back to this wallet;
* **reports `blokun_status: "recoverable"`** (`getbalances` → `blokun_recoverable`) for coins of a dead withdrawal, and
  for a second deposit to an address that already paid. `blokun_recover` returns them to the wallet; the miner receives
  0.01%. It is safe to repeat;
* **reports a withdrawal that cannot confirm as `dead`** (`gettransaction` → `blokun_state`, `blokun_send` → `state`).
  Do not pay the customer again on `dead` alone: a reorganisation can still revive it. Run `blokun_recover`, wait for that
  transaction to reach your confirmation policy, then create a withdrawal with a **new** `request_id`.

* **gives each customer a fixed deposit address.** `blokun_getdepositaddress "<user id>"` returns
  `{ address, fixed, deposits_left }`. Call it every time you show the address: it returns the same one until it should
  change. Store **every** address it returned and keep crediting all of them. `getnewaddress` does not change.
  * Each address receives 512 deposits. At half, the customer gets a new one and the old one keeps working.
  * At most 1,000 addresses in a row may be waiting for a first deposit. Past that, or while new ones are being
    prepared, the answer is `fixed: false` with a `reason`: a one-time address, **one deposit only**, as today.
  * Creating one costs about 11 seconds of one CPU core, in the background; `-fixedpool` (default 20) are kept ready.
    An encrypted wallet creates them only while unlocked; one already created can be handed out while locked.
  * Deposits to a fixed address can be spent after 12 confirmations. Credit them by `txid` + `vout`, as always.
  * Hand out addresses from **one** node only. Two nodes with the same phrase would give the same address to two customers.
* **After a restore from the phrase** the node searches 1,000 addresses past the last one used (hours of one core;
  `blokun_walletrestore` → `fixed_addresses`) and gives one-time addresses meanwhile. The phrase does not know your
  customers. Send your records with `blokun_assignfixed '{"<address>": "<user id>", …}' true`. The second argument reuses
  the ones after the last assigned: use it only if the list has every address you ever gave out. Until then no new fixed
  address may be available. After putting back an **old copy** of `wallet.log`, restore from the phrase in a new data
  directory instead: the old copy does not know which addresses were given out after it was made.
* Restore a node phrase in the node, not in the app: the app stops at the first unused fixed address.

**With cold storage** (`-watchonly` and `blokun-signer`) all of this works with no key online:

```
offline: blokun-signer export-fixed -count=1000 -out=fixed.json    about 11 s of one core each; a stop resumes
online:  blokun_importsignerkeys  ◄── fixed.json                   then blokun_getdepositaddress "<user id>"
online:  blokun_createunsigned  ── unsigned.json ─► blokun-signer sign ── signed.json ─► blokun_submitsigned
```

* Import one-time addresses too (`export`): each withdrawal uses up to two, for the change and for the return address.
  The signer proves both with its own seed and refuses a withdrawal without its return address.
* When imported fixed addresses run out, `blokun_getdepositaddress` answers `reason: "import-needed"` with a one-time
  address. Export and import more.
* **`blokun_recover` does not need the signer**: it repeats signatures the node keeps. If a withdrawal died before being
  signed, it returns `error` with its `txid`: get the package with `blokun_getunsigned`, sign, submit and recover again.
* `blokun_submitsigned` checks every signature before keeping the file.
* **Node rebuilt, or signer restored from its phrase:** export the same ranges again with
  `blokun-signer` (`-from=0`) and import those files. **Never import the old files into a new node**: addresses exported
  again are marked `held`, so they are watched and not handed out until `blokun_assignfixed` says who owns them; the old
  files lack that mark, and an address could go to a second customer. The node finds on the chain the keys that were
  already used, and `blokun-signer reconcile` loads them. For one-time addresses the node cannot
  tell which ones you gave to customers: import a **new** range (`export -from=<next index>`) before handing out any.
* Update the signer together with the node: withdrawals use the `blokun-unsigned-v2` format after activation.

## 3. Running the node

Requirements: Node.js 22.13+ (no npm dependencies) or Docker. Node.js 22.5–22.12 needs
`--experimental-sqlite` for `blokund` with a wallet and for `blokun-signer`. 2 CPU cores and 2 GB RAM are enough
today. Outbound access to the relays on port 443. No inbound ports are needed.

```bash
git clone https://github.com/lumenluz/blokun && cd blokun
umask 077 && printf '%s' '<long passphrase, 12+ chars>' > /secure/blokun-pass   # kept off the data disk
node node/blokund.mjs -bootstrap=miner/cadeia-inicial.bin -walletpassphrasefile=/secure/blokun-pass   # mainnet, data in ~/.blokun
node node/blokun-cli.mjs getblockchaininfo
```

On mainnet and testnet a new hot wallet is **encrypted from its first record**: start it once with
`-walletpassphrasefile` (the seed is never written in plain text, the keypool is filled and the wallet
starts locked), then remove or lock away the file; it is not needed again. Without it the node refuses to
create a hot wallet: choose `-walletpassphrasefile`, `-watchonly` (keys only in `blokun-signer`) or
`-disablewallet`. `-insecureplaintextwallet` exists for tests only.

Docker:

```bash
docker build -f node/Dockerfile -t blokund .
docker run -d --name blokund -v blokund-data:/data -p 127.0.0.1:8747:8747 blokund \
  -rpcbind=0.0.0.0 -rpcallowip=172.16.0.0/12 -rpcuser=exchange -rpcpassword='<long random secret>' \
  -walletpassphrasefile=/run/secrets/blokun-pass
```

The bootstrap file is only a shortcut: every block in it goes through full validation, and the
node pins the mainnet genesis hash at start-up.

### Configuration (`-option=value` or `<datadir>/blokun.conf`)

| Option | Default | Meaning |
| --- | --- | --- |
| `-testnet` / `-regtest` | mainnet | network |
| `-datadir` | `~/.blokun` | data directory (blocks, wallet journal, cookie) |
| `-relay` (repeat) | 5 public relays | replaces the relay list; `-addrelay` adds to it |
| `-rpcbind`, `-rpcport` | 127.0.0.1, 8747 | non-loopback binds require `-rpcallowip` and `-rpcuser`/`-rpcpassword` (≥ 16 chars) or `-rpcauth` |
| `-rpcallowip` (repeat) | localhost | allowed client IPs/CIDRs, IPv4 or IPv6 (`10.0.0.0/8`, `fd00::/8`, `2001:db8::/32`); IPv4-mapped IPv6 matches the IPv4 rules; localhost is always allowed |
| `-rpcbatchbudget` | 30000 | milliseconds one JSON-RPC batch may run; calls that would start later return error −1 "Batch time budget exceeded" with their own `id` and are **not run** (send them again) |
| `-relayclaimwindow` | 3600 | seconds a relay's proven higher block keeps `behind_relays`/`not_synced` raised |
| `-spendminconf` | 10 | confirmations before received coins are spent by the wallet |
| `-spendunverified` | 0 | spend fixed-address coins even when no connected relay can confirm their signature history. By default they wait (error `-4`, safe to retry) and other coins are used |
| `-paytxfee`, `-mintxfee` | 0 | fee rate (BLUN per 1,000 bytes) and minimum fee |
| `-maxtxinputs` | 40 | inputs per transaction (≤ 50; transactions are capped at 64,000 bytes) |
| `-keypool` | 1000 | addresses derived ahead of time (on worker threads) |
| `-watchonly` | off | cold-wallet mode: no keys in the node, signing with `blokun-signer` |
| `-restorephrasefile` | — | first start only: restore the wallet from the 17-word phrase |
| `-walletpassphrasefile` | — | first start only: create (or restore) the wallet encrypted from its first record; required for a hot wallet on mainnet/testnet |
| `-rpcauth` (repeat), `-rpcrole` (repeat) | — | extra logins in bitcoind format (`-genrpcauth=<user>` makes one) and their role: `read`, `send` or `admin` |
| `-verifythreads` | cores − 1 | signature verification threads |
| `-minrelays` | 2 (regtest 1) | relays that must be connected and must have delivered our tip for `credit_safe` |
| `-maxtipage`, `-reorgalertdepth`, `-reorgalertwindow` | 7200 s, 3, 3600 s | thresholds of `blokun_networkhealth` |
| `-disablewallet` | off | data node only |

Without `-rpcuser`, the node writes a cookie (`<datadir>/.cookie`, mode 600) like bitcoind.

#### Separate credentials per service

`-rpcuser`/`-rpcpassword` and the cookie are **admin**. Give every other service its own login with the
smallest role it needs:

| Role | Can | Cannot |
| --- | --- | --- |
| `read` | chain, mempool and wallet queries (`listsinceblock`, `gettransaction`, `getbalances`…), `getnewaddress`, `validateaddress` | pay, sign, export the phrase, back up, unlock, import, stop |
| `send` | everything in `read` + `blokun_send`, `sendmany`, `sendtoaddress`, `blokun_createunsigned`, `blokun_submitsigned`, `sendrawtransaction` | export the phrase, back up, unlock or lock, encrypt, import, change fees, stop |
| `admin` | everything | — |

```bash
node node/blokund.mjs -genrpcauth=deposits      # prints rpcauth=deposits:<salt>$<hmac> and a random password
# blokun.conf
rpcauth=deposits:<salt>$<hmac>
rpcrole=deposits:read
rpcauth=payouts:<salt>$<hmac>
rpcrole=payouts:send
```

A refused call gets HTTP 403 and is logged. A method that is not in the `read` or `send` lists needs
`admin`, so new methods are never exposed to a weaker login by accident. Only the stored HMAC is on disk.
`GET /health` answers `{"status":"ok"}` when caught up (`"syncing"` otherwise), without credentials.

## 4. RPC reference

JSON-RPC 1.0 and 2.0 over HTTP POST, single calls and batches, positional or named parameters.
Method names, parameters, result fields and error codes follow Bitcoin Core. Amounts are BLUN with
exactly 8 decimals; the node reads amounts from the original JSON text (never through floating
point) and returns them as JSON numbers with 8 decimals.

**Blockchain:** `getblockchaininfo`, `getblockcount`, `getbestblockhash`, `getblockhash`,
`getblockheader`, `getblock` (verbosity 0/1/2), `getchaintips`, `getdifficulty`, `getmempoolinfo`,
`getrawmempool`, `getmempoolentry`, `gettxout`, `getrawtransaction`, `decoderawtransaction`,
`sendrawtransaction`, `testmempoolaccept`, `validateaddress`.

**Network / control:** `getnetworkinfo`, `getconnectioncount`, `getpeerinfo` (relays), `uptime`,
`ping`, `help`, `stop`, `blokun_status`.

**Wallet:** `getnewaddress`, `getrawchangeaddress`, `getaddressinfo`, `setlabel`, `getbalance`,
`getbalances`, `getunconfirmedbalance`, `getwalletinfo`, `listunspent`, `listtransactions`,
`listsinceblock`, `gettransaction`, `getreceivedbyaddress`, `sendtoaddress`, `sendmany`,
`estimatesmartfee`, `settxfee`, `keypoolrefill`, `encryptwallet`, `walletpassphrase`, `walletlock`,
`backupwallet`, `importaddress`.

**Blokun extensions:**

| Method | Purpose |
| --- | --- |
| `blokun_send outputs request_id [subtract_fee_from]` | **Idempotent withdrawal.** Retry the original request to recover its txid after a crash or restart. `outputs` is `{address: amount}` or `[{address, amount}]`. Use this for exchange withdrawals. |
| `blokun_consolidate [max_inputs]` | Merges small spendable outputs into one. |
| `blokun_recover` | After the Root Address upgrade: moves `recoverable` coins to this wallet's return addresses (see §2). |
| `blokun_backupphrase` | The 17-word recovery phrase (compatible with the Blokun app). |
| `blokun_importsignerkeys keys` | Watch-only import of `{address, index}` exported by `blokun-signer`. |
| `blokun_importprojectkeys keys` | Watch-only import of public project addresses, reserved against general receiving and change allocation. |
| `blokun_createunsigned outputs request_id` | Watch-only: unsigned withdrawal for the offline signer. |
| `blokun_submitsigned txid hex` | Watch-only: records and broadcasts the signed withdrawal. |
| `blokun_status` | Sync state, relays, wallet counters. |
| `blokun_networkhealth` | `credit_safe` + `reasons`: whether this node's chain view is corroborated (see §8). Pause credits and withdrawals while false. |
| `generatetoaddress`, `blokun_generate`, `setmocktime` | regtest only. |

Differences from Bitcoin Core worth knowing:

* `getbalance` returns what can be **spent now** (respects `-spendminconf` and coinbase maturity,
  excludes stranded outputs). `getbalances.mine` breaks the rest down.
* `listunspent` adds `blokun_status`: `spendable`, `pending-confirmations`, `immature`,
  `unconfirmed`, `unconfirmed-own`, `stranded`, `key-used`, `recoverable`, `watch-only`.
* `gettransaction` adds `blokun_state`: `confirmed`, `mempool`, `not-in-mempool`, `reorged-out`
  (with `walletconflicts` and `confirmations: -1` when a double spend replaced it).
* There is no RBF and no fee market yet: miners include transactions in arrival order.
  `estimatesmartfee` returns the node's own `paytxfee`.
* Wallet sends return `-10` while the node is catching up; retry after `initialblockdownload`
  turns false.

## 5. Deposits

1. `getnewaddress "<user id>"` → show it to the user. Store `(address → user)`.
2. Poll `listsinceblock "<last lastblock>" <CONFIRMATIONS> false true` every few seconds:
   * credit `category: "receive"` rows with `confirmations ≥ CONFIRMATIONS`, keyed by `txid:vout`
     (idempotent), **unless** the row has `blokun_stranded: true` (manual review);
   * for every row in `removed` that you credited, reverse the credit (a reorganisation removed it);
   * if a row you already credited comes back in `transactions` with `confirmations < CONFIRMATIONS`,
     hold the credit until it is deep enough again. This happens when its block was reorganised away and
     the same transaction was mined again in the new branch: it is still on the best chain, so it is not
     in `removed`;
   * store the returned `lastblock` for the next call (it is `CONFIRMATIONS − 1` blocks behind the
     tip on purpose, so recent blocks are re-scanned and reorganisations are always seen).
3. After crediting, give the user a **new** deposit address.

`gettransaction` and `getrawtransaction` are available for support tools; `walletnotify`-style
callbacks are not needed with this polling loop.

## 6. Withdrawals

```json
{"jsonrpc":"2.0","id":1,"method":"blokun_send","params":{"outputs":{"blk1…":"12.5","blk1…":"0.3"},"request_id":"wd-2026-000123"}}
```

* Persist the user's debit and approved withdrawal before calling. Use the withdrawal's id as `request_id`.
  On timeout or a transport error, retry with the same id, recipients, amounts and fee allocation.
  New requests with an id are bound to those details in the wallet journal. A conflicting retry returns `-8`.
  This also applies to `blokun_createunsigned`. Existing journal entries without this binding keep their original retry behavior.
  Keep the approved details in the exchange ledger for both old and new requests.
* Validate the destination first with `validateaddress` (`isvalid`, `blokun_used`).
* Batch: one transaction can pay up to 254 destinations (≈ 13 KB for 200 outputs).
* The node selects received coins with `-spendminconf` confirmations (own change: 1 confirmation).
  Set `-spendminconf` **at or above** the confirmations you require to credit deposits. A deeper
  reorganisation can still invalidate the source of a withdrawal. Reconcile credits and withdrawals against the best chain.
* With `gettransaction <txid>`, `confirmations ≥ 1` means inclusion in the best chain seen by the node.
  Apply your withdrawal settlement policy to that count. The node keeps its unconfirmed transactions
  in the mempool and re-announces them after restarts and reorganisations.

### Cold storage

```
online:  blokund -watchonly                       offline: blokun-signer (air-gapped)
         blokun_importsignerkeys  ◄── keys.json ──  blokun-signer export -count=10000
         getnewaddress (from imported keys)
         blokun_createunsigned  ── unsigned.json ─► blokun-signer sign  (shows outputs, asks "sign")
         blokun_submitsigned    ◄── signed.json ──
```

`blokun-signer` keeps its own fsync'ed journal of which key signed which txid and refuses to sign a
different transaction with a key that already signed. Its seed is encrypted with scrypt + AES-256-GCM.

The fee is **computed by the signer**, never taken from the package: `blokun_createunsigned` includes `prevtxs`,
the full transactions that created the inputs; the signer hashes each one against its outpoint and reads the
value and address from it. It refuses a package whose `fee` field disagrees, a fee above `-maxfee` (default
0.1 BLUN), and any output that pays an input address (its one-time key is being spent). Packages from blokund
before 0.6.0 have no `prevtxs` and are refused: update the online node first.

The **change** output is proven by the signer, which derives its key and compares the address. Every other output is
listed as `PAYMENT`, and `total leaving this wallet` is their sum: if the online node redirected the change, that total
shows it. `-dryrun` prints all of this without signing.

**Restoring the signer from its phrase.** `blokun-signer init -restorephrasefile=F` creates a signer that signs
nothing until it has loaded the online node's key reservations:

```
online:  blokun-cli blokun_signerreservations > reservations.json
offline: blokun-signer reconcile -in=reservations.json      (then sign as usual)
```

A reservation that contradicts the signer's own journal (a key bound to two transactions) stops with an error.

## 7. Durability and crash safety

* The wallet is an append-only journal (`wallet/wallet.log`): every record is checksummed and
  fsync'ed before the RPC returns. A torn last line (power loss) is discarded; corruption anywhere
  else stops the node instead of guessing.
* Before signing, the wallet writes a `spend` record binding each input key to the txid. After that
  point the key can only ever produce that transaction; after a crash the node re-signs the same
  transaction (signatures are deterministic) and broadcasts it.
* Back up the 17-word phrase once (`blokun_backupphrase`) and the journal regularly
  (`backupwallet`). The phrase restores wallet keys with the same derivation as the Blokun app.
  `backupwallet` copies the journal under the wallet lock and writes it atomically (temp file, fsync, rename,
  mode 600), so a backup taken during withdrawals is always a whole journal.
* **Restoring a hot wallet from the phrase** (`-restorephrasefile`): until the node is synced and has watched the
  relays' mempool for `-restorewait` seconds (default 120), the restored wallet hands out no address and signs
  nothing (error −4, progress in `blokun_walletrestore`). Then it re-scans its keys against the whole chain and
  mempool and marks every used one-time key. An encrypted restore derives the scan window at restore time; if the
  old wallet used keys beyond it, `blokun_walletrestore` asks for `walletpassphrase` to finish.
  Keep the journal and reconcile outstanding withdrawals before a restored custody wallet can sign.
  The journal also records, at the first confirmation, which output of an address is the spendable one, so
  a reorganisation that mines two payments to one address in another order cannot swap it. A wallet restored
  from the phrase alone recomputes that choice from the current chain.
* Hot wallets on mainnet/testnet are encrypted from birth (`-walletpassphrasefile`); addresses keep coming
  from the keypool while locked, signing needs `walletpassphrase` (an admin call). `encryptwallet` remains for
  regtest wallets and wallets created with `-insecureplaintextwallet`.

### One writer per custody journal

Keep the wallet journal on a local disk. SQLite locks are not reliable on network filesystems (NFS, SMB),
so the guard below does not protect a journal stored there.

On a local filesystem, `blokund` and `blokun-signer` take an exclusive writer lock before reading the
wallet journal. A second instance for that journal fails to start. The lock is released by the operating
system after the original process exits, including an unexpected termination. The adjacent
`*.lock.sqlite` file contains only the lock database. Keep it in place while any instance might be using it.
Stop older binaries before upgrading, because they do not participate in the lock. Run observation-only
replicas with `-disablewallet` and their own data directories.

Independent copies of a journal have independent locks. For a handover between servers, disable signing
and automatic restarts on the old host, verify that it can no longer sign, then transfer the latest verified
journal. Reconcile pending withdrawals against the journal and the chain before enabling the replacement.
If shutdown or journal completeness is uncertain, keep signing paused. Use a separate seed for staging
and never open the production custody seed in the browser wallet.

## 8. Confirmations and network risk (read this)

Blokun launched on 11 Dec 2026 and its hash rate is small and concentrated: in December 2026 a single miner
has produced more than half of recent blocks at times. A miner with more than half of the hash rate
can rewrite recent history regardless of how many confirmations you wait. Until the network grows:

* require **at least 60 confirmations** (≈ 10 hours at the target interval) to credit deposits, and
  set `-spendminconf` to the same value or higher;
* cap deposit amounts per user and per day;
* watch `getchaintips` for side branches, and measure miner concentration from the block and
  reward files (CSV) at <https://blokun.org/#scan>.

### Network health: when to pause

Call `blokun_networkhealth` (read role) before every crediting round and every withdrawal batch. When
`credit_safe` is `false`, **stop crediting deposits and sending withdrawals** until it is `true` again, and alert
your operators with the `reasons`:

| Reason | Meaning |
| --- | --- |
| `not_synced` | still downloading, or fewer relays connected than `-minrelays` |
| `relays_below_quorum` | fewer relays connected than `-minrelays` (default 2) |
| `tip_not_confirmed_by_quorum` | fewer than `-minrelays` relays delivered our tip block as published by someone else: a relay may be withholding or lagging |
| `behind_relays` | a relay delivered a higher block than our tip **with its proof of work** (the event's height tag alone never counts: forging it costs a real block, and the claim expires after `-relayclaimwindow`) |
| `stale_tip` | no new block for `-maxtipage` seconds (default 7200) |
| `clock` | the tip is more than 10 minutes ahead of this machine's clock: fix NTP |
| `recent_reorg` | a reorganisation of `-reorgalertdepth` blocks or more (default 3) in the last `-reorgalertwindow` seconds; `last_reorg` has the depth and fork height |

Run two or more nodes on different providers, each with relays you do not all control, and compare their
`bestblockhash` before large credits. Pausing is cheap; a credit on a minority view is not.

## 9. Capacity and limits (measured, not promised)

| Item | Value |
| --- | --- |
| Chain throughput | 256 KiB per 600 s. A 1-input/1-output payment is 1,198 bytes (≈ 215 per block); a 200-output batch is ≈ 13 KB. Batch withdrawals. |
| Relay publishing | The Blokun relays accept about 60 transactions per minute per IP; the node queues and retries (tested with these limits). |
| RPC | ≈ 900 mixed read calls/s with 32 concurrent clients on a 2-core machine (p50 30 ms, p99 ≈ 100 ms); single client p50 < 1 ms. Scale reads with extra watch-only nodes. |
| Addresses | ≈ 14 ms CPU each (W-OTS+ key derivation), derived ahead of time on worker threads. |
| Storage | The node keeps the chain in memory: ≈ 9.3 KB per block and ≈ 14.4 KB per payment, measured. Tens of MB today; a 4 GB node fits ≈ 300,000 payments. Restart re-verifies every signature (≈ 6.3 ms each per thread). See [STORAGE-MEASUREMENTS.md](STORAGE-MEASUREMENTS.md) for the measurements and the planned on-disk index. |

## 10. Testing before you go live

```bash
npm ci --prefix relay                     # the production relay code is used by the tests
node node/test/run.mjs                    # unit, integration (12 scenarios) and crash tests
node node/sim/exchange-sim.mjs --minutes=4 --relay=production
node node/sim/rpc-load.mjs
```

The integration tests and simulators run real `blokund` processes on regtest, connected through the
production relay code. The exchange simulator runs a complete back office (deposits with address
rotation, idempotent withdrawals, reversal of reorganised deposits) while it kills the node with
SIGKILL, mounts double-spend attacks with heavier private branches (1 and 8 blocks deep), and has
users pay old addresses. At the end it proves: wallet balance equals the ledger to the kostab, every
withdrawal was paid exactly once, stranded outputs equal the manual-review queue, and no exchange
key ever signed two transactions. Results: `node/sim/exchange-sim-result.json`.

For your own integration, run `blokund -regtest` and mine with `blokun_generate`.

## 11. Contact

Technical questions and listing: blokunkostab@gmail.com · X: @blokunorg · GitHub issues.
