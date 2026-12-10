# Protocolo Blokun — rede pública de testes (`blokun-teste-2`)

Valores em `src/core/params.js`. Mudar qualquer um cria outra rede.

## Moeda

- 1 BLUN = 100.000.000 kostab.
- Recompensa: 50 BLUN por bloco, metade a cada 210.000 blocos, teto de 21.000.000 BLUN.
- Sem pré-mineração: o gênese não tem saída.
- Recompensa só pode ser gasta depois de 10 blocos (rede de testes).

## Blocos

- Cabeçalho de 81 bytes: versão, hash anterior, raiz Merkle, horário, alvo compacto e nonce de 8 bytes.
- Prova de trabalho Argon2id (RFC 9106; 4 MiB, t=1, p=1, sal "blokun/pow/v1") sobre o cabeçalho de 81 bytes; a identidade do bloco continua SHA-256(cabeçalho). Máquinas de minerar Bitcoin (SHA-256) não ajudam. Blocos de até 256 KB, um a cada 10 minutos, recompensa inicial de 50 BLUN. Sem caução offline: só existe pagamento pela rede pública.
- Dificuldade LWMA sobre 60 blocos, alvo de 60 s (rede oficial: 600 s).
- Horário maior que a mediana dos 11 anteriores e no máximo 2 h no futuro.
- Tamanho máximo de 64 KB. A cadeia válida é a de mais trabalho acumulado.

## Transações e assinaturas

- Modelo UTXO com troco.
- O txid não inclui as assinaturas. Cada entrada assina `H("blokun/sighash/v1" ‖ txid ‖ índice)`.
- W-OTS+ sobre SHA-256, nível 5: n=32 bytes, w=256, 34 cadeias, assinatura de 1.120 bytes. Cada chave assina uma única vez.
- Endereço: 32 bytes (SHA-256 da chave pública) mais 1 byte de tipo (1 = W-OTS+ simples). Cada saída grava `valor u64 ‖ tipo u8 ‖ endereço(32)`; tipo desconhecido é recusado, e tipos novos (2FA multisig, outra assinatura) entram como novo número sem mudar o formato.
- Entrada: `txid anterior(32) ‖ índice u8 ‖ nAssinaturas u8 ‖ assinaturas`. 1 assinatura: o endereço recuperado tem de ser o dono. 2 assinaturas (tipo 2, 2FA com dois aparelhos): `H("blokun/addr2fa" ‖ endereço A ‖ endereço B)` tem de ser o dono. O número de assinaturas entra no txid.
- Em texto: `tblk1` + base32(tipo ‖ endereço ‖ checksum de 4 bytes). O checksum cobre prefixo da rede + tipo + endereço, então um endereço da rede de testes não vale na oficial nem trocando o prefixo.
- A rede oficial sobe para n=32 (nível 5 do NIST) e endereços de 32 bytes.

## Rede

- Eventos Nostr (NIP-01) em relays públicos. kind 4747 = bloco, 4748 = transação, etiqueta `t` = `blokun-teste-2`. Relay próprio (arquivo 24 h) em `relay/`.
- Nenhum relay é confiável: cada bloco e cada assinatura são conferidos no aparelho.
- Relay mentiroso ou bloco adulterado são recusados.

## Carteira

- Frase de 9 palavras (proquint) → semente por PBKDF2-SHA256 (210 mil iterações).
- Chaves cifradas com a senha (AES-GCM; chave da senha por PBKDF2, a trocar por Argon2id na Etapa 4).
- Trava após 1 min fora da tela ou 5 min sem toque.
