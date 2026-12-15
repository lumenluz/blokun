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
principal. O deploy usa o mesmo pacote que passou pelos testes de lógica,
relay, ZIP e navegador. Se uma etapa falhar, o GitHub Pages conserva a última
publicação bem-sucedida enquanto a correção passa novamente pela validação.

| Verificação | O que é medido | Como rodar na raiz |
| --- | --- | --- |
| Regressões de protocolo e carteira | Emissão, assinaturas, pagamentos, travamento, recuperação, reorganizações, relay e divisão da pool. | `npm test` após `npm ci --prefix relay` |
| Carga e queda do relay | WebSockets reais no relay do projeto em loopback. Todos recebem o mesmo histórico. O processo é interrompido e o teste comprova a recuperação com a mesma base SQLite. O relatório inclui p95 e pior tempo em cada onda. | `node sim/relay-carga.mjs 1000` |
| Cenários de escala | 30 dias virtuais, de 1.000 a 1 bilhão de clientes modelados, com duas interrupções e ondas de reconexão. Mede demanda, fila e volume excedente sob a capacidade informada. | `node sim/capacidade.mjs 60000` |
| Pacote web | Chromium desktop e WebKit móvel. Cria carteira com PIN, confere 17 palavras e QR. O filtro também cria uma carteira na versão que está no ar e abre os mesmos dados na candidata com o PIN anterior, preservando as 17 palavras. Cada cenário reabre pelo cache com a origem indisponível. | `npm run build` e `node sim/pwa-release.mjs [pasta-da-versão-publicada]` após instalar Chromium e WebKit |

O GitHub usa somente os arquivos estáticos de `blokun.org` como ponto de
partida da atualização. As carteiras são fictícias e vivem em contextos
isolados de teste, servidos em loopback. O candidato precisa assumir o cache
da PWA e reabrir a carteira criada na versão publicada sem limpar dados do
navegador. Alterações de PIN e armazenamento também exigem testes próprios de
cópias antigas, falhas de gravação e pagamentos pendentes antes de publicar.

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
