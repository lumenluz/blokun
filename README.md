[![Blokun: post-quantum money you can mine today](docs/imagens/cover.png)](https://blokun.org)

<sub>Right side: the public explorer, captured on Dec 27, 2026.</sub>

# Blokun (BLUN)

**Post-quantum proof-of-work money. No premine, no token sale, no elliptic curves protecting your coins.**

[![Create a wallet](https://img.shields.io/badge/Create_a_wallet-e5a92f?style=for-the-badge)](https://blokun.org) [![Start mining](https://img.shields.io/badge/Start_mining-2a2d36?style=for-the-badge)](#start-mining) [![Open the explorer](https://img.shields.io/badge/Open_the_explorer-2a2d36?style=for-the-badge)](https://blokun.org/#scan) [![List BLUN](https://img.shields.io/badge/List_BLUN-2a2d36?style=for-the-badge)](#for-exchanges-and-listing-teams)

[![Site and tests](https://github.com/lumenluz/blokun/actions/workflows/pages.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/pages.yml)
[![blokund node](https://github.com/lumenluz/blokun/actions/workflows/blokund.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/blokund.yml)
[![Supply data](https://github.com/lumenluz/blokun/actions/workflows/supply.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/supply.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-c9a45c.svg)](LICENSE)

🇺🇸 English · 🇧🇷 [Português](README.pt-BR.md) · [Telegram](https://t.me/blokunorg) · [X](https://x.com/blokunorg)

## Why Blokun

Most coins today are protected by elliptic-curve signatures, the kind that Shor's algorithm would break on a large enough quantum computer. Changing that later means convincing every holder to move. Blokun has signed with hashes since its first block.

- **Your coins rest on SHA-256.** Every transfer carries a W-OTS+ signature. There is no public-key curve to attack.
- **Nobody started ahead of you.** The genesis block pays no one and is anchored to a Bitcoin block, so it could not have been prepared earlier. Every BLUN in existence was mined.
- **Mine with what you have.** A browser tab, a PC or an NVIDIA card. Argon2id needs 4 MiB per attempt, so Bitcoin's SHA-256 machines do not work here.
- **A pool that never holds your coins.** Each pool block pays the miners directly. The 2% fee is public, and mining solo has no fee.
- **You do not have to trust us.** Your device checks every block, every signature and every coin issued.

The official network `blokun-1` has been live since Dec 11, 2026, 03:01 UTC.

## Start mining

1. Open **[blokun.org](https://blokun.org)** and create a wallet. The language button is at the top.
2. Write the 17 words down **on paper**. They are the only way to recover the wallet.
3. Press mine. The browser joins the official pool by default.

**Have an NVIDIA card?** Use the desktop miner. It is much faster than a browser. **No card?** The wallet gives you a one-line command for a rented GPU server; it carries public addresses only, never your words.

### Every way to use it

- **Wallet and mining:** open **https://blokun.org**, create a wallet and write the 17 words down **on paper**. Mining runs in the browser and, by default, through the official pool, so smaller miners get regular payouts. Keep the tab open and visible; on phones the system pauses pages in the background.
- **Official pool:** non-custodial; each pool block pays the miners directly in the coinbase. The fee is **2%** of each pool block, public and optional: you can mine solo with no fee. Rules: [docs/POOL.md](docs/POOL.md).
- **Windows miner:** in the wallet, open **Desktop miner** and download the ZIP with your wallet's 2,000 public addresses. Extract it and run `minerar-pool.cmd` (processor) or `minerar-gpu.cmd` (NVIDIA card).
- **Cloud miner:** the same menu gives a one-line command for Linux servers with an NVIDIA card. It checks the package fingerprint and carries public addresses only, never your words or keys.
- **Explorer:** [blokun.org/#scan](https://blokun.org/#scan) shows every block, transaction and address, network charts and the next halving, all verified on your device. The whole chain can be downloaded as CSV for your own analysis.

## Next upgrade: Root Address (signalling starts at block 3,200)

[![One address, a new key for every coin](docs/imagens/root-address.png)](docs/ROOT-ADDRESS.md)

**One fixed address, a new key for every coin, and open code anyone can check.**

Today each Blokun address receives once, because a one-time post-quantum key may sign only once. The Root Address gathers many one-time keys in a Merkle tree under a single address. The chain, not the wallet, assigns the next free key to each incoming coin, so a wallet restored from its 17 words never has to remember which keys were used.

- A regular address has 1,024 keys: 512 for payments and 512 for mining.
- Existing addresses, the 17-word phrases, the history, the 21 million cap and the proof of work do not change.
- Signals are counted from block 3,200, in windows of 144 blocks, about one day. When 130 blocks (90%) of a window signal, the upgrade turns on one window later. Without that, nothing changes.
- **Miners in the pool:** download the miner again, or copy the new cloud command, before block 3,200. Older versions stop sharing in the pool from that block on. This includes anything downloaded up to 30 Dec: the schedule changed, and so did the signal.
- **If you run your own node:** update before activation. An old node rejects blocks that use fixed addresses and splits from the network.

**[How it works, what it costs and how it was tested](docs/ROOT-ADDRESS.md)** · Full specification, in Portuguese: [docs/ENDERECO-RAIZ.md](docs/ENDERECO-RAIZ.md)

## Take part

The network is young and small, so one more independent miner makes a visible difference.

| If you are | You can |
| --- | --- |
| A miner | [Start mining](#start-mining), and [update before block 3,200](#next-upgrade-root-address-signalling-starts-at-block-3200) if you already mine |
| A cryptographer | Try to break the [Root Address](docs/ROOT-ADDRESS.md) and the [W-OTS+ code](src/core) |
| A developer | Run `blokund`, read the [protocol](docs/PROTOCOL.md), open an [issue](https://github.com/lumenluz/blokun/issues) |
| An exchange or data site | Use the [integration guide](docs/EXCHANGE-INTEGRATION.md). Listing BLUN needs no permission |
| Curious | Watch this repository for releases, and give it a star so others can find it |

## Where we stand

We prefer that you read this here.

- **Mining is still concentrated.** Every block and reward is public in the [explorer](https://blokun.org/#scan) and can be downloaded to measure it yourself. On Dec 26, 2026, most of the mining power left and the network waited 5 h 39 min for a block.
- **No professional cryptographic audit yet.** Internal notes are in [docs/AUDITORIA.md](docs/AUDITORIA.md).
- **BLUN is not listed on any exchange.** Any "BLUN" token on sale is not Blokun. Nothing here is an investment offer.

## At a glance

| | |
| --- | --- |
| Coin | Blokun · ticker **BLUN** · 8 decimals (1 BLUN = 100,000,000 **kostab**) |
| Supply | **21,000,000** maximum · 50 BLUN per block · halving every 210,000 blocks |
| Distribution | 100% mining · no premine, ICO, sale, team, investor or treasury allocation |
| Signatures | **W-OTS+** level 5 over SHA-256 (post-quantum, one-time keys) |
| Proof of work | **Argon2id**, 4 MiB per attempt · LWMA difficulty every block · 10-minute target |
| Addresses | start with `blk1…` · each address receives once |
| Live data | [Explorer](https://blokun.org/#scan) · [circulating supply](https://blokun.org/api/circulating-supply.txt) · [supply.json](https://blokun.org/api/supply.json) |
| Code | MIT licence · this repository |

## How it works

| Part | What it is |
| --- | --- |
| Signatures | **W-OTS+ level 5** (n = 32, w = 256) over SHA-256. Security rests on hashing alone, which makes it resistant to quantum computers. Each signature is 1,120 bytes. Every address signs exactly once, and the wallet never reuses a key. |
| Addresses | 32 bytes, with a type byte and a checksum that covers the network prefix. Type 1 = W-OTS+. Type 2 = 2FA (spending needs two signatures), already accepted by consensus. |
| Proof of work | **Argon2id** (RFC 9106), 4 MiB of memory per attempt (t = 1, p = 1). Speed depends on memory bandwidth, which keeps specialized chips (ASICs) from taking over. GPUs with fast memory still outperform CPUs: more hardware mines more. |
| Consensus | The chain with the most accumulated work wins. Difficulty adjusts every block (LWMA, 60-block window), targeting one block every **10 minutes**. Blocks up to 256 KB. |
| Issuance | **50 BLUN per block**, halving every **210,000 blocks**, capped at **21 million**. Block rewards can be spent after 100 blocks (maturity). |
| Network | Blocks and transactions travel over public Nostr relays: `relay.blokun.org` and independent others. No relay is trusted, because every device checks every block, every proof of work and every signature. |
| Wallet | Runs in the browser or as a home-screen app. **17 words** restore everything. Keys stay encrypted on the device with a PIN (AES-GCM), and the wallet locks itself. |

Full specification: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## For exchanges and listing teams

Everything an exchange, custodian or data site needs to integrate and list BLUN, free of charge. **Blokun never charges listing fees and never works through listing agents.**

| What | Where |
| --- | --- |
| **Integration guide** (start here) | [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md) |
| Full node with Bitcoin Core-compatible JSON-RPC (`blokund`) | [node/](node) · Docker: [node/Dockerfile](node/Dockerfile) · summary: [node/README.md](node/README.md) |
| Protocol specification | [docs/PROTOCOL.md](docs/PROTOCOL.md) |
| Supply endpoints (plain numbers, refreshed every 30 min from the chain) | [`/api/circulating-supply.txt`](https://blokun.org/api/circulating-supply.txt) · [`/api/total-supply.txt`](https://blokun.org/api/total-supply.txt) · [`/api/max-supply.txt`](https://blokun.org/api/max-supply.txt) · [`/api/supply.json`](https://blokun.org/api/supply.json) |
| Block explorer, with direct links | `https://blokun.org/#scan/tx/<txid>` · `#scan/bloco/<height or hash>` · `#scan/endereco/<address>` |
| Genesis hash (mainnet `blokun-1`) | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |
| Contact | blokunkostab@gmail.com · [X @blokunorg](https://x.com/blokunorg) · [GitHub issues](https://github.com/lumenluz/blokun/issues) |

**Integration in short**

1. Run `blokund` (Node.js 22.13+, no dependencies, or Docker). It speaks the same JSON-RPC as Bitcoin Core (`getnewaddress`, `listsinceblock`, `sendmany`, `getbalances`…), so existing UTXO tooling needs little change.
2. **Show a new deposit address after every credited deposit.** Blokun addresses are one-time post-quantum keys; the node never hands out a used address, flags a second payment to the same address for manual review and refuses withdrawals to used addresses.
3. Credit deposits after **at least 60 confirmations** while the network is young, and watch `getchaintips`.
4. Test against a local `regtest` chain first: the repository includes integration tests, crash tests and an exchange back-office simulator.

Every one of these points is explained, with commands, in the [integration guide](docs/EXCHANGE-INTEGRATION.md).

## Genesis block

| | |
| --- | --- |
| Network | `blokun-1` |
| Opened | Dec 11, 2026, 03:01 UTC (00:01 Brasília time) |
| Text | `Blokun 11/12/2026 BTC#979621 1c47fda8af7f5c265f0f69e371d86d81` |
| Bitcoin anchor | block 979,621 (`00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3`), proof that the genesis was not created before that date |
| Genesis hash | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |

## Verify the app was not tampered with

Every deploy prints the app's SHA-256 fingerprint in the GitHub Actions log and at `https://blokun.org/blokun.html.sha256`. To check it, download the code, run `npm run build` and compare with `dist/blokun.html.sha256`.

## Run and test

```bash
npm test                 # consensus, proof of work, wallet, sync, pool
npm run build            # builds dist/ (single-file app + PWA)
npm run dev              # local server at http://localhost:5173
node node/test/run.mjs   # blokund: unit, integration and crash tests
```

| Folder | Contents |
| --- | --- |
| `src/` | Consensus, wallet and the web app |
| `node/` | `blokund` full node, CLI, offline signer, tests and exchange simulators |
| `relay/` | The Blokun Nostr relay |
| `docs/` | Protocol, exchange integration, pool and audit notes |
| `tools/` | Public data jobs (supply endpoints) and diagnostics |

## Status and roadmap

**Done:** mainnet; browser wallet and miner; official non-custodial pool; Windows and Linux pool miner, with NVIDIA support; explorer with direct links, charts and distribution; exchange node `blokund`; public supply endpoints; Portuguese, English, Spanish and Chinese interface.

**Next:**

- The [Root Address](#next-upgrade-root-address-signalling-starts-at-block-3200): a fixed address that receives many payments, with a new key for every coin.
- Wallet support for 2FA addresses (second device), using the type consensus already accepts.
- Atomic swaps BLUN ⇄ BTC, with no intermediary.
- More interface languages.
- **Independent review** of the protocol and the code. No external audit has been done yet; internal audit notes are in [docs/AUDITORIA.md](docs/AUDITORIA.md).

"Safer than Bitcoin" holds for the cryptography, which is already post-quantum. It does not hold for mining power, where Bitcoin is in a different league; every Blokun block and reward is public in the explorer, so anyone can measure it.

The post-quantum protection covers the signatures that move coins. The Nostr transport (Schnorr signatures) and the website's HTTPS use classical cryptography. An attack on those layers could delay or hide data, or try to serve a tampered app; it cannot forge a transfer, because every wallet verifies each signature. Each published app version has a SHA-256 fingerprint to check. Blokun uses its own W-OTS+ parameters, from the same construction family as XMSS (RFC 8391) and SLH-DSA (NIST FIPS 205); they have not yet had an external cryptographic audit.

## Security

Found a vulnerability? Please write to blokunkostab@gmail.com before disclosing it publicly. The team never sends the first private message, never sells coins and never asks for your 17 words.

## License

MIT. Third-party libraries are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
