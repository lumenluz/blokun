#!/usr/bin/env bash
# Prepara e ativa, no disco, um commit aprovado do relay. O reinício é explícito.
set -euo pipefail

commit="${1:?informe o SHA aprovado com 40 caracteres}"
root="${BLOKUN_RELAY_HOME:-/opt/blokun}"
repo="lumenluz/blokun"
url="https://github.com/$repo.git"
if [[ ! "$commit" =~ ^[a-f0-9]{40}$ ]]; then
  echo "Informe o SHA completo do commit aprovado." >&2
  exit 1
fi

# Este workflow roda em todo push na main e inclui o relay, o nó e o minerador.
curl -fsS --max-time 30 -H 'Accept: application/vnd.github+json' \
  "https://api.github.com/repos/$repo/actions/workflows/pages.yml/runs?head_sha=$commit&event=push" |
  jq -e --arg sha "$commit" '.workflow_runs[0] |
    .head_sha == $sha and .head_branch == "main" and .status == "completed" and .conclusion == "success"' >/dev/null ||
  { echo "CI ainda não aprovado para $commit na main." >&2; exit 1; }

install -d -m 0755 "$root/releases"
stage=$(mktemp -d "$root/releases/.stage.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git init -q "$stage/source"
git -C "$stage/source" fetch -q --depth=1 "$url" "$commit"
if [ "$(git -C "$stage/source" rev-parse FETCH_HEAD)" != "$commit" ]; then
  echo "O commit recebido não corresponde ao aprovado." >&2
  exit 1
fi

mkdir "$stage/package"
git -C "$stage/source" archive "$commit" relay src/core src/vendor | tar -xf - -C "$stage/package"
rm -rf -- "$stage/package/relay/dist"
printf '%s\n' "$commit" > "$stage/package/RELAY_COMMIT"
npm ci --prefix "$stage/package/relay" --omit=dev --no-audit --no-fund --cache "$stage/npm-cache"
node --check "$stage/package/relay/server.mjs"
(
  cd "$stage/package/relay"
  node --input-type=module -e 'import argon2 from "argon2"; if (typeof argon2.hash !== "function") process.exit(1);'
)
chmod -R a+rX "$stage/package"

destination="$root/releases/$commit"
if [ ! -e "$destination" ]; then
  mv "$stage/package" "$destination"
fi
if [ "$(cat "$destination/RELAY_COMMIT")" != "$commit" ]; then
  echo "Diretório de versão existente não corresponde ao commit." >&2
  exit 1
fi
ln -s "$destination" "$stage/current"
mv -Tf "$stage/current" "$root/current"
printf 'Relay %s preparado. Reinicie o serviço quando a mudança estiver autorizada.\n' "$commit"
