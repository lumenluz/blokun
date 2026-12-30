[![Blokun: dinheiro pós-quântico que você minera hoje](docs/imagens/capa.png)](https://blokun.org)

<sub>À direita: a tela pública de Transparência, fotografada em 27/12/2026.</sub>

# Blokun (BLUN)

**Dinheiro pós-quântico com prova de trabalho. Sem pré-mineração, sem venda de moedas, sem curva elíptica protegendo o que é seu.**

[![Criar carteira](https://img.shields.io/badge/Criar_carteira-e5a92f?style=for-the-badge)](https://blokun.org) [![Começar a minerar](https://img.shields.io/badge/Come%C3%A7ar_a_minerar-2a2d36?style=for-the-badge)](#comece-a-minerar) [![Ver a rede](https://img.shields.io/badge/Ver_a_rede-2a2d36?style=for-the-badge)](https://blokun.org/#scan) [![Listar o BLUN](https://img.shields.io/badge/Listar_o_BLUN-2a2d36?style=for-the-badge)](#para-corretoras-e-equipes-de-listagem)

[![Site e testes](https://github.com/lumenluz/blokun/actions/workflows/pages.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/pages.yml)
[![Nó blokund](https://github.com/lumenluz/blokun/actions/workflows/blokund.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/blokund.yml)
[![Dados de oferta](https://github.com/lumenluz/blokun/actions/workflows/supply.yml/badge.svg)](https://github.com/lumenluz/blokun/actions/workflows/supply.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-c9a45c.svg)](LICENSE)

🇧🇷 Português · 🇺🇸 [English](README.md) · [Telegram](https://t.me/blokunorg) · [X](https://x.com/blokunorg)

## Por que a Blokun

A maioria das moedas de hoje é protegida por assinaturas de curva elíptica, do tipo que o algoritmo de Shor quebraria num computador quântico grande o bastante. Trocar isso depois exige convencer cada dono a mover as moedas. A Blokun assina com hashes desde o primeiro bloco.

- **Suas moedas dependem do SHA-256.** Cada transferência leva uma assinatura W-OTS+. Não há curva de chave pública para atacar.
- **Ninguém começou na sua frente.** O bloco gênese não paga ninguém e está preso a um bloco do Bitcoin, então não poderia ter sido preparado antes. Todo BLUN que existe foi minerado.
- **Minere com o que você tem.** Uma aba do navegador, um PC ou uma placa NVIDIA. O Argon2id usa 4 MiB por tentativa, então as máquinas SHA-256 do Bitcoin não funcionam aqui.
- **Uma pool que nunca segura suas moedas.** Cada bloco da pool paga os mineradores direto. A taxa de 2% é pública, e minerar sozinho não tem taxa.
- **Você não precisa confiar em nós.** Seu aparelho confere cada bloco, cada assinatura e cada moeda emitida.

A rede oficial `blokun-1` está no ar desde 11/12/2026, às 00:01 (Brasília).

## Comece a minerar

1. Abra **[blokun.org](https://blokun.org)** e crie uma carteira. O botão de idioma fica no alto.
2. Anote as 17 palavras **no papel**. Só elas recuperam a carteira.
3. Toque em minerar. O navegador entra na pool oficial por padrão.

**Tem placa NVIDIA?** Use o minerador do computador. Ele é muito mais rápido que o navegador. **Não tem placa?** A carteira dá um comando de uma linha para um servidor alugado; ele leva só endereços públicos, nunca as suas palavras.

### Todas as formas de usar

- **Carteira e mineração:** abra **https://blokun.org**, crie uma carteira e anote as 17 palavras **no papel**. A mineração roda no navegador e, por padrão, pela pool oficial, para os mineradores menores receberem com regularidade. Deixe a aba aberta e visível; no celular, o sistema pausa páginas em segundo plano.
- **Pool oficial:** sem custódia; cada bloco da pool paga os mineradores direto na coinbase. A taxa é de **2%** de cada bloco da pool, pública e opcional: dá para minerar sozinho sem taxa. Regras: [docs/POOL.md](docs/POOL.md).
- **Minerador para Windows:** na carteira, abra **Minerador do computador** e baixe o ZIP com os 2.000 endereços públicos da sua carteira. Extraia e abra `minerar-pool.cmd` (processador) ou `minerar-gpu.cmd` (placa NVIDIA).
- **Minerador na nuvem:** o mesmo menu dá um comando de uma linha para servidores Linux com placa NVIDIA. Ele confere a impressão digital do pacote e leva só endereços públicos, nunca as suas palavras ou chaves.
- **Transparência:** [blokun.org/#scan](https://blokun.org/#scan) mostra cada bloco, transação e endereço, gráficos da rede e o próximo halving, tudo conferido no seu aparelho. A cadeia inteira pode ser baixada em planilha (CSV) para a sua própria análise.

## Próxima atualização: Endereço Raiz (a contagem começa no bloco 3.200)

[![Um endereço, uma chave nova para cada moeda](docs/imagens/endereco-raiz.png)](docs/ENDERECO-RAIZ.md)

**Um endereço fixo, uma chave nova para cada moeda, e código aberto para qualquer um conferir.**

Hoje cada endereço da Blokun recebe uma vez, porque uma chave pós-quântica de uso único só pode assinar uma vez. O Endereço Raiz reúne muitas chaves de uso único numa árvore de Merkle, sob um só endereço. É a cadeia, e não a carteira, que dá a próxima chave livre a cada moeda que chega. Por isso, a carteira restaurada pelas 17 palavras não precisa lembrar quais chaves já usou.

- Um endereço comum tem 1.024 chaves: 512 para pagamentos e 512 para mineração.
- Endereços de hoje, 17 palavras, histórico, limite de 21 milhões e prova de trabalho não mudam.
- Os sinais contam a partir do bloco 3.200, em janelas de 144 blocos, cerca de um dia. Quando 130 blocos (90%) de uma janela sinalizarem, a atualização liga uma janela depois. Sem isso, nada muda.
- **Quem minera na pool:** baixe o minerador de novo, ou copie o comando novo da nuvem, antes do bloco 3.200. A partir dele, versões antigas ficam fora da divisão da pool. Vale também para quem baixou até 30/12: o prazo mudou, e o sinal também.
- **Quem roda nó próprio:** atualize antes da ativação. Um nó antigo recusa os blocos que usam endereços fixos e se separa da rede.

Especificação completa: [docs/ENDERECO-RAIZ.md](docs/ENDERECO-RAIZ.md) · Resumo em inglês, com custos e testes: [docs/ROOT-ADDRESS.md](docs/ROOT-ADDRESS.md)

## Participe

A rede é jovem e pequena, então um minerador independente a mais já faz diferença visível.

| Se você é | Pode |
| --- | --- |
| Minerador | [Começar a minerar](#comece-a-minerar) e, se já minera, [atualizar antes do bloco 3.200](#próxima-atualização-endereço-raiz-a-contagem-começa-no-bloco-3200) |
| Criptógrafo | Tentar quebrar o [Endereço Raiz](docs/ENDERECO-RAIZ.md) e o [código W-OTS+](src/core) |
| Desenvolvedor | Rodar o `blokund`, ler o [protocolo](docs/PROTOCOL.md), abrir uma [issue](https://github.com/lumenluz/blokun/issues) |
| Corretora ou site de dados | Usar o [guia de integração](docs/EXCHANGE-INTEGRATION.md). Listar o BLUN não precisa de autorização |
| Curioso | Acompanhar este repositório e dar uma estrela, para outras pessoas encontrarem |

## Em que ponto estamos

Preferimos que você leia isto aqui.

- **A mineração ainda é concentrada.** Cada bloco e cada recompensa são públicos na [Transparência](https://blokun.org/#scan) e podem ser baixados para você medir. Em 26/12/2026, a maior parte da força de mineração saiu e a rede esperou 5 h 39 min por um bloco.
- **Ainda não houve auditoria criptográfica profissional.** As notas internas estão em [docs/AUDITORIA.md](docs/AUDITORIA.md).
- **O BLUN não está listado em nenhuma corretora.** Qualquer "BLUN" à venda não é a Blokun. Nada aqui é oferta de investimento.

## Resumo

| | |
| --- | --- |
| Moeda | Blokun · símbolo **BLUN** · 8 casas (1 BLUN = 100.000.000 **kostab**) |
| Oferta | **21.000.000** no máximo · 50 BLUN por bloco · halving a cada 210.000 blocos |
| Distribuição | 100% mineração · sem pré-mineração, ICO, venda, reserva de equipe, investidores ou tesouraria |
| Assinaturas | **W-OTS+** nível 5 sobre SHA-256 (pós-quântica, chaves de uso único) |
| Prova de trabalho | **Argon2id**, 4 MiB por tentativa · dificuldade LWMA a cada bloco · alvo de 10 minutos |
| Endereços | começam com `blk1…` · cada endereço recebe uma vez |
| Dados ao vivo | [Transparência](https://blokun.org/#scan) · [oferta em circulação](https://blokun.org/api/circulating-supply.txt) · [supply.json](https://blokun.org/api/supply.json) |
| Código | Licença MIT · este repositório |

## Como funciona

| Parte | O que é |
| --- | --- |
| Assinaturas | **W-OTS+ nível 5** (n = 32, w = 256) sobre SHA-256. A segurança depende só de hash, o que a torna resistente a computador quântico. Cada assinatura tem 1.120 bytes. Cada endereço assina uma única vez, e a carteira nunca reusa chave. |
| Endereços | 32 bytes, com um byte de tipo e uma soma de verificação que cobre o prefixo da rede. Tipo 1 = W-OTS+. Tipo 2 = 2FA (gastar exige duas assinaturas), já aceito pelo consenso. |
| Prova de trabalho | **Argon2id** (RFC 9106), 4 MiB de memória por tentativa (t = 1, p = 1). A velocidade depende da banda de memória, o que impede chips especializados (ASICs) de dominar. Placas de vídeo com memória rápida ainda rendem mais que processadores: mais equipamento minera mais. |
| Consenso | Vence a cadeia com mais trabalho acumulado. A dificuldade se ajusta a cada bloco (LWMA, janela de 60 blocos), com alvo de um bloco a cada **10 minutos**. Blocos de até 256 KB. |
| Emissão | **50 BLUN por bloco**, caindo pela metade a cada **210.000 blocos**, até **21 milhões**. A recompensa pode ser gasta depois de 100 blocos (maturação). |
| Rede | Blocos e transações viajam por relays públicos Nostr: `relay.blokun.org` e outros independentes. Nenhum relay é confiável por si só, porque cada aparelho confere cada bloco, cada prova de trabalho e cada assinatura. |
| Carteira | Roda no navegador ou como app na tela inicial. **17 palavras** recuperam tudo. As chaves ficam cifradas no aparelho com PIN (AES-GCM), e a carteira se tranca sozinha. |

Especificação completa em [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Para corretoras e equipes de listagem

Tudo o que uma corretora, custodiante ou site de dados precisa para integrar e listar o BLUN, sem custo. **O Blokun nunca cobra para listar e nunca trabalha com intermediários de listagem.**

| O quê | Onde |
| --- | --- |
| **Guia de integração** (comece por aqui, em inglês) | [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md) |
| Nó completo com JSON-RPC compatível com o Bitcoin Core (`blokund`) | [node/](node) · Docker: [node/Dockerfile](node/Dockerfile) · resumo: [node/README.md](node/README.md) |
| Especificação do protocolo | [docs/PROTOCOL.md](docs/PROTOCOL.md) |
| Dados de oferta (só o número, atualizados a cada 30 min a partir da cadeia) | [`/api/circulating-supply.txt`](https://blokun.org/api/circulating-supply.txt) · [`/api/total-supply.txt`](https://blokun.org/api/total-supply.txt) · [`/api/max-supply.txt`](https://blokun.org/api/max-supply.txt) · [`/api/supply.json`](https://blokun.org/api/supply.json) |
| Transparência, com links diretos | `https://blokun.org/#scan/tx/<txid>` · `#scan/bloco/<altura ou hash>` · `#scan/endereco/<endereço>` |
| Hash do gênese (rede `blokun-1`) | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |
| Contato | blokunkostab@gmail.com · [X @blokunorg](https://x.com/blokunorg) · [GitHub issues](https://github.com/lumenluz/blokun/issues) |

**A integração em resumo**

1. Rode o `blokund` (Node.js 22, sem dependências, ou Docker). Ele fala o mesmo JSON-RPC do Bitcoin Core (`getnewaddress`, `listsinceblock`, `sendmany`, `getbalances`…), então as ferramentas de moedas UTXO mudam pouco.
2. **Mostre um endereço de depósito novo depois de cada depósito creditado.** Os endereços do Blokun são chaves pós-quânticas de uso único: o nó nunca entrega um endereço já usado, separa para revisão manual um segundo pagamento ao mesmo endereço e recusa saques para endereços usados.
3. Credite depósitos com **pelo menos 60 confirmações** enquanto a rede é jovem e acompanhe `getchaintips`.
4. Teste antes numa cadeia local `regtest`: o repositório traz testes de integração, testes de queda e um simulador do back-office de uma corretora.

Cada ponto está explicado, com comandos, no [guia de integração](docs/EXCHANGE-INTEGRATION.md).

## Bloco gênese

| | |
| --- | --- |
| Rede | `blokun-1` |
| Abertura | 11/12/2026, 00:01 (Brasília) · 03:01 UTC |
| Texto | `Blokun 11/12/2026 BTC#979621 1c47fda8af7f5c265f0f69e371d86d81` |
| Âncora no Bitcoin | bloco 979.621 (`00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3`), prova de que o gênese não foi criado antes dessa data |
| Hash do gênese | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |

## Conferir que o app não foi adulterado

Cada publicação imprime a impressão digital SHA-256 do app no registro do GitHub Actions e em `https://blokun.org/blokun.html.sha256`. Para conferir, baixe o código, rode `npm run build` e compare com `dist/blokun.html.sha256`.

## Rodar e testar

```bash
npm test                 # consenso, prova de trabalho, carteira, sincronização, pool
npm run build            # gera dist/ (app de arquivo único + PWA)
npm run dev              # servidor local em http://localhost:5173
node node/test/run.mjs   # blokund: testes de unidade, integração e queda
```

| Pasta | Conteúdo |
| --- | --- |
| `src/` | Consenso, carteira e o app web |
| `node/` | Nó completo `blokund`, linha de comando, assinador offline, testes e simuladores de corretora |
| `relay/` | O relay Nostr do Blokun |
| `docs/` | Protocolo, integração para corretoras, pool e notas de auditoria |
| `tools/` | Rotinas de dados públicos (oferta) e diagnóstico |

## Situação e próximos passos

**Feito:** rede principal; carteira e mineração no navegador; pool oficial sem custódia; minerador da pool para Windows e Linux, com placa NVIDIA; Transparência com links diretos, gráficos e distribuição; nó `blokund` para corretoras; dados públicos de oferta; interface em português, inglês, espanhol e chinês.

**Próximos:**

- O [Endereço Raiz](#próxima-atualização-endereço-raiz-a-contagem-começa-no-bloco-3200): um endereço fixo que recebe muitos pagamentos, com uma chave nova para cada moeda.
- Carteira com endereços 2FA (segundo aparelho), usando o tipo que o consenso já aceita.
- Trocas atômicas BLUN ⇄ BTC, sem intermediário.
- Mais idiomas na interface.
- **Revisão independente** do protocolo e do código. Ainda não houve auditoria externa; as notas da auditoria interna estão em [docs/AUDITORIA.md](docs/AUDITORIA.md).

"Mais seguro que o Bitcoin" vale para a criptografia, que já é pós-quântica. Não vale para o poder de mineração, que no Bitcoin é de outra ordem de grandeza; cada bloco e cada recompensa da Blokun são públicos na Transparência, para qualquer um medir.

A proteção pós-quântica vale para as assinaturas que movem moedas. O transporte pelos relays Nostr (assinaturas Schnorr) e o HTTPS do site usam criptografia clássica. Um ataque a essas camadas poderia atrasar ou esconder dados, ou tentar entregar um app adulterado; não consegue falsificar uma transferência, porque cada carteira confere cada assinatura. Cada versão publicada do app tem uma impressão digital SHA-256 para conferir. O Blokun usa parâmetros próprios de W-OTS+, da mesma família de construção do XMSS (RFC 8391) e do SLH-DSA (NIST FIPS 205); eles ainda não passaram por auditoria criptográfica externa.

## Segurança

Achou uma falha? Escreva para blokunkostab@gmail.com antes de divulgar publicamente. A equipe nunca chama no privado primeiro, nunca vende moedas e nunca pede as suas 17 palavras.

## Licença

MIT. Bibliotecas de terceiros em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
