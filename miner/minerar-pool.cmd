@echo off
setlocal
chcp 65001 >nul
title Blokun - Minerador da pool
cd /d "%~dp0miner"
if not exist "node.exe" (
  echo Extraia todo o ZIP antes de abrir este arquivo.
  pause
  exit /b 1
)
".\node.exe" ".\iniciar.mjs" %*
set "result=%ERRORLEVEL%"
if /i not "%~1"=="--verificar" pause
exit /b %result%
