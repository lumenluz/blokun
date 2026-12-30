#!/usr/bin/env python3
"""Build the Blokun Official Miner packages (Windows x64 zip, Linux x64 tar.gz) from this checkout."""
import argparse
import hashlib
from pathlib import Path
import tarfile
import io
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "22.24.0"
NODE_ZIP = f"node-v{VERSION}-win-x64.zip"
NODE_SHA = "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366"
PACKAGE = "blokun-minerador-pool-windows-x64.zip"
LINUX_PACKAGE = "blokun-official-miner-linux-x64.tar.gz"
GPU_FILES = ("NOTICE", "LICENSE-Apache-2.0.txt")
MINER_FILES = (
    "iniciar.mjs", "minerador.mjs", "chain-bootstrap.mjs", "relay-history.mjs",
    "cadeia-inicial.bin", "package.json", "package-lock.json", "gpu.mjs", "estado.mjs",
)


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def put(archive, name, data):
    record = zipfile.ZipInfo(name)
    record.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(record, data)


def gpu_engine(name, required):
    path = ROOT / "miner" / "gpu" / name
    if path.is_file():
        return path
    if required:
        raise ValueError(f"Motor de placa de vídeo ausente: miner/gpu/{name} (montado pelo CI).")
    return None


def build(node_path, destination, require_gpu=False):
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
        engine = gpu_engine("blokun-gpu.exe", require_gpu)
        if engine:
            put(archive, "minerar-gpu.cmd", (ROOT / "miner" / "minerar-gpu.cmd").read_bytes())
            put(archive, "miner/gpu/blokun-gpu.exe", engine.read_bytes())
            for filename in GPU_FILES:
                put(archive, "miner/gpu/" + filename, (ROOT / "miner" / "gpu" / filename).read_bytes())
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
            *(ROOT / "src" / "transport" / name for name in ("nostr.js", "fila-pagamentos.js", "sync-evidence.js")),
            *(ROOT / "src" / "vendor" / name for name in ("noble-argon2.js", "noble-schnorr.js", "LICENSE-noble.txt")),
            ROOT / "package.json",
        ]
        for path in sorted(paths):
            put(archive, path.relative_to(ROOT).as_posix(), path.read_bytes())
    digest = checksum(target)
    target.with_suffix(".zip.sha256").write_text(f"{digest}  {PACKAGE}\n", encoding="ascii")
    print(f"{digest}  {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")


def add_tar(archive, name, data, mode=0o644):
    info = tarfile.TarInfo(name)
    info.size = len(data)
    info.mode = mode
    info.mtime = 0
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    archive.addfile(info, io.BytesIO(data))


def build_linux(node_tar, destination, require_gpu=False):
    """Linux x64: mesmo minerador, Node.js oficial para Linux e o motor de placa (se montado)."""
    dependencies = ROOT / "miner" / "node_modules"
    if not (dependencies / "argon2" / "prebuilds" / "linux-x64").is_dir():
        raise ValueError("Instale as dependências travadas do minerador com npm ci --prefix miner.")
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / LINUX_PACKAGE
    top = "blokun-official-miner/"
    with tarfile.open(node_tar, "r:xz") as node, tarfile.open(target, "w:gz", format=tarfile.PAX_FORMAT) as archive:
        base = next(m.name.split("/")[0] for m in node.getmembers())
        add_tar(archive, top + "miner/node/bin/node", node.extractfile(base + "/bin/node").read(), 0o755)
        add_tar(archive, top + "miner/node/LICENSE-Node.txt", node.extractfile(base + "/LICENSE").read())
        for filename, mode in (("minerar-pool.sh", 0o755), ("LEIA-ME.txt", 0o644)):
            add_tar(archive, top + filename, (ROOT / "miner" / filename).read_bytes(), mode)
        for filename in MINER_FILES:
            add_tar(archive, top + "miner/" + filename, (ROOT / "miner" / filename).read_bytes())
        for filename in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
            add_tar(archive, top + "miner/" + filename, (ROOT / filename).read_bytes())
        engine = gpu_engine("blokun-gpu", require_gpu)
        if engine:
            add_tar(archive, top + "minerar-gpu.sh", (ROOT / "miner" / "minerar-gpu.sh").read_bytes(), 0o755)
            add_tar(archive, top + "miner/gpu/blokun-gpu", engine.read_bytes(), 0o755)
            for filename in GPU_FILES:
                add_tar(archive, top + "miner/gpu/" + filename, (ROOT / "miner" / "gpu" / filename).read_bytes())
        for path in sorted(dependencies.rglob("*")):
            relative = path.relative_to(dependencies)
            if not path.is_file() or any(part.startswith(".") for part in relative.parts):
                continue
            if "prebuilds" in relative.parts and "linux-x64" not in relative.parts:
                continue
            add_tar(archive, top + "miner/node_modules/" + relative.as_posix(), path.read_bytes())
        paths = [
            *(ROOT / "src" / "core").glob("*.js"),
            *(ROOT / "src" / "pool").glob("*.js"),
            *(ROOT / "src" / "transport" / name for name in ("nostr.js", "fila-pagamentos.js", "sync-evidence.js")),
            *(ROOT / "src" / "vendor" / name for name in ("noble-argon2.js", "noble-schnorr.js", "LICENSE-noble.txt")),
            ROOT / "package.json",
        ]
        for path in sorted(paths):
            add_tar(archive, top + path.relative_to(ROOT).as_posix(), path.read_bytes())
    digest = checksum(target)
    (destination / (LINUX_PACKAGE + ".sha256")).write_text(f"{digest}  {LINUX_PACKAGE}\n", encoding="ascii")
    print(f"{digest}  {LINUX_PACKAGE}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node-zip", type=Path)
    parser.add_argument("--dest", type=Path, default=ROOT / "dist")
    parser.add_argument("--linux-node-tar", type=Path, help="node-v*-linux-x64.tar.xz oficial (já conferido)")
    parser.add_argument("--exigir-gpu", action="store_true", help="falha se o motor de placa não estiver montado")
    args = parser.parse_args()
    if args.linux_node_tar:
        build_linux(args.linux_node_tar, args.dest, args.exigir_gpu)
        return
    if args.node_zip:
        build(args.node_zip, args.dest, args.exigir_gpu)
    else:
        with tempfile.TemporaryDirectory() as staging:
            path = Path(staging) / NODE_ZIP
            with urllib.request.urlopen(f"https://nodejs.org/dist/v{VERSION}/{NODE_ZIP}", timeout=30) as source:
                with path.open("wb") as file:
                    while chunk := source.read(1024 * 1024):
                        file.write(chunk)
            build(path, args.dest, args.exigir_gpu)


if __name__ == "__main__":
    main()
