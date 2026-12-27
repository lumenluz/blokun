# Protocolo Blokun · rede oficial blokun-1

Os parâmetros da rede oficial estão em [src/core/params.js](../src/core/params.js).
A rede de teste do projeto usa o identificador blokun-teste-3 e o prefixo tblk1.

## Rede, emissão e maturação

| Parâmetro | Rede oficial |
| --- | --- |
| Identificador | blokun-1 |
| Abertura | 11/12/2026 às 00h01 de Brasília (03h01 UTC) |
| Prefixo dos endereços | blk1 |
| Unidade | 1 BLUN equivale a 100.000.000 kostabs |
| Recompensa inicial | 50 BLUN por bloco a partir da altura 1 |
| Halving | A cada 210.000 blocos, com arredondamento para baixo em kostabs |
| Limite de oferta | 21.000.000 BLUN |
| Maturação da coinbase | O gasto exige diferença de pelo menos 100 alturas em relação ao bloco da recompensa |

O bloco gênese tem recompensa zero. A rede aceita blocos a partir da hora de
abertura configurada. O texto do gênese referencia o bloco 979.621 do Bitcoin.
[Bloco 979.621](https://mempool.space/block/00000000000000000001c47fda8af7f5c265f0f69e371d86d8131c372e4d23d3)

## Blocos e prova de trabalho

- O cabeçalho tem 81 bytes. Contém versão, hash anterior, raiz de Merkle, horário,
  alvo compacto e nonce de 8 bytes.
- O hash do cabeçalho em SHA-256 identifica o bloco. A prova de trabalho usa
  Argon2id (RFC 9106), com 4 MiB de memória, uma iteração, um lane e sal
  blokun/pow/v1. O resultado de 32 bytes precisa ser menor ou igual ao alvo.
- O tamanho máximo do bloco é **256 KiB (262.144 bytes)**. O intervalo alvo é
  600 segundos. A dificuldade é ajustada pelo LWMA sobre 60 blocos.
- O horário deve superar a mediana dos 11 blocos anteriores e ficar no máximo
  duas horas à frente do relógio do verificador.
- A partir do bloco **2.200** (decisão de 24/12/2026), o horário também não pode ser menor que o do bloco anterior
  (igual pode), e o limite à frente do relógio cai para 30 minutos. A regra só fica mais estrita: os blocos novos
  continuam válidos para versões anteriores.
- Cada aparelho escolhe a cadeia válida com mais trabalho acumulado.
  Em empate, o verificador mantém a cadeia que recebeu primeiro.

Implementação em [block.js](../src/core/block.js) e [chain.js](../src/core/chain.js).

## Transações e assinaturas

- A cadeia usa UTXOs. Cada entrada referencia uma saída anterior por txid e
  índice. O valor de entrada cobre as saídas e a diferença é a taxa.
- A ordem dos pagamentos no bloco é escolha local de quem minera (`src/core/fila.js`): maior taxa por byte; no
  empate, moedas maiores e paradas há mais tempo. Não faz parte da validade do bloco.
- O txid é SHA-256 da transação codificada sem as assinaturas. O número de
  assinaturas de cada entrada integra essa codificação. Cada entrada assina o
  hash com domínio blokun/sighash/v1, o txid e o índice da entrada.
- W-OTS+ usa SHA-256, n = 32 bytes, w = 256, 34 cadeias e uma assinatura de
  1.120 bytes. Cada chave é de uso único.
- A saída grava valor u64, tipo u8 e endereço de 32 bytes. O tipo 1 usa uma
  assinatura W-OTS+. O tipo 2 exige duas assinaturas e vincula os respectivos
  endereços com o domínio blokun/addr2fa. Tipos desconhecidos são recusados.
- A forma textual é blk1 seguido de base32 do tipo, endereço e checksum de
  4 bytes. O checksum cobre também o prefixo da rede.

Implementação em [tx.js](../src/core/tx.js), [wots.js](../src/core/wots.js) e
[address.js](../src/core/address.js).

## Transporte e pool

Blocos e transações são distribuídos em eventos Nostr NIP-01, tipos 4747 e 4748,
com a etiqueta t definida como blokun-1. Isso permite que o aparelho consulte
vários relays. O aparelho valida os blocos e as assinaturas das transações
separadamente dos envelopes de transporte. Os envelopes Nostr usam Schnorr
secp256k1.

A [Pool Blokun](POOL.md) usa os tipos 4749 para partes e 4750 para listas de
endereços. A janela PPLNS usa 720 partes e a taxa da pool é de 2%. A coinbase
paga os endereços diretamente na cadeia. A maturação das recompensas segue
a mesma regra da mineração solo.

## Carteira

- A frase de recuperação tem 17 palavras proquint. São 16 palavras de
  16 bits que representam a semente de 256 bits e uma palavra de checksum
  de 16 bits. A chave-mestra é derivada com PBKDF2-SHA256 em 210.000 iterações.
- O PIN de seis dígitos deriva a chave de proteção local com PBKDF2-SHA256 em
  310.000 iterações. A carteira usa AES-GCM para cifrar a frase e a chave-mestra
  no aparelho.
- O arquivo de endereços do minerador contém os endereços públicos da carteira
  que o gerou. O minerador usa seus próprios dados para a publicação Nostr.

Implementação em [seed.js](../src/core/seed.js) e [keys.js](../src/core/keys.js).

## Próxima atualização: Endereço Raiz (contagem a partir do bloco 3.200)

Proposta de mudança de consenso para um endereço fixo que recebe milhares de pagamentos sem listas, mantendo
o uso único das chaves W-OTS+. **Ainda não vale na rede oficial.** Até a ativação por sinal dos mineradores, os nós
continuam recusando os tipos 3, 4 e 5 e as transações de versão 2 e 3. Especificação completa em
[ENDERECO-RAIZ.md](ENDERECO-RAIZ.md).
