@echo off
setlocal
title Blokun Relay
cd /d "%~dp0" || exit /b 1

where node >nul 2>&1
if errorlevel 1 (
  echo Instale o Node.js LTS antes de iniciar o relay.
  pause
  exit /b 1
)
node --no-warnings -e "require('node:sqlite')" >nul 2>&1
if errorlevel 1 (
  echo Atualize o Node.js para uma versao LTS com suporte a node:sqlite.
  pause
  exit /b 1
)

node --input-type=module -e "await import('ws'); await import('argon2')" >nul 2>&1
if errorlevel 1 (
  echo Instalando as dependencias declaradas no pacote do relay...
  if exist "package-lock.json" (
    call npm ci --omit=dev
  ) else (
    call npm install --omit=dev
  )
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

node --no-warnings iniciar-relay.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
