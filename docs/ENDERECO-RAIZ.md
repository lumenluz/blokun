# Endereço Raiz · especificação (aguardando o sinal dos mineradores)

> Ainda não vale. O código já faz parte do programa, a contagem do sinal começa no bloco **3.200** da rede oficial, e a
> regra só liga com 90% dos blocos (seção 9). Summary in English: [ROOT-ADDRESS.md](ROOT-ADDRESS.md).

**Estado:** proposta de mudança de consenso. Nada aqui vale na rede oficial antes da ativação descrita na
seção 9. Até lá, os nós continuam recusando os tipos 3, 4 e 5 e as transações de versão 2 e 3, como hoje.

**Objetivo:** um endereço fixo de 32 bytes que recebe milhares de pagamentos sem listas e sem dinheiro preso,
mantendo a segurança de uso único do W-OTS+. A cadeia, e não a carteira, escolhe qual chave de uso único protege
cada moeda, pela ordem dos blocos.

**O que não muda:** as moedas e endereços dos tipos 1 e 2, a emissão, a prova de trabalho, o tamanho do bloco,
o intervalo de 600 segundos e o histórico. Todo bloco válido hoje continua válido.

Modelo e testes: laboratório "Endereço Raiz" v4 (22/12/2026), com o W-OTS+ deste repositório, 39 mutações
pegas de 39. Os vetores de teste em bytes saem do código real e entram neste documento junto com ele.

## 1. Tipos de endereço

| Tipo | Nome | Níveis (h) | Chaves | Fila comum | Fila da coinbase |
| --- | --- | --- | --- | --- | --- |
| 3 | Raiz 1.024 | 10 | 1.024 | 0 a 511 | 512 a 1.023 |
| 4 | Raiz 4.096 | 12 | 4.096 | 0 a 2.047 | 2.048 a 4.095 |
| 5 | Raiz 65.536 | 16 | 65.536 | 0 a 32.767 | 32.768 a 65.535 |

O tipo define o tamanho, então a saída continua com o formato de hoje: valor u64, tipo u8 e endereço de 32 bytes.
O texto `blk1…` também não muda, porque já leva o tipo e o checksum cobre o tipo.

## 2. A árvore de chaves

Todas as funções usam SHA-256 com etiqueta: `H(e, …) = SHA-256(e ‖ …)`, como `taggedHash` em `src/core/hash.js`.

- **Chave-mestra da raiz:** `M = H("blokun/raiz/v1/mestre", semente, tipo u8, h u8, conta u32)`. A semente é a
  chave-mestra da carteira, derivada das 17 palavras. Tipo, tamanho e conta diferentes nunca compartilham chave.
- **Chave i:** o W-OTS+ de hoje (`wots.js`) com mestra `M` e índice `i`. O resultado é o endereço W-OTS+ `A_i`.
- **Folha:** `F_i = H("blokun/raiz/folha", i u32, A_i)`.
- **Nó interno:** `N = H("blokun/raiz/no", nível u8, posição u32, esquerdo, direito)`, em que nível é o do filho
  (0 nas folhas) e posição é o índice do nó criado, no nível de cima. Nível e posição evitam ataque a muitos alvos
  de uma vez, como no XMSS.
- **Endereço:** `R = H("blokun/raiz/v1", tipo u8, h u8, nó do topo)`.

**Multiprova:** sobe um nível de cada vez, das folhas ao topo, e em cada nível da esquerda para a direita. Se o irmão de um
nó não é conhecido, ele é o próximo nó do grupo.

**Assinatura W-OTS+** (igual à de hoje, 1.120 bytes): `semente pública(32) ‖ 34 elos de 32`. O dígito `c` é o byte `c` da
mensagem; os dois últimos são a soma `Σ(255 − byte)`, em 2 bytes. Cada elo sobe do dígito até 255 com
`SHA-256(0x01 ‖ semente pública ‖ c u8 ‖ passo u8 ‖ elo)`, e `A_i = H("blokun/addr", semente pública, 34 pontas)`. A semente
pública é `H("blokun/pubseed", M, i u32)` e o começo de cada elo é `H("blokun/sk", M, i u32, c u8)`.

A carteira gera as `2^h` chaves uma vez. Tempo medido num núcleo de servidor: cerca de 11 s para 1.024 chaves e
45 s para 4.096. Para 65.536, a estimativa é de 12 minutos.

## 3. Filas: a cadeia escolhe a chave

- Cada endereço de raiz tem duas filas, cada uma com um contador u32 que começa em 0.
- A **fila comum** recebe as saídas de transações comuns. A **fila da coinbase** recebe só as saídas da coinbase.
- Cada saída para uma raiz recebe a próxima chave da sua fila, na ordem dos blocos, das transações no bloco e
  das saídas na transação. Na fila comum, a chave é o contador. Na fila da coinbase, é `2^(h-1)` mais o contador.
- Fila cheia: a saída é inválida e o bloco inteiro também. Quem monta o bloco deixa a transação para depois.
- Uma coinbase paga cada endereço de raiz **no máximo uma vez**. Sem essa trava, quem minera um bloco poderia
  encher a fila da coinbase de outra pessoa de uma vez.
- O número da chave fica gravado na moeda (UTXO), 4 bytes.

## 4. Valores

- Toda saída para uma raiz tem valor maior que zero. As regras de valor dos tipos 1 e 2 não mudam.
- O mínimo por saída é regra dos nós (política), não do consenso: 0,01 BLUN no início, ajustável sem fork. Encher a
  fila comum de um endereço de 1.024 custa 5,12 BLUN, que ficam com o dono. Valor menor vai para endereço de uso único.

## 5. Maturidade

Uma moeda de raiz só pode ser gasta quando a altura do bloco que a gasta menos a altura do bloco que a criou for
**pelo menos 12**. Antes disso, a numeração das chaves ainda pode mudar numa reorganização. A regra de 100 blocos
da coinbase continua valendo para as moedas da coinbase.

## 6. Gastar uma moeda de raiz · transação versão 2

```
TX v2 = versão u8 (=2) | nEntradas u8 | entradas | nSaídas u8 | saídas | devolução | nGrupos u8 | grupos
entrada (tipo de entrada u8 no início):
  1 = simples  : txid(32) | índice u8 | assinatura (1.120)
  2 = 2FA      : txid(32) | índice u8 | assinatura A (1.120) | assinatura B (1.120)
  3 = raiz     : txid(32) | índice u8 | chave u32 | nNós u8 | nós (32 cada) | assinatura (1.120)
  4 = raiz, nós no grupo : txid(32) | índice u8 | chave u32 | assinatura (1.120)
grupo (multiprova) = tipo u8 | endereço(32) | nNós u16 | nós (32 cada)
saída = igual à versão 1
devolução = tipo u8 (0 = nenhuma, 1 ou 2) | endereço(32), se o tipo não for 0
```

- A **devolução** entra no txid, então toda assinatura a cobre. Para que serve: seção 7-A.

- **txid** = SHA-256 da transação sem assinaturas, nós e grupos. Quem não tem a chave consegue trocar caminho por
  multiprova, mas nunca muda o txid, os valores nem os destinos.
- **Mensagem assinada** de uma entrada de raiz:
  `H("blokun/sighash/raiz/v2", txid, índice da entrada u8, txid gasto, índice gasto u8, tipo u8, endereço, chave u32)`.
  As entradas 1 e 2 usam a mensagem de hoje.
- **Validade de uma entrada de raiz:**
  - a moeda gasta é de raiz e está madura;
  - a chave informada é a chave gravada na moeda;
  - a assinatura recupera `A_chave`;
  - o caminho leva `F_chave` até o endereço;
  - tipo 3: o caminho tem exatamente `h` nós de 32 bytes;
  - tipo 4: as entradas do mesmo endereço sobem juntas pelos nós do grupo, cada nó do grupo é usado exatamente
    uma vez, e o resultado é o endereço.
- Um grupo sem entrada é inválido. Entrada de tipo 3 e grupo para o mesmo endereço, na mesma transação, também.
- Uma moeda de raiz nunca sai por uma transação de versão 1.
- **Ordem da conferência:** a assinatura e o caminho só dependem da transação e das moedas gastas, então são
  conferidos antes de aplicar o bloco, em vários núcleos. Se a chave informada é a que a cadeia deu à moeda,
  confere-se depois, na ordem dos blocos, junto com as filas e a maturidade.
- Uma transação ocupa no máximo 65.535 bytes dentro do bloco (o tamanho é gravado em 2 bytes), como hoje.

## 7. Destravamento · transação versão 3

Serve para o caso raro de uma reorganização funda numerar uma moeda nova numa chave que já assinou outro gasto,
num ramo que saiu da cadeia. Serve também para a **moeda parada**: a chave dela já assinou um pagamento que nunca
mais vale, então não pode assinar outro.

```
TX v3 = versão u8 (=3) | txid da moeda(32) | índice u8 | chave u32 |
        prova: txid(32) | índice da entrada u8 | txid gasto(32) | índice gasto u8 | assinatura (1.120) | nNós u8 | nós |
               nCorpo u16 | corpo do pagamento antigo |
        nSaídas u8 (=1) | saída (valor u64, tipo u8, endereço 32)
```

- A transação diz qual moeda consome e qual cria. O txid leva as referências da prova (txid, índice, txid gasto e
  índice gasto), mas não a assinatura nem os nós (seção 7-C). Assim a fila de pagamentos, a carteira e
  a transparência tratam o destravamento como um pagamento comum.
- **Válida se:**
  - a moeda existe, é de raiz e está na chave informada;
  - a prova é uma assinatura válida dessa chave sobre a mensagem da seção 6;
  - se o outpoint da prova é **diferente** do da moeda, o corpo fica vazio;
  - se é o **da própria moeda**, o corpo é obrigatório: a transação antiga de versão 2, na forma do txid. O SHA-256
    dela é o txid da prova, a entrada indicada gasta esta moeda com esta chave, e o pagamento **morreu** no ponto do
    bloco em que o destravamento está. Ele morreu se:
    - outra entrada dele não existe mais, ou está em outra chave; ou
    - uma raiz de destino não tem mais lugar na fila comum para todas as saídas dele;
  - o caminho leva a chave até o endereço da moeda;
  - o tipo e o endereço da saída são os da moeda, e o valor é exatamente `valor − taxa`;
  - se a moeda veio da coinbase, já passou pela maturidade de 100 blocos. Sem isso, destravar seria um atalho para
    gastar a recompensa antes da hora. A maturidade de 12 blocos não é exigida para destravar.
- **Efeito:** a moeda é consumida, e a saída vira uma moeda nova na próxima chave da **mesma fila** de onde a
  moeda veio. Se essa fila está cheia, na próxima chave da outra metade da mesma raiz. Só o destravamento pode cruzar
  as filas. Com as duas cheias, é inválido. A maturidade recomeça.
- **Taxa:** `valor / 10.000`, arredondado para baixo, sem mínimo. É taxa de transação comum e fica com quem
  minera. Quem envia a prova não escolhe a taxa, então não consegue desviar valor.
- **Tamanho:** 1.269 + 32·h bytes, ou seja, 1.589 bytes numa raiz de 1.024, mais o corpo, quando houver.
- **Um pagamento que ainda vale não pode ser derrubado** por outra pessoa: as moedas de raiz dele existem, na chave
  certa. A exceção é um pagamento que mistura uma moeda de uso único que saiu da cadeia naquele momento. O prejuízo é
  a taxa de 0,01% e refazer o pagamento; o valor volta sempre para o mesmo endereço. A carteira evita misturar.
- **Quem monta o bloco** deixa para depois o destravamento cujo pagamento antigo depende de algo que está na fila:
  se esse pai entrasse antes no mesmo bloco, o bloco inteiro seria inválido.

## 7-A. Devolução · transação versão 4

Aprovada em 23/12/2026. Uma moeda de **uso único** que assinou um pagamento morto não pode assinar outro. A devolução a
leva ao endereço que o dono já tinha assinado naquele pagamento.

```
TX v4 = versão u8 (=4) | nEntradas u8 | posições (u8 cada) | nCorpo u16 | corpo do pagamento antigo |
        assinaturas (1.120 cada; duas por moeda 2FA) | nSaídas u8 (=1) | saída
forma do txid = tudo, menos as assinaturas
```

- As entradas são posições no corpo, em ordem crescente e sem repetir. As assinaturas são as do pagamento antigo:
  mensagem de hoje, com o txid dele e a posição da moeda nele. Ninguém assina nada novo.
- **Válida se**, no ponto do bloco em que está:
  - o corpo traz endereço de devolução;
  - o pagamento **morreu**, pela regra da seção 7;
  - vão juntas **todas** as moedas de uso único dele que ainda existem. Sem isso, qualquer um partiria a devolução em
    várias moedas no mesmo endereço de uso único, e só uma poderia ser gasta;
  - a saída vai para o endereço de devolução, com a soma menos 0,01% (`soma / 10.000`, para baixo, sem mínimo);
  - recompensa de mineração já passou pela maturidade dela.
- A moeda nova pode ser gasta na hora. Num pagamento misto, a parte de raiz volta pela seção 7, em qualquer ordem.
- Só tipos 1 e 2 servem de devolução: não têm fila, então ninguém os enche.
- **Custo:** 34 bytes a mais num pagamento de uma moeda (medido: 1.273 contra 1.239).
- Quem monta o bloco e a fila de pagamentos adiam a devolução se um pai do pagamento antigo ainda espera na fila.
- **Limites conhecidos:**
  - pagamento de versão 1, ou de versão 2 sem o campo, não tem devolução;
  - vale aqui a mesma exceção da seção 7: se uma moeda do pagamento saiu da cadeia ou ainda não confirmou, um minerador
    pode devolver as outras antes de ela voltar. O dono perde 0,01% e refaz o pagamento;
  - se depois disso a moeda que faltava voltar, uma segunda devolução cai no mesmo endereço de uso único. A chave dele
    só paga com uma das duas; a outra sai pela seção 7-B.

## 7-B. Segundo depósito · transação versão 5

Aprovada em 23/12/2026. Outra moeda que chega a um endereço de **uso único** cuja chave já assinou um pagamento. Ela vai
para o endereço de devolução que o dono assinou naquele pagamento, tenha ele entrado na cadeia ou não.

```
TX v5 = versão u8 (=5) | nEntradas u8 | (txid(32) | índice u8) cada | posição u8 | nCorpo u16 | corpo do pagamento |
        assinatura dele nessa posição (1.120; duas se 2FA) | nSaídas u8 (=1) | saída
forma do txid = tudo, menos as assinaturas
```

- **Válida se:**
  - as entradas vão em ordem crescente de referência, sem repetir, e são todas do mesmo endereço de uso único;
  - a assinatura do pagamento, na posição dada, é da chave desse endereço;
  - nenhuma entrada é moeda do próprio pagamento: essas só voltam pela seção 7-A, se ele morrer;
  - o pagamento traz devolução, e ela não é o mesmo endereço. Se fosse, a taxa poderia ser cobrada sem fim;
  - a saída vai para a devolução, com a soma menos 0,01% (`soma / 10.000`, para baixo, sem mínimo).
- Se a devolução receber mais de uma moeda, o dono gasta uma e as outras saem pela devolução do novo pagamento.
- **Tamanho medido:** 1.311 bytes para um depósito, 9.693 para 255.
- **Limites conhecidos:**
  - pagamento de versão 1, ou de versão 2 sem o campo, não tem devolução: o segundo depósito fica preso, como hoje;
  - quem tiver os bytes do pagamento pode enviar a recuperação no lugar do dono, inteira ou por partes. O valor só vai
    para a devolução; por partes, custa ao dono mais recuperações de 0,01%.

## 7-C. O que entra no txid

Tudo o que a cadeia confere contra o saldo entra no txid. De fora ficam só assinaturas e nós de raiz, que ou conferem ou
não, seja qual for o ponto da cadeia.

Até 24/12/2026 a prova das versões 3, 4 e 5 ficava de fora. O dono de uma chave podia assinar dois pagamentos, um morto e
um vivo, e espalhar uma cópia do bloco com a prova errada: mesmo hash, conteúdo inválido. Quem recebesse a cópia primeiro
marcava aquele hash como inválido e recusava o bloco verdadeiro, e a rede se dividia. É a mesma família da falha
CVE-2012-2459 do Bitcoin. Corrigido antes de existir em qualquer rede (`tests/raiz-prova-trocada.test.mjs`).

## 8. Estado dos nós

- **Por endereço de raiz:** dois contadores, 200 bytes na memória (medido com 20 milhões de raízes em 25/12/2026;
  `tests/filas-raiz.test.mjs`). 100 milhões de raízes dariam cerca de 20 GB; em disco, com chave de 33 bytes, uns 4,5 GB
  (conta). Uma raiz cheia nunca sai do estado, porque precisa continuar recusando saídas.
- **Sem teto na tabela:** um `Map` do JavaScript para em 16.777.216 itens. `src/core/filas-raiz.js` abre outra parte
  quando uma enche. Quem escrever outro nó também não pode ter limite de quantidade de raízes.
- **Por moeda de raiz:** mais 4 bytes no UTXO.
- **Conferência:** um caminho custa `h` hashes, contra cerca de 8.700 da assinatura. O custo de conferir um bloco
  praticamente não muda, e segue dividido entre núcleos pelo `verify-pool.js`.

## 9. Ativação por sinal dos mineradores

O cabeçalho não serve para sinalizar: os nós atuais recusam bloco com versão diferente de 1. O sinal vai no texto
livre da coinbase, que todos os nós já aceitam.

1. A partir da altura de início `S` (escolhida pelo Batista), a cadeia é dividida em janelas de 144 blocos,
   cerca de 1 dia. Até 30/12/2026 a proposta usava 1.008 blocos; a rede ainda é pequena, e o Batista encurtou o prazo.
2. Só contam os blocos do próprio ramo. Um bloco **sinaliza** quando o texto da coinbase contém `/raiz2/`. O `/raiz1/`,
   da versão de 26/12/2026, não conta: ela esperaria 1.008 blocos e ligaria a regra em outra altura.
3. Se pelo menos 130 blocos de uma janela sinalizarem (90%), a regra fica **travada**.
4. A regra fica **ativa** no primeiro bloco da janela seguinte à de trava. Isso dá mais 144 blocos para os
   atrasados atualizarem. No mínimo, a regra liga no bloco 3.488.
5. Sem prazo final: se o sinal não chegar a 90%, a regra simplesmente não liga, e nada muda.

Isso evita o risco principal da rede de hoje: se a maior parte da força continuar em código antigo, como o
BlunMiner na versão a8c50dc, os blocos com pagamentos para raízes seriam desfeitos pela cadeia mais longa.

## 10. Regras fora do consenso

- **Nós e quem monta blocos:**
  - recusam saídas abaixo de 0,01 BLUN (o destravamento é livre desse mínimo);
  - montam a coinbase primeiro;
  - adiam a transação ou o destravamento que estouraria alguma fila.
- **Pool:**
  - cada minerador informa uma raiz principal de 65.536 e uma de reserva, numa lista de 68 bytes:
    `02 02 05 principal(32) 05 reserva(32)`, com as duas diferentes. A parte continua trazendo só o SHA-256 da
    lista. Listas antigas valem na mesma janela;
  - a coinbase paga na principal e, se ela não tiver chave livre, na reserva, sem passar o peso para os outros. Só
    com as duas cheias o peso é dividido entre os demais, na mesma proporção. A fila da coinbase só gasta chave com
    pagamento de coinbase, no máximo uma vez por bloco, ou com destravamento de moeda que veio dela, então ninguém a
    enche com pagamentos comuns;
  - a carteira troca a principal quando metade da fila da coinbase foi usada, cerca de 114 dias recebendo em todo
    bloco;
  - a taxa de 2% vai para a primeira raiz da taxa com chave livre; sem nenhuma, para a lista da taxa de hoje;
  - quando as raízes de um minerador chegam perto do fim, ele volta para a lista de endereços de uso único e continua
    na pool. Se também não houver endereços, pausa e avisa, como hoje. Assim o autor de uma parte sempre tem onde
    receber, e o caso "ninguém pode receber" não acontece.
  - **regra 3** (`src/pool/regra.js`, sem data): a partir de uma altura escolhida pelo Batista, a coinbase da parte é
    `"BKP1" ‖ SHA-256(meta) ‖ "/raiz2/"` (43 bytes). Antes dela, 36 bytes, como hoje. Só o texto muda. Quem não
    atualizar até lá fica fora da divisão da pool até atualizar. O relay recusa a parte sem o sinal, com o mesmo
    número.
- **Minerador** (não guarda segredo; só lê o `enderecos.txt` da carteira):
  - cada raiz é uma linha `# raiz <endereço>`, na ordem de criação. Versões antigas leem como comentário e seguem com
    os endereços comuns;
  - a principal e a reserva da vez saem só da cadeia: primeiro as raízes com menos da metade usada, depois as metades
    que sobraram. Nada é guardado, então dois aparelhos com o mesmo arquivo escolhem igual e a versão antiga continua
    abrindo a pasta `dados`;
  - quem minera sozinho sinaliza com `Blokun /raiz2/`, só se os parâmetros da rede já trazem a proposta.
- **Carteira** (`src/core/keys.js`; só age com a proposta ativa):
  - raiz de 1.024 chaves; cria a seguinte quando metade da fila comum foi usada, e a antiga continua gastável;
  - guarda por raiz cerca de 1 KB de dados públicos e recalcula 32 chaves para assinar;
  - **criação da raiz** (`src/core/raiz-criar.js`): em workers, por galhos de 32 ou 64 chaves. Cada galho é calculado duas
    vezes, por motores diferentes, e só entra se os dois baterem. Um nó errado prenderia para sempre as moedas daquele
    trecho. Quem erra mais de 8 vezes não cria raiz nenhuma;
  - **raízes da pool:** duas de 65.536 com menos da metade da fila da coinbase usada. Só para quem minera, a partir da
    trava, uma janela antes de valer. O progresso vai para o aparelho a cada 10 segundos, com uma marca de conferência;
    se o app fechar, retoma. Medido em 23/12/2026: 7,7 minutos por raiz com 2 workers num Xeon de 2,1 GHz;
  - pagamento determinístico: o mesmo pedido dá sempre os mesmos bytes. Junta as moedas maduras da menor para a maior,
    empate pela referência. Se 40 moedas pequenas não bastam, começa pelas maiores;
  - usa um tipo de moeda só, sempre que basta: primeiro as de uso único, depois as de raiz, e só então misturadas. Se um
    pagamento nunca mais valer, as de raiz voltam pelo destravamento e as de uso único, pela devolução;
  - todo pagamento com moeda de uso único leva devolução. A chave dela sai da semente e do pagamento, como a do troco, com
    o nome `blokun/devolucao/v1`: as 17 palavras a acham na cadeia. Só repete a assinatura antiga, e só se o corpo
    guardado tiver exatamente o txid que a chave assinou;
  - num endereço de uso único com várias moedas, paga com a maior: 1 kostab mandado para lá não gasta a chave;
  - antes de assinar, recusa destino raiz cheio (contando a fila de pagamentos) e valor abaixo do mínimo dos nós;
  - moeda de raiz que já assinou nunca some do saldo: aparece como travada, se dá para destravar, ou aguardando, se o pagamento
    ainda pode entrar. Guarda o corpo (público) de cada gasto até 1.000 confirmações;
  - **troco num endereço de uso único, livre na hora.** A chave é
    `H("blokun/troco/v1/mestra", semente, código)`, com índice 0, em que o código é
    `H("blokun/troco/v1/pagamento", nº de entradas u8, outpoints, valor pago u64, tipo u8, endereço, valor do troco u64)`.
    O armazenamento guarda só o código, que é público;
  - nunca assina uma chave de raiz com outra mensagem e, para subir a taxa, usa uma transação filha;
  - antes de assinar, aprende com a cadeia, a fila e os ramos que saíram o que outro aparelho da mesma semente já
    assinou. Moeda que caiu numa chave já usada sai do saldo disponível e é destravada com a assinatura antiga;
  - recuperação pelas 17 palavras em etapas: moedas de uso único, raízes de 1.024 (conta 0, 1, 2… até uma que nunca
    recebeu), raízes de 65.536 se alguém na rede usa esse tipo, e por fim os trocos. Retoma de onde parou, e a tela
    avisa enquanto ainda procura;
  - recusa envio para o hash de uma raiz com o tipo errado (o checksum do endereço cobre o tipo).
- **Relay** (`relay/raiz.js`, `relay/block-index.js`):
  - aceita transações de versão 2 e 3, saídas para raízes e listas de raízes só nas redes cujos parâmetros trazem a
    proposta. Usa o mesmo leitor da rede. Nas outras, recusa tudo como antes;
  - um relay antigo recusa o primeiro bloco com raiz e para ali. Por isso o relay é atualizado **antes** de qualquer
    minerador sinalizar;
  - guarda as transações que gastaram raízes nos ramos que apaga, depois de 288 blocos. Consulta: `REQ` com
    `kinds: [4751]`, `#t` rede, `#m` marcas, `#k` números de chave e `#d` último item lido, 25 por página. O conteúdo é
    a transação inteira. A marca é o último nó do caminho ou, na multiprova, o endereço do grupo. O relay não assina
    nem confere: quem lê confere a assinatura W-OTS+. Ninguém publica no tipo 4751. O relay
    acrescenta um registro com `desde` = altura a partir da qual viu todos os ramos nascerem (mais de um dia parado, ou
    arquivo cheio, recomeça a contagem). A carteira só dá a chave como conferida se `desde` alcança a ativação: resposta
    vazia de quem não guarda o histórico não prova nada, e a consulta se repete, com aviso na tela. Até lá, a moeda de endereço
    fixo só é enviada se a pessoa escolher "Enviar mesmo assim" (no nó, `-spendunverified`); as outras seguem normais;
  - limite de 200 mil transações, as mais antigas saem. Encher de lixo custa a prova de trabalho de blocos perdidos, e
    não esconde a verdadeira, porque a carteira lê todas as páginas.
- **Carteira e relay:** antes de cada pagamento, a carteira pergunta pelas chaves das suas moedas de raiz. Só acredita
  em assinatura feita pela própria chave. Se o gasto era de outra moeda, trava e destrava (seção 7). Se era da mesma
  moeda, o pagamento original volta para a fila, porque a chave não pode assinar outro. Sem resposta do relay, segue e
  pergunta de novo no próximo.

## 11. Pendências antes da ativação

- [x] Matemática da raiz (`src/core/raiz.js`) e regras do consenso (`tx.js`, `chain.js`), desligadas em todas as redes
- [x] Carteira: receber, pagar, recuperar e destravar (`src/core/keys.js`), sem as telas
- [x] Pool: lista de raízes, índice de chaves e regra 3 sem data (`src/pool`)
- [x] Minerador: raízes no `enderecos.txt`, escolha pela cadeia, sinal de quem minera sozinho
- [x] Relay: pagamentos, blocos e listas com raiz, gastos de ramos apagados e regra 3 sem data

Código que falta:

- [x] Moeda de uso único presa quando o destino enche: devolução, versão 4 (`tests/raiz-devolucao.test.mjs`)
- [x] Segundo depósito num endereço de uso único cuja chave já assinou: versão 5 (`tests/raiz-segundo.test.mjs`)
- [x] Telas da carteira: endereço fixo, pagar para raiz, aviso "ainda procurando", moedas para recuperar, nos quatro
      idiomas (`src/ui/raizes.js`; teste em navegador: `sim/telas-raiz.mjs`)
- [x] Criar as raízes de 65.536 em segundo plano, com vários núcleos e retomada, e incluir no `enderecos.txt`, no ZIP e no
      comando da nuvem (`tests/raiz-criacao.test.mjs`, `sim/raiz-grande.mjs`)
- [x] Quem restaura as 17 palavras usa a carteira na hora; os ganhos da pool são procurados em segundo plano
      (`tests/raiz-espera.test.mjs`). Decidido em 24/12/2026. Medido com 2 motores (Xeon 2,1 GHz): saldo comum em 3 s,
      endereço fixo em 9 s; primeiro ganho da pool em 3,5 min, dois em 7 min; busca sem um segundo ganho termina em 10 min
- [x] Nó (`blokund`), carteira quente: lê as versões 2 a 5, saca para raiz, assina devolução, recupera moedas e acha as
      devoluções pelas 17 palavras (`node/test/raiz.test.mjs`)
- [x] Nó: endereço fixo de depósito por cliente (`node/test/deposits.test.mjs`). Decidido em 24/12/2026: até 1.000
      endereços seguidos sem depósito, 512 depósitos por endereço, endereço novo na metade e, acima do limite, um de uso
      único. A recuperação pelas 17 palavras procura exatamente esses 1.000. Medido: 11 s de um núcleo por endereço
- [x] Assinador frio (`blokun-signer`): cria endereços fixos fora da internet, paga para raiz, confere a devolução e gasta
      moedas de raiz. O nó sem chaves recupera moedas repetindo a assinatura que guardou (`node/test/cold.test.mjs`)
- [x] Explorador e transparência: endereço com o tipo certo, uso de cada raiz, versões 2 a 5 e contagem da ativação
      (`tests/scan-raiz.test.mjs`, `sim/telas-explorador.mjs`)
- [x] Textos nos quatro idiomas das telas que faltavam (minerador no app e explorador). As mensagens do programa minerador
      no computador continuam só em português, como hoje

Testes que faltam:

- [x] Exemplos em bytes (`docs/vetores/endereco-raiz.json`): versões 1 a 5, caminho, multiprova, devolução e lista da pool.
      `tools/conferir-vetores.py` refaz e confere tudo sem usar código da Blokun, só com SHA-256 e este documento
- [x] Carteira com a proposta desligada, operação por operação contra a versão publicada: mesmos bytes, saldo, histórico
      e carteira guardada, também depois de atualizar e de voltar (`sim/carteira-igual.mjs`)
- [x] Mineração, pagamentos e pool de ponta a ponta, iguais antes e depois (`sim/rede-raiz/simular.mjs`, 25/12/2026: 18
      etapas, 120 blocos, 6.000 BLUN criados e 6.000 nas contas)
- [x] Rede inteira simulada passando pela ativação, com a versão publicada e a nova juntas: dois relays, `blokund`
      dos dois lados, carteiras, mineração sozinha e pela pool. Inclui contagem que não alcança, rede partida na hora
      da ativação, relays fora do ar, quem atualiza antes e depois, e as 17 palavras (`sim/rede-raiz/simular.mjs`)
- [x] Falhas históricas de outras moedas refeitas contra a cadeia (`tests/ataques-historicos.test.mjs`): estouro de
      soma, moeda repetida, raiz de Merkle repetida, bloco copiado, número de pagamento trocado, recompensa antecipada
- [x] Rede simulada sob ataque: relay que mente, aparelho isolado e inundação de pagamentos, com o mesmo resultado da
      versão publicada. Maioria da mineração: a proposta não muda o risco, que é o mesmo de hoje
- [x] Capacidade: com blocos de 256 KB a cada 10 minutos, cabem 211 pagamentos simples por bloco no formato atual
      (1.239 bytes) e 167 saindo de uma raiz de 1.024 (1.565 bytes). Em lotes de 254 destinos, 5.334 por bloco. Tamanhos
      medidos em 23/12/2026; os totais por bloco são conta. A proposta não aumenta a capacidade
- [x] Escala (25/12/2026, 2 núcleos, 8 GB). Feito: 180 blocos cheios seguidos (956 mil pagamentos, 861 mil raízes), cada
      chave igual à de um modelo escrito à parte; 40 blocos cheios desfeitos e refeitos, mesmo resultado
      (`sim/raiz-escala.mjs`); 20 milhões de raízes na tabela; pool com 720 mineradores e 3.000 partes
      (`sim/raiz-escala-pool.mjs`): conferir uma parte leva 5,7 ms com duas raízes e 13,0 ms com 200 endereços de uso único.
      Estado em memória: a proposta acrescenta cerca de 9% ao que um bloco cheio já ocupa hoje. Relay com
      1.000 aparelhos ligando juntos: 95% prontos em até 2,2 s (publicado: 2,0 s; diferença dentro da variação do teste)
- [x] Entradas estragadas nos leitores de transação, bloco, lista, parte e meta (`tests/raiz-vetores.test.mjs`): erro limpo,
      ou lidas e escritas de um jeito só. Em 25/12/2026, 9,0 milhões de blocos reais estragados deram o mesmo resultado no
      código publicado e no novo com a proposta desligada
- [x] Tempo de criar raiz medido em celular (24/12/2026, 2 motores): iPhone 3,10 ms por chave, 6,8 min a raiz de 65.536;
      Android de 8 núcleos 8,98 ms, 19,6 min. A de 1.024: 6 s e 12 s
- [ ] Refazer a cadeia oficial inteira com o código novo: cada moeda e cada saldo iguais aos de hoje
      (igual do bloco 1 ao 1.883, em 23/12/2026, com `tools/resumo-cadeia.mjs`; repetir antes de cada publicação)

Decisões do Batista:

- [x] Moeda parada: recuperada pelo destravamento, com prova de que o pagamento antigo morreu (23/12/2026)
- [x] Destravamento com a fila cheia: usa a outra metade da mesma raiz (23/12/2026)
- [ ] Raízes da taxa (`TAXA_RAIZES`), geradas na carteira dele
- [ ] Altura de início `S`
- [ ] Altura da regra 3 da pool, junto com `REGRA_POOL = 3` e o aviso de atualização

Ordem de publicação, cada passo com aprovação:

1. Revisão pública da especificação e aviso ao autor do BlunMiner.
2. Relay.
3. Site, minerador e nó, com `S` marcado. Sinalizar começa aqui.
4. Regra 3 da pool.
5. 90% dos blocos em 144, uma janela de espera, e a proposta fica ativa.
