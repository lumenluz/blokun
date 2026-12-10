# Blokun

**Dinheiro pós-quântico, bloco a bloco.** Blockchain de prova de trabalho com assinaturas por hash (W-OTS+), que computador quântico não falsifica, e uma cadeia pública que cada aparelho confere inteira, sem confiar em servidor.

> **Rede pública de testes** (`blokun-teste-1`). As moedas daqui não têm valor e não passam para a rede oficial.

- App e explorador: **https://blokun.org**
- Moeda: **Blokun (BLUN)** · 1 BLUN = 100.000.000 **kostab** (homenagem ao criador, como o satoshi no Bitcoin)
- Endereços: `tblk1…` na rede de testes · `blk1…` na rede oficial

## Como funciona

| Parte | O que é |
| --- | --- |
| Assinatura | W-OTS+ sobre SHA-256: segurança baseada só em hash, resistente a computador quântico. Cada endereço assina uma vez; a carteira nunca reaproveita chave. |
| Consenso | Prova de trabalho, cadeia com mais trabalho acumulado, ajuste de dificuldade LWMA (bloco a cada 60 s na rede de testes). |
| Emissão | 50 BLUN por bloco, metade a cada 210.000 blocos, teto de 21 milhões. Sem pré-mineração: o bloco gênese não paga ninguém. |
| Rede | Blocos e transações viajam por relays públicos do protocolo Nostr. Nenhum relay é confiável: o aparelho confere cada bloco e cada assinatura. |
| Carteira | 9 palavras recuperam tudo. Chaves cifradas no aparelho com a senha; trava sozinha. |
| Transparência | Explorador público (blocos, transações, endereços, emissão, rede) em blokun.org/#explorador. |

## Conferir que o app não foi adulterado

Cada publicação imprime a impressão digital SHA-256 do app no registro do GitHub Actions e em `https://blokun.org/blokun.html.sha256`. Para conferir: baixe o código, rode `npm run build` e compare o `dist/blokun.html.sha256`.

## Rodar e testar

```bash
npm test          # consenso, carteira, senha, sincronização
npm run build     # gera dist/ (app de arquivo único + PWA)
npm run dev       # servidor local em http://localhost:5173
```

## O que ainda falta para a rede oficial

A rede oficial só nasce depois destas etapas (detalhes em [docs/AUDITORIA.md](docs/AUDITORIA.md)):

1. Regras finais do consenso: remover a caução offline herdada, Argon2id padrão auditado, W-OTS+ nível 5 (n=32) com endereços de 32 bytes, multiassinatura (2FA com segundo aparelho) e limites de memória.
2. Nós Blokun funcionando 24 horas, com relay e arquivo próprios.
3. Carteira com Argon2id na senha, biometria e 2FA.
4. Pelo menos 2 semanas de rede pública de testes e revisão independente.

"Mais seguro que o Bitcoin" vale hoje para a criptografia. Não vale para o poder de mineração, que no Bitcoin é de outra ordem de grandeza.

## Licença

MIT. Bibliotecas de terceiros em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
