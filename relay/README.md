# Blokun · relay

Relay público da rede Blokun em Cloudflare Workers + Durable Objects (SQLite).
O Worker usa `node build.mjs` na pasta `relay`. O Wrangler monta o pacote a
partir do entrypoint gerado e dos módulos importados.

Endereço: `wss://relay.blokun.org`

## Admissão e histórico

Os clientes continuam usando a mesma URL WebSocket, tipos Nostr e filtros.
O relay publicado confere o cabeçalho, a altura da coinbase, o pai, o ajuste de
dificuldade, a prova Argon2id e o compromisso com os identificadores das
transações. Os clientes continuam conferindo saldos, assinaturas e as demais
regras de consenso.

O índice de cabeçalhos é reconstruído em lotes no banco existente. Enquanto a
migração está em andamento, as consultas servem os blocos já conferidos. A
retenção é aplicada por altura a ramos fora da janela de 288 blocos, preservando
o histórico da cadeia de maior trabalho observada pelo relay e dos ramos que
ainda chegam à janela. O mesmo histórico preservado atende consumidores que
começam do zero. Em uma instalação vazia, sincronize pelo menos um relay com
histórico completo antes de atender clientes.

Na Cloudflare, as verificações Argon2id de blocos e de partes da pool usam
instâncias diferentes do Durable Object `RelayPow`. Cada caminho tem
orçamento próprio. O servidor Node limita o número de verificações nativas em
andamento para cada caminho. O espelho passa pela mesma admissão das conexões
diretas e só troca partes e listas da pool com os relays próprios ou endpoints
de loopback usados em teste. A origem encaminhada só é lida quando o socket
chega de um endereço listado em `TRUSTED_PROXY_IPS`.

## Teste e implantação

- `node --test relay/hardening.test.mjs` cobre a admissão de blocos públicos, a
  migração do histórico, a retenção, os orçamentos e a fronteira do proxy.
- `node relay/bench-isolation.mjs` mede leituras SQLite com a mesma carga
  Argon2id no processo de leitura e em um worker local. A medição local
  ajuda a avaliar o isolamento. A latência da Cloudflare precisa de um ensaio
  no ambiente de homologação.
- `npm test` cobre a compatibilidade dos clientes e a ponte entre relays.
  O CI também roda `node sim/relay-carga.mjs 1000`. Nesse ensaio isolado, os mil
  clientes usam o mesmo IP de loopback e o relay confere blocos reais sob a
  etiqueta de simulação. Os limites públicos por origem continuam em vigor.

Antes de aprovar a implantação, valide a migração em uma cópia do banco dos
relays. Compare a altura e a ponta por hash, confira consultas históricas com
um cliente do zero e teste publicação no app, no minerador e no blokund.
Verifique também os dois fluxos de relay com o outro endpoint desligado.

No Worker, a migração `v2` cria o objeto `RelayPow`. Garanta que o Workers
Builds esteja condicionado à autorização de produção antes de integrar o PR
se o projeto ainda publicar automaticamente a partir de `main`.

O servidor próprio é atualizado por commit aprovado. O instalador
`relay/install-release.sh <sha>` exige que a execução mais recente do CI
`pages.yml` na `main` tenha passado naquele SHA. Esse workflow inclui testes
do relay, do nó e do minerador. O instalador usa o lockfile com `npm ci`, confere que
Argon2id carrega e troca o apontador local da versão. Reinicie o serviço
somente após autorização da implantação. Para uma instalação anterior,
conserve uma cópia do SQLite e desabilite o cron antigo
`/etc/cron.daily/blokun-relay-update` ao migrar para o serviço com versão
fixada.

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

## Migração do arquivo existente

Na primeira partida com o índice, o arquivo antigo é reconferido em lotes. Enquanto isso, o relay **continua servindo
tudo o que já servia** e aceita bloco novo cujo pai esteja guardado (altura seguinte, prova de trabalho do cabeçalho e
alvo até 4× o do pai); a própria migração reconfere esse bloco por completo. Ao terminar, só o que passou é servido.

Ensaio de 21/12/2026 no `workerd` local (Miniflare), com o banco criado pela versão da main (`46c3f7d`) e 724 blocos
reais: nenhum bloco deixou de ser servido em 33 consultas durante a migração, o índice terminou com 724 de 724, e a
versão anterior aberta sobre o banco migrado serviu os 724. A primeira versão deste PR servia 0 blocos nesse intervalo.

A poda apaga ramos superados fora da janela de 288 blocos e não tem volta; a cadeia principal nunca é apagada.
Testes: `node --test relay/hardening.test.mjs relay/homologacao.test.mjs` (`SEMENTES=30` para a rodada longa).
