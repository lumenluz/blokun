# Blokun

🇧🇷 [Leia em português](README.pt-BR.md)

**Post-quantum money, block by block.** Blokun is a proof-of-work blockchain secured by hash-based signatures (W-OTS+), which a quantum computer cannot forge. The chain is public, and every device verifies all of it on its own, without trusting any server.

> **The official network `blokun-1` has been live since Dec 11, 2026, 03:01 UTC.** There was no premine: the genesis block pays no one, and the first coins went to whoever mined first.

- **App, wallet and in-browser mining:** https://blokun.org
- **Transparency (every block, transaction and address):** https://blokun.org/#scan
- **Coin:** Blokun (**BLUN**) · 1 BLUN = 100,000,000 **kostab**
- **Addresses:** start with `blk1…`

## Genesis block

| | |
| --- | --- |
| Network | `blokun-1` |
| Opened | Dec 11, 2026, 03:01 UTC (00:01 Brasília time) |
| Text | `Blokun 11/12/2026 BTC#979621 1c47fda8af7f5c265f0f69e371d86d81` |
| Bitcoin anchor | block 979,621 (`00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3`), proof that the genesis was not created before that date |
| Genesis hash | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |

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

## Mining

1. Open **https://blokun.org** and create a wallet. Write the 17 words down **on paper**.
2. Tap the mining button. The app uses several CPU cores.
3. Keep the tab open and visible. On phones, mining only runs while the app is open with the screen on: the system freezes pages in the background.

Each block pays its full reward to whoever found it. Each miner's chance is proportional to their share of the network's power.

## Verify the app was not tampered with

Every deploy prints the app's SHA-256 fingerprint in the GitHub Actions log and at `https://blokun.org/blokun.html.sha256`. To check it, download the code, run `npm run build` and compare with `dist/blokun.html.sha256`.

## Run and test

```bash
npm test          # consensus, proof of work, wallet, sync
npm run build     # builds dist/ (single-file app + PWA)
npm run dev       # local server at http://localhost:5173
```

## Exchanges and custodians

Public supply data for CoinMarketCap, CoinGecko and exchanges (plain numbers, refreshed every 30 minutes from the chain): `https://blokun.org/api/circulating-supply.txt`, `total-supply.txt`, `max-supply.txt` and `supply.json`. Explorer links: `https://blokun.org/#scan/tx/<txid>`, `#scan/bloco/<height>`, `#scan/endereco/<address>`.

`blokund` is a full node with a Bitcoin Core-compatible JSON-RPC, an exchange wallet built for one-time post-quantum keys, an offline signer for cold storage and a Docker image. Integration guide: [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md).

## Next steps

- Wallet support for 2FA addresses (second device), using the type consensus already accepts.
- Node software for servers (24/7, with an API).
- Atomic swaps BLUN ⇄ BTC, with no intermediary.
- The interface in more languages.
- **Independent review** of the protocol and the code. No external audit has been done yet.

"Safer than Bitcoin" holds for the cryptography, which is already post-quantum. It does not hold for mining power, where Bitcoin is in a different league.

## License

MIT. Third-party libraries are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
