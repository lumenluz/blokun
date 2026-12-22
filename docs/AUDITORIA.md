# Histórico de auditoria da Blokun

## Auditoria anterior à rede oficial, 10/12/2026

A revisão original cobriu o [repositório anterior](https://github.com/lumenluz/lumenluz.github.io) antes do gênese da Blokun. As situações abaixo se referem ao código atual.

| Achado histórico | Situação verificada |
| --- | --- |
| Argon2id escrito à mão divergia da implementação de referência | Substituído pela implementação vendorizada. O teste de PoW inclui o vetor Argon2id da RFC 9106. |
| Caução e confisco offline no consenso | Removidos antes do gênese da rede oficial. |
| Apenas três relays públicos de terceiros | A Blokun opera um relay próprio na Cloudflare, que confere cada bloco antes de guardar ([#28](https://github.com/lumenluz/blokun/pull/28)). Um segundo relay próprio funcionou em dezembro de 2026 e foi desligado. O nó permite escolher os próprios relays e publica um sinal de saúde com quórum. Uma reserva independente ainda falta, principalmente para a pool. |
| Fila de órfãos sem limite | A cadeia limita a fila por quantidade de blocos e por bytes. |
| Semente de 128 bits e parâmetros antigos de assinatura | A rede atual usa semente de 256 bits e W-OTS+ com endereços de 32 bytes. A implementação e os parâmetros do projeto ainda precisam de revisão externa independente. |
| PIN curto na carteira web | Continua sendo um controle local do dispositivo. A carteira nova do nó em rede pública nasce cifrada por padrão com senha própria. |
| Distribuição da página por terceiros | O build web publica seu SHA-256. A versão do nó também tem verificação de proveniência. |
| CSP ampla | O build atual publica uma CSP vinculada ao script entregue e aos destinos de conexão configurados. |

## Prontidão para listagem, 18–21/12/2026

| Controle | Estado e evidência |
| --- | --- |
| Idempotência e recuperação do saque | [#17](https://github.com/lumenluz/blokun/pull/17) e [#19](https://github.com/lumenluz/blokun/pull/19) vinculam a ordem aos dados e republicam o saque após reinício. |
| Um escritor por diário de custódia | [#18](https://github.com/lumenluz/blokun/pull/18) protege o mesmo diário em disco local. A troca de servidor continua exigindo preservar o diário e impedir que a instância antiga assine. |
| Oferta e escopo pós-quântico | [#20](https://github.com/lumenluz/blokun/pull/20) separa recompensas imaturas e explicita o escopo das assinaturas de transações. |
| Carteira cifrada, papéis no RPC e seleção da saída | [#21](https://github.com/lumenluz/blokun/pull/21) introduz a cifragem por padrão, as permissões separadas e a escolha estável da saída elegível após reorganização. |
| Sinal de saúde e quórum | [#22](https://github.com/lumenluz/blokun/pull/22) fornece `blokun_networkhealth`. Desde [#30](https://github.com/lumenluz/blokun/pull/30), a altura dos relays só conta com prova de trabalho. |
| Versão do nó | As [versões do blokund](https://github.com/lumenluz/blokun/releases) são publicadas com simulador, hashes, inventário e atestação do build. Veja [como verificar a versão](VERIFY-RELEASE.md). |
| Capacidade do arquivo | [#25](https://github.com/lumenluz/blokun/pull/25) publicou [medições de armazenamento](STORAGE-MEASUREMENTS.md) e corrigiu a espera do simulador por depósitos atrasados. O índice persistente continua pendente. |
| Assinador offline e restauração | [#31](https://github.com/lumenluz/blokun/pull/31) calcula a taxa no próprio assinador e só assina depois de reconciliar uma carteira restaurada. |
| Reinício e reorganização | [#32](https://github.com/lumenluz/blokun/pull/32) e [#33](https://github.com/lumenluz/blokun/pull/33) reduzem o tempo para reabrir e para trocar de ramo. |
| Relay principal | [#28](https://github.com/lumenluz/blokun/pull/28) confere prova de trabalho e encadeamento, isola a pool e limita consultas. |
| Proteção da `main` | Ativa desde 21/12: toda mudança passa por pull request e por dois testes obrigatórios. |

A avaliação técnica e o piloto isolado podem avançar. A liberação de fundos de clientes depende da homologação com a corretora, da disponibilidade dos relays sob carga e de revisão independente da criptografia. Consulte o [guia de integração](EXCHANGE-INTEGRATION.md) para a política operacional atual.
