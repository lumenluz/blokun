# Root Address

![One address, a new key for every coin](imagens/root-address.png)

**One fixed address, a new key for every coin, and open code anyone can check.**

> **Status:** the code is published in the wallet, miner, relay and node. It is **not active yet**. Miner signals are counted from block 3,200, and it turns on only if 90% of the blocks in a window signal. Until then nothing changes on the network.

## The problem

Blokun signs every transaction with W-OTS+, a signature built only on SHA-256. It has no elliptic curve for a quantum computer to break, but it has one strict rule: **a key may sign only once**. Signing twice leaks part of the secret.

Today we enforce that rule by giving every payment its own address. It is safe, and it is inconvenient: you cannot print a donation address, an exchange must show a new address after each deposit, and a pool miner has to carry a list of thousands of addresses.

## The idea

Put many one-time keys in a Merkle tree and publish only its root. That root is the address.

| Address type | One-time keys | For payments | For mining rewards |
| --- | --- | --- | --- |
| Regular wallet | 1,024 | 512 | 512 |
| Medium | 4,096 | 2,048 | 2,048 |
| Pool | 65,536 | 32,768 | 32,768 |

Trees of one-time keys are a well-known technique, used by XMSS (RFC 8391) and by QRL. The hard part has always been the **state**: the wallet must remember which keys were already used. Restore an old backup, forget one, and you may sign twice.

**In Blokun the chain keeps that count.** When a coin arrives at a Root Address, its position in the block order decides which key protects it. The first payment gets key 0, the next gets key 1. Every device computes the same number from the same blocks, so a wallet restored from its 17 words finds the right keys without any saved state.

## When things go wrong

| Situation | What happens |
| --- | --- |
| The queue of keys fills up | The wallet moves to a new Root Address before that. A coin that still arrives late can be unlocked with the other half of the same tree. |
| A payment was signed, then its block was undone by a reorganization | The key is spent, so the wallet sends the same signed payment again. If it can never confirm, the coin can be recovered without a second signature over new data. |
| Two deposits land on an old one-time address | The second one can be returned to the address chosen by the sender. |
| The wallet cannot confirm the signature history of an address | It warns you and signs nothing until you decide. |

Unlocking costs 0.01% of the coin. No amount is discarded.

## What it costs

We would rather say it here than have you find out later.

- **Bigger transactions.** A typical payment (one input, two outputs) goes from 1,239 to 1,566 bytes, because it carries the path to the root. A full block fits about 167 of them instead of 211.
- **Less privacy.** A fixed address links the payments it receives. One-time addresses stay available, and change goes to one by default.
- **More permanent state.** Nodes must remember how many keys each root has used.
- **Setup time.** Creating an address means computing 1,024 keys, which takes seconds on a computer and longer on a phone.
- **A minimum per payment.** Nodes relay payments of at least 0.01 BLUN to a Root Address, so filling someone's queue is not free. This is a node policy, not a consensus rule.

## Activation

1. From block **3,200**, blocks are grouped in windows of 144 (about one day).
2. A block signals by carrying `/raiz2/` in its coinbase text. The official miner does it. The earlier `/raiz1/` does not count: that version used one-week windows and would turn the upgrade on at a different block.
3. If 130 blocks (90%) of a window signal, the upgrade locks in.
4. It becomes active one full window later, so everyone else has time to update. The earliest possible block is **3,488**.

There is no deadline and no forced date. If the signal never reaches 90%, the upgrade does not turn on and nobody loses anything.

**Existing addresses, 17-word phrases, balances, history, the 21 million cap and the proof of work do not change.**

### If you mine

Download the miner again, or copy the new cloud command from [blokun.org](https://blokun.org), before block 3,200. From that block on, older versions stop sharing in the official pool until they update.

### If you only hold BLUN

Nothing to do. Your coins stay where they are.

## How it was tested

- Two independent implementations agree on the test vectors: the JavaScript used by the network and a separate Python validator ([`tools/conferir-vetores.py`](../tools/conferir-vetores.py), [`docs/vetores/endereco-raiz.json`](vetores/endereco-raiz.json)).
- The official chain was replayed with the old and the new code and ended in the same state.
- Tests cover reorganizations, mixed versions, full queues, restored wallets, lying relays and a simulated activation.
- Three review reports written outside this repository were checked against the code in December 2026. The confirmed wallet faults were fixed before activation; larger scaling work remains open.

There has been **no professional cryptographic audit** yet. If you know hash-based signatures, please try to break it: the code is in [`src/core/raiz.js`](../src/core/raiz.js), and security reports go to blokunkostab@gmail.com.

Full technical specification, in Portuguese: [ENDERECO-RAIZ.md](ENDERECO-RAIZ.md).
