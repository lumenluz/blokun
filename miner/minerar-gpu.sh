#!/bin/sh
# Blokun Official Miner · pool com placa de vídeo NVIDIA. Uso: ./minerar-gpu.sh [--gpus 0,1] [--lanes N]
# Conferir as placas antes:  ./minerar-gpu.sh --testar-gpu      Listar: ./minerar-gpu.sh --listar-gpus
# Medir a velocidade:        ./minerar-gpu.sh --medir-gpu 60
cd "$(dirname "$0")/miner" || exit 1
case " $* " in *" --testar-gpu "*|*" --listar-gpus "*|*" --medir-gpu "*) exec ./node/bin/node ./iniciar.mjs "$@" ;; esac
exec ./node/bin/node ./iniciar.mjs --gpu "$@"
