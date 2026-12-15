# Blokun · relay

Relay público da rede Blokun em Cloudflare Workers + Durable Objects (SQLite).
Publicado automaticamente pela Cloudflare (Workers Builds) a cada push em `main`:
pasta `relay`, build `node build.mjs`, implantação `npx wrangler deploy`.

Endereço: `wss://relay.blokun.org`

## Relay próprio e banco no Windows

O caminho configurado em DB define o arquivo SQLite usado pelo relay próprio.
Mantenha a pasta do banco em armazenamento local do PC, fora de pastas
sincronizadas. O SQLite usa WAL e pode manter os arquivos -wal e -shm ao lado do
banco aberto.

Se a instalação estiver numa pasta sincronizada, use o procedimento abaixo.

1. Pare o relay para fechar a base e interromper as gravações. Guarde uma cópia
   de segurança da pasta atual, incluindo o banco e os arquivos auxiliares
   que ainda existirem após o encerramento.
2. Copie a pasta para o novo local e ajuste o launcher ou a variável DB.
   Se o túnel continuar no mesmo endereço e porta locais, preserve esse destino.
3. Inicie o relay e verifique /saude local e público. Confira a rede blokun-1,
   a verificação Argon2id da pool, a altura e a presença do histórico de
   partes e listas. Mantenha a cópia anterior até validar os dois endpoints.

Para uma migração com o processo ativo, use a API de backup do SQLite.
Faça o teste de restauração antes de usar a cópia em produção.
