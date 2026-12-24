# Simulador de ponta a ponta

Três "aparelhos" (navegadores separados) usando o app de verdade e o mesmo código do relay da Cloudflare, tudo local:

1. A e B criam carteira com PIN.
2. A minera até ter saldo liberado; o relay guarda os blocos.
3. A paga B (assinado com PIN).
4. B abre sozinho a tela "Recebido".
5. O pagamento entra em bloco sem ninguém apertar a mineração (confirmação automática).
6. C, sem carteira, baixa a cadeia pelo relay e vê tudo na Transparência.

```sh
npm ci --prefix sim
npx --prefix sim playwright install chromium
npm run sim
```

## Portão de publicação

O [workflow do site](../.github/workflows/pages.yml) roda em PRs e na branch
principal. O deploy exige a aprovação do pacote web e da suíte de custódia
em regtest. Se uma etapa falhar, o GitHub Pages conserva a última
publicação bem-sucedida enquanto a correção passa novamente pela validação.

| Verificação | O que é medido | Como rodar na raiz |
| --- | --- | --- |
| Regressões de protocolo e carteira | Emissão, assinaturas, pagamentos, travamento, recuperação, reorganizações, relay e divisão da pool. | `npm test` após `npm ci --prefix relay` |
| Custódia e recuperação | Testes de saque no nó, repetição autorizada, divergência de dados, carteira de observação e recuperação após interrupção. | `node node/test/run.mjs` após `npm ci --prefix relay` |
| Carga e queda do relay | WebSockets reais em loopback. Após a perda do processo e a retomada com o mesmo SQLite, grupos com 0, 12 ou 24 blocos locais conferem as partes que faltam de um histórico de 60 blocos. Mede p95 e o pior tempo por onda. | `node sim/relay-carga.mjs 1000` |
| Cenários de escala | 180 combinações em 30 dias virtuais com até 2 bilhões de clientes modelados. Varia disponibilidade, duração de falhas, dispersão da reconexão e páginas acumuladas. Mede volume servido, fila limitada, recuperação e excesso. | `node sim/capacidade.mjs 60000` |
| Ativação do Endereço Raiz | Cinco aparelhos e dois nós, cada um num processo, na versão publicada e na nova, em dois relays locais. Passam pela contagem de sinais, pela espera e pela ativação, com a rede partida ao meio e relays fora do ar. Confere a ponta, cada saldo, cada coinbase e o total emitido. | `git worktree add --detach /tmp/antiga origin/main` e `node --no-warnings sim/rede-raiz/simular.mjs /tmp/antiga` (`COMPLETO=1` recupera também os ganhos da pool) |
| Pacote web | Chromium desktop e WebKit móvel. Cria carteira com PIN, confere 17 palavras e QR. O filtro também cria uma carteira na versão que está no ar e abre os mesmos dados na candidata com o PIN anterior, preservando as 17 palavras. Cada cenário reabre pelo cache com a origem indisponível. | `npm run build` e `node sim/pwa-release.mjs [pasta-da-versão-publicada]` após instalar Chromium e WebKit |

O GitHub usa somente os arquivos estáticos de `blokun.org` como ponto de
partida da atualização. As carteiras são fictícias e vivem em contextos
isolados de teste, servidos em loopback. O candidato precisa assumir o cache
da PWA e reabrir a carteira criada na versão publicada sem limpar dados do
navegador. Alterações de PIN e armazenamento também exigem testes próprios de
cópias antigas, falhas de gravação e pagamentos pendentes antes de publicar.

O teste WebSocket usa apenas a instância local criada pelo próprio script. No modelo, uma unidade de trabalho é uma consulta periódica ou uma página adicional de sincronização. Perdas e fila são registradas separadamente. O tempo de recuperação mede quando a fila volta a ficar vazia após a onda de reconexão. Consultas recusadas continuam no total de excesso. As quantidades modeladas representam pressão sobre uma capacidade assumida. A execução do GitHub salva os dois relatórios de carga como artefato.

No modelo de escala, cada cliente faz uma consulta a cada cinco minutos.
As duas quedas duram cinco minutos cada e a retomada é distribuída ao longo
de dez minutos. `60000` representa a hipótese de respostas por minuto do
serviço, com fila de até dez minutos dessa capacidade. As contagens são
calculadas por minuto e agregadas. Para inferir capacidade real de uma
infraestrutura, meça tráfego, latência e consumo em um ambiente equivalente.
O teste com WebSockets usa apenas 24 blocos do arquivo público e mede um relay
local. Navegadores, hardware, conexões e base de dados de produção exigem
medições próprias.

Para comparar versões, registre as duas ondas de carga sob as mesmas condições
de máquina, quantidade de clientes e tamanho do histórico. Em caso de falha,
corrija a etapa que falhou e repita a execução inteira antes de publicar.
