@echo off
chcp 65001 >nul
title Blokun Miner (Argon2id C++)

where node >nul 2>nul
if errorlevel 1 (
  echo [Blokun] Node.js nao encontrado.
  echo Instale o Node.js LTS (22+) em https://nodejs.org e abra este arquivo novamente.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [Blokun] Instalando motor nativo Argon2id C++ pela primeira vez...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [Blokun] Erro ao instalar dependencias.
    pause
    exit /b 1
  )
)

if not exist enderecos.txt (
  echo.
  echo [Blokun] Falta o arquivo enderecos.txt nesta pasta!
  echo   1. Abra https://blokun.org e entre na sua carteira
  echo   2. Va em Carteira -^> Minerador do computador -^> Baixar enderecos (enderecos.txt)
  echo   3. Coloque o enderecos.txt aqui dentro e abra este arquivo de novo.
  echo.
  pause
  exit /b 1
)

node --no-warnings miner.mjs %*
pause
