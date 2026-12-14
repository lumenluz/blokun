#!/usr/bin/env python3
"""Build a clean Windows x64 distribution from this checkout."""
import argparse
import hashlib
from pathlib import Path
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "22.24.0"
NODE_ZIP = f"node-v{VERSION}-win-x64.zip"
NODE_SHA = "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366"
PACKAGE = "blokun-minerador-pool-windows-x64.zip"
MINER_FILES = (
    "iniciar.mjs", "minerador.mjs", "chain-bootstrap.mjs", "relay-history.mjs",
    "cadeia-inicial.bin", "package.json", "package-lock.json",
)


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def put(archive, name, data):
    record = zipfile.ZipInfo(name)
    record.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(record, data)


def build(node_path, destination):
    if checksum(node_path) != NODE_SHA:
        raise ValueError("A impressão digital do Node.js do pacote oficial divergiu.")
    dependencies = ROOT / "miner" / "node_modules"
    if not (dependencies / "argon2" / "prebuilds" / "win32-x64" / "argon2.glibc.node").is_file():
        raise ValueError("Instale as dependências travadas do minerador com npm ci --prefix miner.")
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / PACKAGE
    with zipfile.ZipFile(node_path) as node_zip, zipfile.ZipFile(target, "w", allowZip64=False) as archive:
        for filename in ("node.exe", "LICENSE"):
            path = f"node-v{VERSION}-win-x64/{filename}"
            name = "node.exe" if filename == "node.exe" else "LICENSE-Node.txt"
            put(archive, "miner/" + name, node_zip.read(path))

        for filename in ("minerar-pool.cmd", "LEIA-ME.txt"):
            put(archive, filename, (ROOT / "miner" / filename).read_bytes())
        for filename in MINER_FILES:
            put(archive, "miner/" + filename, (ROOT / "miner" / filename).read_bytes())
        for filename in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
            put(archive, "miner/" + filename, (ROOT / filename).read_bytes())

        for path in sorted(dependencies.rglob("*")):
            relative = path.relative_to(dependencies)
            if not path.is_file() or any(part.startswith(".") for part in relative.parts):
                continue
            if "prebuilds" in relative.parts and "win32-x64" not in relative.parts:
                continue
            put(archive, "miner/node_modules/" + relative.as_posix(), path.read_bytes())

        paths = [
            *(ROOT / "src" / "core").glob("*.js"),
            *(ROOT / "src" / "pool").glob("*.js"),
            *(ROOT / "src" / "transport" / name for name in ("nostr.js", "sync-evidence.js")),
            *(ROOT / "src" / "vendor" / name for name in ("noble-argon2.js", "noble-schnorr.js", "LICENSE-noble.txt")),
            ROOT / "package.json",
        ]
        for path in sorted(paths):
            put(archive, path.relative_to(ROOT).as_posix(), path.read_bytes())
    digest = checksum(target)
    target.with_suffix(".zip.sha256").write_text(f"{digest}  {PACKAGE}\n", encoding="ascii")
    print(f"{digest}  {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node-zip", type=Path)
    parser.add_argument("--dest", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    if args.node_zip:
        build(args.node_zip, args.dest)
    else:
        with tempfile.TemporaryDirectory() as staging:
            path = Path(staging) / NODE_ZIP
            with urllib.request.urlopen(f"https://nodejs.org/dist/v{VERSION}/{NODE_ZIP}", timeout=30) as source:
                with path.open("wb") as file:
                    while chunk := source.read(1024 * 1024):
                        file.write(chunk)
            build(path, args.dest)


if __name__ == "__main__":
    main()
