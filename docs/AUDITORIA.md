# Auditoria de 10/12/2026 e plano até a rede oficial

Feita sobre o repositório anterior (lumenluz/lumenluz.github.io, 187 commits de 06 a 10/12/2026), antes de criar este repositório.

## Achados

| Gravidade | Achado | Situação |
| --- | --- | --- |
| Crítico | Argon2id escrito à mão não bate com o padrão (3 de 3 casos diferentes da biblioteca de referência argon2-cffi) · resolvido: removido | Aberto · Etapa 2: trocar por implementação auditada e testar com os vetores da RFC 9106. A rede de testes usa SHA-256. |
| Crítico | Caução e confisco offline (bond/slash) dentro do consenso | Aberto · Etapa 2: remover antes do gênese oficial |
| Crítico | Rede sem nó permanente; só 3 relays públicos de terceiros | Aberto · Etapa 3 |
| Alto | W-OTS+ n=16 (nível 1 do NIST) e endereço de 20 bytes | Resolvido: nível 5 (n=32), endereço de 32 bytes |
| Alto | Fila de órfãos sem limite de memória | Aberto · Etapa 2 |
| Alto | Senha de 6 números com PBKDF2: força bruta em horas para quem copia o armazenamento | Aberto · Etapa 4 (Argon2id) |
| Alto | Página entregue por terceiros (GitHub, Cloudflare, DNS) | Mitigado: impressão digital publicada a cada versão · contas com 2FA |
| Médio | CSP aceitava qualquer servidor e script embutido | **Corrigido**: só scripts deste build (SHA-256) e só os relays do Blokun |
| Médio | Código offline (som, rádio, OFDM, Bluetooth) aumentava a superfície de ataque | **Corrigido**: fora deste repositório; app caiu de 1,8 MB para ~0,6 MB |

## Etapas

1. Novo repositório, domínio blokun.org, marca Blokun, rede pública de testes (11/12/2026).
2. Regras finais do consenso.
3. Nós Blokun 24 horas.
4. Carteira segura (Argon2id, biometria, 2FA com segundo aparelho).
5. Explorador público completo.
6. Revisão externa e pelo menos 2 semanas de rede de testes aberta.
7. Rede oficial: gênese zerado, regras congeladas.


## Pendências conhecidas (10/12)

- Semente de 128 bits (9 palavras): contra computador quântico (Grover) ela cai para ~64 bits + o custo do PBKDF2. Para nível 5 de ponta a ponta, a rede oficial precisa de semente de 256 bits (mais palavras).
- 2FA com segundo aparelho (multisig) ainda não está nas regras.
- Código antigo de som/rádio/QR animado ainda no pacote, sem uso.
