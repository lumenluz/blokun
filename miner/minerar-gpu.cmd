@echo off
setlocal
chcp 65001 >nul
title Blokun Official Miner - placa de video NVIDIA
cd /d "%~dp0miner"
if not exist "node.exe" (
  echo Extraia todo o ZIP antes de abrir este arquivo.
  pause
  exit /b 1
)
if not exist "gpu\blokun-gpu.exe" (
  echo Este pacote nao traz o motor de placa de video.
  pause
  exit /b 1
)
".\node.exe" ".\iniciar.mjs" --gpu %*
set "result=%ERRORLEVEL%"
pause
exit /b %result%
