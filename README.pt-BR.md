# Blokun

🇺🇸 [Read in English](README.md)

**Dinheiro pós-quântico, bloco a bloco.** Blokun é uma blockchain de prova de trabalho com assinaturas por hash (W-OTS+), que computador quântico não falsifica. A cadeia é pública e cada aparelho confere tudo sozinho, sem confiar em servidor.

> **A rede oficial `blokun-1` está no ar desde 11/12/2026, às 00:01 (Brasília).** Não houve pré-mineração: o bloco gênese não paga ninguém, e quem minerou primeiro foi quem chegou primeiro.

- **App, carteira e mineração no navegador:** https://blokun.org
- **Transparência (todos os blocos, transações e endereços):** https://blokun.org/#scan
- **Moeda:** Blokun (**BLUN**) · 1 BLUN = 100.000.000 **kostab**
- **Endereços:** começam com `blk1…`

## Bloco gênese

| | |
| --- | --- |
| Rede | `blokun-1` |
| Abertura | 11/12/2026 00:01 BRT (03:01 UTC) |
| Texto | `Blokun 11/12/2026 BTC#979621 1c47fda8af7f5c265f0f69e371d86d81` |
| Âncora no Bitcoin | bloco 979.621 (`00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3`), prova de que o gênese não foi criado antes dessa data |
| Hash do gênese | `06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428` |

## Como funciona

| Parte | O que é |
| --- | --- |
| Assinatura | **W-OTS+ nível 5** (n = 32, w = 256) sobre SHA-256: a segurança depende só de hash, o que a torna resistente a computador quântico. Cada assinatura tem 1.120 bytes. Cada endereço assina uma única vez, e a carteira nunca reaproveita chave. |
| Endereços | 32 bytes, com byte de tipo e checksum que inclui o prefixo da rede. Tipo 1 = W-OTS+. Tipo 2 = 2FA (gasto exige duas assinaturas), já aceito pelo consenso. |
| Prova de trabalho | **Argon2id** (RFC 9106), 4 MiB de memória por tentativa. Depende da banda de memória, o que tira a vantagem de chips especializados (ASIC). Placas de vídeo com memória rápida ainda têm vantagem sobre CPUs. |
| Consenso | Vale a cadeia com mais trabalho acumulado. A dificuldade se ajusta a cada bloco (LWMA, janela de 60 blocos), mirando 1 bloco a cada **10 minutos**. Blocos de até 256 KB. |
| Emissão | **50 BLUN por bloco**, que caem pela metade a cada **210.000 blocos**, com teto de **21 milhões**. A recompensa só pode ser gasta depois de 100 blocos (maturação). |
| Rede | Blocos e transações viajam por relays públicos do protocolo Nostr: `relay.blokun.org` e outros independentes. Nenhum relay é confiável, porque cada aparelho confere cada bloco, cada prova de trabalho e cada assinatura. |
| Carteira | Funciona no navegador ou como app na tela de início. **17 palavras** recuperam tudo. As chaves ficam cifradas no aparelho com PIN (AES-GCM) e a carteira trava sozinha. |

Especificação completa em [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Minerador da Pool Blokun para Windows

Na carteira do [site oficial](https://blokun.org), abra **Minerador do computador** e baixe
o ZIP com os 100 endereços públicos da sua carteira. Extraia o ZIP e abra **minerar-pool.cmd**.
O programa usa a CPU e o Node.js portátil incluído no pacote.

Os novos releases do minerador trazem o ZIP genérico e seu SHA-256 como
arquivos da própria versão. Uma tag `minerador-pool-v*` dispara a validação
no Windows e só publica os arquivos depois de passar. [Releases do Blokun](https://github.com/lumenluz/blokun/releases)

## Minerar

1. Abra **https://blokun.org** e crie uma carteira. Anote as 17 palavras **no papel**.
2. Toque no botão de mineração. O app usa vários núcleos do processador.
3. Deixe a aba aberta e visível. No celular, só funciona com o app aberto e a tela acesa: o sistema congela páginas em segundo plano.

Cada bloco paga a recompensa inteira para quem o achou. A chance é proporcional à força de cada um na rede.

## Conferir que o app não foi adulterado

Cada publicação imprime a impressão digital SHA-256 do app no registro do GitHub Actions e em `https://blokun.org/blokun.html.sha256`. Para conferir, baixe o código, rode `npm run build` e compare com `dist/blokun.html.sha256`.

## Rodar e testar

```bash
npm test          # consenso, prova de trabalho, carteira, sincronização
npm run build     # gera dist/ (app de arquivo único + PWA)
npm run dev       # servidor local em http://localhost:5173
```

## Corretoras e custódia

Dados públicos de oferta para CoinMarketCap, CoinGecko e corretoras (só o número, atualizados a cada 30 minutos a partir da cadeia): `https://blokun.org/api/circulating-supply.txt`, `total-supply.txt`, `max-supply.txt` e `supply.json`. Links diretos da Transparência: `https://blokun.org/#scan/tx/<txid>`, `#scan/bloco/<altura>`, `#scan/endereco/<endereço>`.

O `blokund` é um nó completo com JSON-RPC compatível com o Bitcoin Core, carteira de corretora feita para chaves pós-quânticas de uso único, assinador offline para carteira fria e imagem Docker. Guia de integração (inglês): [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md) · resumo em [node/README.md](node/README.md).

## Próximos passos

- Carteira com endereços 2FA (segundo aparelho) usando o tipo que o consenso já aceita.
- Programa de nó para servidor (24 horas, com API).
- Trocas atômicas BLUN ⇄ BTC, sem intermediário.
- **Revisão independente** do protocolo e do código. Ainda não houve auditoria externa.

"Mais seguro que o Bitcoin" vale para a criptografia, que já é pós-quântica. Não vale para o poder de mineração, que no Bitcoin é de outra ordem de grandeza.

## Licença

MIT. Bibliotecas de terceiros em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
