# Verifying a blokund release

Every `blokund-v<version>` release (started by pushing the tag or by the workflow's *Run workflow* button, which then creates the tag on the tested commit) is built by [`.github/workflows/blokund-release.yml`](../.github/workflows/blokund-release.yml)
from the tagged commit, and **only after** the full node test suite, the exchange simulator (4 minutes, crashes and
reorganisations) and the RPC load test passed on that same commit. Their reports are attached to the release.

| File | What it is |
| --- | --- |
| `blokund-<v>.tar.gz` | the node: `node/` (without tests and simulators), `src/core`, `src/transport`, `src/vendor`, the bootstrap chain, `LICENSE`, the integration guide |
| `blokund-<v>.tar.sha256` | SHA-256 of the uncompressed `.tar`, for reproducing it from the tag |
| `blokund-<v>.cdx.json` | SBOM (CycloneDX 1.5): vendored libraries with version, licence and hash, and every file with its SHA-256 |
| `SHA256SUMS` | hashes of the files above and of the two reports |
| `blokund-<v>-exchange-sim.json`, `blokund-<v>-rpc-load.json` | the simulator and load reports of the release commit |

## 1. Hashes

```bash
sha256sum -c SHA256SUMS --ignore-missing
```

## 2. Provenance (built by this repository's workflow, from this commit)

The tarball, the SBOM and `SHA256SUMS` carry a GitHub build-provenance attestation (SLSA v1, signed through Sigstore):

```bash
gh attestation verify blokund-<v>.tar.gz --repo lumenluz/blokun
gh attestation verify SHA256SUMS --repo lumenluz/blokun
```

The output names the workflow file, the tag and the commit that produced the file.

## 3. Reproduce it from the source

The package is a plain `git archive` of the tag, so anyone can rebuild the same bytes:

```bash
git clone https://github.com/lumenluz/blokun && cd blokun
git fetch --tags                 # tags are not GPG-signed: the provenance attestation above is the signature
tools/blokund-pack.sh <v>
cat blokund-<v>.tar.sha256        # must equal the published blokund-<v>.tar.sha256
```

The `.tar.gz` is also identical when built with the same `gzip` (`-n -9`); the `.tar` hash does not depend on it.

## 4. Run it

```bash
tar -xzf blokund-<v>.tar.gz && cd blokund-<v>
node node/blokund.mjs -version
```

Then follow [EXCHANGE-INTEGRATION.md](EXCHANGE-INTEGRATION.md) (it is inside the package).

## Upgrade and rollback

* Read the release notes (`node/CHANGELOG.md`): behaviour changes are listed there.
* Stop the old process (custody journals take an exclusive lock; old binaries before 0.2.0 do not), keep the data
  directory and the wallet journal, start the new version, check `blokun_networkhealth` before re-enabling credits.
* Rollback: stop, start the previous release on the same data directory. Journal records added by a newer version
  are documented in the changelog; a version that does not understand them refuses to start rather than guessing.
