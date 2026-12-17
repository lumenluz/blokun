#!/bin/sh
# Blokun Official Miner · pool com o processador (CPU). Uso: ./minerar-pool.sh [--threads N]
cd "$(dirname "$0")/miner" || exit 1
exec ./node/bin/node ./iniciar.mjs "$@"
