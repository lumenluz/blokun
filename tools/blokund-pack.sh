#!/usr/bin/env bash
# Monta o pacote do blokund a partir de uma tag, de forma reprodutível: qualquer pessoa com o repositório
# refaz o mesmo arquivo .tar e confere o SHA-256 publicado na release.
#
# Uso: tools/blokund-pack.sh <versão> [ref]      (ref padrão: blokund-v<versão>)
# Gera: blokund-<versão>.tar.gz  e  blokund-<versão>.tar.sha256 (SHA-256 do .tar antes do gzip)
set -euo pipefail
VERSION="${1:?versão}"
REF="${2:-blokund-v$VERSION}"
NAME="blokund-$VERSION"
PATHS=(LICENSE src/core src/transport src/vendor miner/chain-bootstrap.mjs miner/cadeia-inicial.bin node
       docs/EXCHANGE-INTEGRATION.md docs/VERIFY-RELEASE.md ':(exclude)node/test' ':(exclude)node/sim')
TOP="$(git rev-parse --show-toplevel)"   # caminhos relativos à raiz do repositório; a saída fica na pasta atual
git -C "$TOP" archive --format=tar --prefix="$NAME/" "$REF" -- "${PATHS[@]}" > "$NAME.tar"
sha256sum "$NAME.tar" | sed "s/  .*/  $NAME.tar/" > "$NAME.tar.sha256"
gzip -n -9 -f "$NAME.tar"
echo "$NAME.tar.gz · tar $(cut -d ' ' -f 1 "$NAME.tar.sha256")"
