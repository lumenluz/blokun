# Pool Blokun — especificação (v0.3)

> **Pool pública em beta.** Este documento registra as regras em uso e o histórico de testes. Os itens planejados estão indicados ao longo do texto.

## Objetivo

Fazer quem minera com pouca força receber **com regularidade**, em vez de esperar dias por um bloco inteiro, sem:

- dono, servidor central ou custódia (ninguém guarda a moeda de ninguém);
- mudança nas regras da rede (o consenso do Blokun não muda nada);
- espaço para trapaça (tudo que a pool decide é conferível por qualquer participante).

O modelo segue a ideia da **P2Pool** (Bitcoin, 2011; Monero, 2021): uma cadeia paralela de "partes" (*shares*) que registra quem trabalhou, e cada bloco que a pool acha paga os participantes **direto na recompensa do bloco**.

## Decisões aprovadas (12/12/2026)

| Item | Decisão |
| --- | --- |
| Taxa da pool | **2%** de cada bloco achado pela pool, para o criador do projeto |
| Pagamento mínimo | **0,1 BLUN**; abaixo disso, sorteio proporcional |
| Janela PPLNS | **~6 horas** (720 partes) |
| Ritmo da cadeia de partes | **1 parte a cada 30 segundos** (somando a pool inteira) |


**Dados públicos.** `https://relay.blokun.org/pool.json` traz os totais da pool para listas de mineração: força e mineradores dos últimos 30 minutos, blocos das últimas 24 horas, taxa e mínimo, com as mesmas contas da Transparência. "Mineradores" são listas de endereços diferentes, não pessoas. A resposta vale 60 segundos e não mostra nenhum endereço.

**Quem achou cada bloco.** As partes saem do histórico do relay depois de alguns dias, mas a prova de quem achou cada bloco fica para sempre. Consulta: `kinds: [4752]`, `#t` com a rede e `#x` com os hashes, ou `#d` com a última altura lida (até 500 por página). O conteúdo é a meta da parte em base64. Quem lê confere: o SHA-256 da meta está na coinbase do bloco, depois de `BKP1`, e a meta cita a lista de endereços do minerador (`kind 4750`). Blocos achados antes desta versão só têm prova se a parte ainda estava no histórico. Ninguém publica no tipo 4752.

## Taxa da pool (2%)

A pool oficial cobra **2%** de cada bloco que ela acha. O valor vai para o criador do projeto, que mantém a rede, os relays e o software. A taxa é **pública**: aparece neste documento, no README, no site e na tela do minerador. Quem não quiser pagar pode minerar sozinho, sem taxa nenhuma. A pool é opcional.

- **Cálculo:** taxa = 2% do valor total do bloco (recompensa + taxas das transações), em kostab, arredondado para baixo. O restante é dividido entre os mineradores (ver "Divisão da recompensa").
- **Faz parte da regra 6:** a coinbase de toda parte precisa trazer a saída da taxa exatamente como calculada. Uma parte sem ela, ou com valor ou endereço diferente, é **inválida**. Ninguém consegue tirar a taxa sem sair da pool.
- **Endereços da taxa.** Cada chave de gasto do Blokun é de uso único (W-OTS+). O software da pool registra a lista pública inicial, suas continuações e a impressão digital de cada parte. O endereço da taxa é o primeiro da lista que ainda não recebeu uma saída de recompensa de pelo menos 0,1 BLUN até o bloco `prev`. Qualquer participante calcula o mesmo endereço. A preparação de novos lotes está no [procedimento de endereços do projeto](ENDERECOS-DO-PROJETO.md).
- **Rotação da lista.** A rotação por altura e o aviso de saldo de endereços ainda estão planejados. A nova lista precisa estar pronta antes de a atual se esgotar.

## Lista de endereços do minerador (v0.3)

Cada endereço do Blokun só gasta uma vez (W-OTS+). A janela de 6 horas paga as mesmas partes em **vários blocos seguidos**, então pagar sempre o mesmo endereço deixaria moedas travadas a partir do segundo pagamento. *(Defeito da v0.2, achado na integração; os testes conferiam a divisão, não o gasto depois.)*

- Cada minerador publica **uma vez** uma lista de até 255 endereços dele (evento Nostr kind 4750). A **raiz** da lista é o SHA-256 dos bytes dela.
- A parte não traz um endereço: traz a **raiz** da lista (dentro da meta, coberta pela prova de trabalho).
- Em cada bloco da pool, cada lista recebe no **primeiro endereço dela que ainda não recebeu nada** na cadeia principal até o bloco anterior. Assim, quem continua na janela recebe a cada bloco num endereço novo.
- **Regra 7 (nova):** a lista do autor precisa ter pelo menos um endereço livre. Lista com endereço da taxa é recusada.
- Se a lista de alguém acabar com peso ainda na janela, esse peso fica sem dono (auditoria C1). O minerador oficial publica uma lista nova quando sobram menos de 10 endereços livres, então isso não acontece com quem usa o software.
- Outra pessoa pode citar a lista de alguém numa parte dela: isso só **dá** dinheiro ao dono da lista, nunca tira.
- Testado: em 8 blocos seguidos, nenhum endereço recebeu duas vezes; e no simulador, centenas de blocos sem nenhum pagamento repetido.

## Por que não muda a rede

A recompensa de um bloco (coinbase) já aceita **até 255 saídas**. Um bloco achado pela pool é um bloco comum cuja coinbase paga várias pessoas. Os nós que não participam da pool veem só um bloco válido. Se a pool tiver um defeito, o pior caso é **dividir errado dentro da pool**. Ela não consegue criar moeda nem burlar a rede, porque cada bloco passa pelas mesmas verificações de sempre.

## Conceitos

- **Parte (share):** um cabeçalho de bloco do Blokun cuja prova de trabalho Argon2id atinge um alvo **mais fácil** que o da rede (o alvo da cadeia de partes). Toda parte é também uma candidata a bloco: se o hash atingir o alvo da rede, ela **é** um bloco de verdade e é publicada como tal.
- **Cadeia de partes:** cada parte aponta para a parte anterior. Ela tem regras próprias de validade, conferidas por cada participante.
- **Janela PPLNS:** as últimas **N** partes válidas da cadeia de partes. Quando a pool acha um bloco, a recompensa é dividida entre os endereços dessas N partes, na proporção do trabalho de cada uma.

## Estrutura de uma parte

Uma parte é publicada como:

```
cabeçalho do bloco candidato (81 bytes)
coinbase completa do bloco candidato
ramo de Merkle da coinbase (para conferir a raiz do cabeçalho sem as outras transações)
meta da parte:
  versão (1)
  hash da parte anterior (32)          ← zero na primeira parte
  altura na cadeia de partes (4)
  raiz da lista de endereços do autor (32)
  alvo da cadeia de partes (4, compacto)
  até 3 "tios" (partes válidas que ficaram de fora por atraso), por hash (32 cada)
```

A coinbase do candidato carrega, no campo `extra` (64 bytes), o compromisso com a meta:

```
"BKP1" (4) ‖ SHA-256(meta da parte) (32)
```

Assim a prova de trabalho cobre a meta: ninguém troca o endereço de pagamento de uma parte depois de minerada.

## Regras de validade de uma parte

Cada participante confere, para toda parte recebida:

1. **Prova de trabalho:** Argon2id do cabeçalho ≤ alvo da cadeia de partes indicado na meta.
2. **Alvo correto:** o alvo da meta é exatamente o que o ajuste da cadeia de partes exige (LWMA sobre as partes anteriores, com o mesmo formato do ajuste da rede).
3. **Compromisso:** o `extra` da coinbase é `"BKP1" ‖ SHA-256(meta)`.
4. **Cabeçalho coerente com a rede:** `prev` aponta para um bloco válido da cadeia principal com no máximo 2 blocos de atraso em relação à ponta; `bits` é o exigido pela rede para aquele `prev`; o horário respeita as regras da rede.
5. **Raiz de Merkle:** a raiz do cabeçalho confere com a coinbase mais o ramo informado.
6. **Coinbase determinística:** as saídas da coinbase são **exatamente** a saída da taxa (2%) mais as que o algoritmo de divisão (abaixo) calcula a partir da janela que termina na parte anterior, mais a própria parte. Qualquer diferença invalida a parte. É isso que impede alguém de minerar "pela pool" pagando só a si mesmo.
7. **Lista com endereço livre:** a lista do autor tem pelo menos um endereço que nunca recebeu (ver "Lista de endereços do minerador").
8. **Tios:** no máximo 3; cada tio é uma parte válida, de altura até 3 abaixo, de um ramo irmão (a parte anterior dele está na linha), que não está na cadeia nem já foi citada como tio.

Observação: a soma das saídas da coinbase de uma parte não é comparada com as taxas das transações (a parte não carrega as outras transações). Se alguém inflar o total, o bloco é recusado pela rede comum, e a pessoa só perde a própria chance de bloco. A divisão continua proporcional.

## Divisão da recompensa (determinística)

Entrada: janela das últimas N partes (incluindo tios) e o valor a dividir = valor total do bloco (recompensa + taxas das transações) menos a taxa da pool (2%).

1. **Peso** de cada parte = trabalho do seu alvo (`2^256 / (alvo + 1)`). Tios entram com o mesmo peso, pagos ao endereço deles. Não há bônus em moeda para quem cita: o incentivo é que o trabalho dos tios citados soma no trabalho acumulado do ramo, e o ramo de mais trabalho é o que vale.
2. Soma o peso **por endereço**.
3. **Valor de cada endereço** = total × peso do endereço / peso total, em kostab, arredondado para baixo. O resto do arredondamento vai para o autor da parte que achou o bloco.
4. **Poeira:** endereços com menos que o mínimo de pagamento (aprovado: 0,1 BLUN) não recebem saída própria. A soma desses valores vira **um sorteio**: um único endereço entre eles leva o total, com chance proporcional ao valor de cada um. Na média, cada pequeno recebe exatamente o que lhe cabe, sem encher a cadeia de moedinhas que custariam uma assinatura de 1.120 bytes cada para gastar. A semente do sorteio é `SHA-256("blokun/pool/sorteio/v1" ‖ bloco anterior da rede ‖ parte anterior)`. Ela precisa estar fixa **antes** de minerar, porque a coinbase (com o vencedor) entra no cabeçalho minerado. Nenhum minerador escolhe esses dois valores: o bloco anterior vem da rede, e a parte anterior vem da cadeia de partes. *(Correção da v0.2: a v0.1 usava o hash do bloco achado, que só existe depois de minerar e portanto não podia decidir a coinbase.)*
   - **Regra 2, a partir do bloco 1.750 da rede.** Quando a soma dos pequenos não chega a 0,1 BLUN, ela também é sorteada, em vez de ficar sem dono. Com chance `soma ÷ 0,1`, um deles leva 0,1 BLUN e a taxa da pool completa a diferença; senão, a soma entra na taxa. Na média, cada pequeno recebe o que lhe cabe e a taxa continua em 2%. Todo pagamento segue valendo pelo menos 0,1 BLUN, então a proteção C1 não muda. Se a taxa não puder completar e continuar acima de 0,1 BLUN (recompensas bem menores, no futuro), a soma vai para a taxa.
   - Quem não atualizar até essa altura se separa do grupo na primeira divisão diferente: continua achando blocos válidos na rede, mas sem dividir com a pool, até atualizar. A regra e a altura ficam em `src/pool/regra.js`; o site avisa quem baixou o minerador antes dela, e o minerador novo consulta `version.json` para avisar nas próximas mudanças.
5. **Limite de 255 saídas:** uma saída é da taxa da pool. Se ainda sobrarem mais de 253 endereços acima do mínimo, os menores entram no sorteio da poeira até caber.
6. Ordem das saídas: primeiro a taxa da pool; depois os mineradores por endereço, em ordem crescente de bytes, para que todos calculem a mesma coinbase.

## Ajuste da cadeia de partes

- Alvo: **1 parte a cada 30 segundos** para a pool inteira (aprovado). Um minerador acha partes na proporção da força dele dentro da pool. Exemplo: numa pool com 50 kH/s no total, um minerador de 300 H/s acha uma parte a cada ~83 minutos, em média. Se a pool crescer muito, as partes de quem é pequeno ficam mais espaçadas; nesse caso, uma segunda cadeia de partes mais fácil ("pool mini", como na P2Pool do Monero) pode ser criada depois.
- Janela PPLNS: **N = 720 partes** (~6 horas, aprovado). Quem minera em pedaços do dia continua recebendo por algumas horas depois de parar.
- Ajuste LWMA com janela de 60 partes, igual ao da rede.
- **Primeira parte:** começa com alvo 10.000× mais fácil que o da rede, e o ajuste corrige em poucas partes até chegar a 1 parte a cada 30 s. *(Ajuste no lançamento do beta, antes da primeira parte existir: com 20× a primeira parte levaria cerca de 19 horas num navegador.)* *(Correção da v0.2, achada no simulador: começar no alvo mais fácil permitido gerava milhares de partes por segundo no lançamento, todas brigando entre si, e favorecia quem estivesse online no primeiro segundo.)*
- Alvo mínimo de parte: nunca mais fácil que 1/1.000.000 do alvo da rede. Isso limita o volume de partes falsas que um atacante consegue gerar.

## Transporte

- Partes viajam como eventos Nostr **kind 4749**, com tags `t` (rede), `x` (hash da parte) e `h` (altura na cadeia de partes).
- O relay da pool confere formato, assinatura do evento, limite por IP e **a prova de trabalho Argon2id da parte** e se o alvo dela é plausível, antes de guardar. *(Até 12/12 à noite isso estava escrito aqui mas não estava no código: achado C3 da auditoria do Gemini, corrigido.)*
- **Relay da pool.** Partes e listas vão para **wss://relay.blokun.org** (Cloudflare, plano pago), que confere o Argon2id de cada parte. Entre 12/12 e 21/12/2026 houve também um servidor próprio (`relay2.blokun.org`), desligado. Hoje a pool depende de um relay só: se ele parar, as partes esperam na fila de cada minerador, e a mineração sozinho continua pelos relays públicos. No ritmo alvo de uma parte a cada 30 segundos, são cerca de 2.880 partes por dia, além das listas e das consultas.

## Ataques considerados e defesas

| Ataque | Defesa |
| --- | --- |
| Parte com prova de trabalho falsa | Todo participante confere o Argon2id de cada parte. |
| Parte que paga só ao autor (coinbase "esperta") | Regra 6: a coinbase precisa ser exatamente a calculada. Senão, a parte é recusada. |
| Trocar o endereço de uma parte alheia | O endereço está na meta, e a meta está coberta pela prova de trabalho (regra 3). |
| Inundar a cadeia de partes com partes fáceis | O alvo é obrigatório (regra 2), há alvo mínimo e limite por IP no relay. |
| Reescrever a cadeia de partes | Vale a de mais trabalho acumulado. Reescrever custa refazer a prova de trabalho. |
| Mentir o horário para baixar o alvo | Mesmas regras de horário da rede, mais limite por bloco no ajuste. |
| Segurar um bloco achado (*block withholding*) | O atacante perde a própria parte do prêmio. Não há como impedir em nenhuma pool; o efeito é monitorado (blocos esperados × achados). |
| Minerar a pool em cima de bloco velho | Regra 4: `prev` com no máximo 2 blocos de atraso. |
| Reusar endereço já pago (quebraria a W-OTS+) | Regra 7: parte com endereço já pago é inválida. |
| Retirar ou desviar a taxa da pool | Regra 6: a saída da taxa, com valor e endereço exatos da lista publicada, é obrigatória. |
| Sorteio da poeira manipulado | Semente = bloco anterior da rede + parte anterior, fixa antes de minerar e fora do controle de quem minera. |
| Partes atrasadas perdidas por internet lenta | Tios (regra 8). |
| Partes recebidas fora de ordem, repetidas ou perdidas | Desempate fixo entre ramos de mesmo trabalho (menor hash) e espera por parte anterior ou tio que ainda não chegou. Testado: 900 partes embaralhadas, repetidas e com 20% de perdas levam todos à mesma ponta e à mesma coinbase. |
| Inundação de partes órfãs falsas | Fila de espera limitada a 6.000. |
| Isolar um participante (*eclipse*) | Validação local das partes contra a cadeia principal. A pool usa um relay próprio. A redundância está planejada. |

## Fases até o lançamento

1. **Especificação e modelo de ameaças** (este documento). Decisões aprovadas em 12/12/2026.
2. **Núcleo:** formato das partes, validação, ajuste da cadeia de partes, cálculo determinístico da coinbase, com testes unitários para cada regra.
3. **Simulador** (`sim/pool-simulador.mjs`, resultados em `sim/resultado-pool.json`): de 20 a 200 mineradores virtuais com forças diferentes, por milhares de blocos. Critério de justiça: o que cada um recebeu, comparado ao esperado pela força, dentro da margem estatística.
4. **Testes de caos e trapaça:** cada ataque da tabela é encenado no simulador e precisa ser recusado. Incluem relay caindo, relay mentindo, partes fora de ordem, internet lenta e mineradores entrando e saindo.
5. **Integração** no minerador nativo e no site, testada contra a cadeia real em modo de leitura (sem publicar partes).
6. **Lançamento público como beta** (decisão de 12/12/2026): sem pool de teste separada. A pool abre já com a taxa de 2% e o aviso "beta" escritos às claras. Os aparelhos do criador são os primeiros participantes, e cada bloco pago nos primeiros dias é conferido kostab por kostab.
7. **Correções:** qualquer bug é corrigido numa nova versão (o formato da parte tem número de versão). Pagamentos já gravados na cadeia não podem ser desfeitos; o risco fica restrito a quem minera na pool. A rede e quem minera sozinho não são afetados.

## Auditoria externa de 12/12/2026 (versão `39bbaf5`) e o que foi feito

| Achado | Situação |
| --- | --- |
| **Crítico:** aparelho novo baixava só 8 h de partes e podia minerar sem a cadeia completa (cadeia paralela) | **Corrigido.** O aparelho baixa as últimas ~1.600 partes; se o relay não tiver mais as antigas, parte de um **ponto de partida verificável** (zona de âncora: partes mais fundas que a janela + ajuste + folga entram só com prova de trabalho, estrutura e encadeamento; acima dela valem todas as regras). A mineração só libera depois disso. Testado: com só as últimas partes, em ordem ou embaralhadas, chega à mesma ponta e à mesma coinbase. |
| **Crítico:** recuperação pelas 17 palavras parava após 30 endereços sem moeda; as listas de 100 (minerador, taxa, pool) podiam ficar de fora | **Corrigido.** A busca atravessa 250 endereços seguidos sem moeda. Testado com moeda no endereço 180. A restauração ficou mais lenta (cerca de 50 s num computador). |
| Contador de partes subia antes da confirmação do relay; sem reenvio | **Corrigido.** A parte só conta como confirmada quando o relay responde; sem resposta, o aparelho reenvia. O card mostra "confirmadas pelo relay". |
| Lista da taxa esgota depois de 100 blocos da pool | Planejado: listas versionadas por altura, com as antigas preservadas. Prazo: antes do 80º bloco da pool. |
| Reorganização da rede pode fazer aparelhos discordarem sobre uma parte | Planejado: revalidar as partes afetadas quando a cadeia principal troca de ramo. |
| Viés possível no sorteio da poeira (quem escolhe os tios pode mexer no conjunto sorteado) | Planejado: tornar a escolha de tios obrigatória e determinística. O efeito máximo é sobre valores abaixo de 0,1 BLUN por bloco. |
| Relay único | Planejado: segundo relay próprio independente. |

## Auditoria externa (Gemini) de 12/12/2026 e o que foi feito

| Achado | Situação |
| --- | --- |
| **C1** Queimar endereços da taxa ou de um minerador com 1 kostab | **Corrigido.** Só conta como "já pago" uma saída de recompensa de bloco com pelo menos 0,1 BLUN; poeira abaixo de 0,1 BLUN não é sorteada; o peso de lista sem endereço livre fica sem dono (não vai para os outros, então esgotar a lista alheia não dá lucro). Testado. |
| **C2** Ponto de partida escolhido por quantidade de partes | **Corrigido.** Escolhido pelo trabalho acumulado. Testado com 400 partes falsas mais fundas. |
| **C3** Relay sem prova de trabalho; histórico empurrado por lixo; teto de 1.000 listas; paginação travando | **Corrigido.** Relay próprio confere Argon2id e a faixa de alvos. Listas e partes são consultadas em páginas. A revisão de transporte aplica até 1.600 partes inicialmente e, se faltar encadeamento, estende a leitura até 4.800. |
| **C4** Parte com horário adiantado aceita ao vivo e recusada depois | **Corrigido.** A regra 4 usa só dados fixos da parte (até 2 h depois do bloco que ela aponta; bloco não mais velho que o da parte anterior). Testado: ao vivo e depois decidem igual. |
| **A1** Listas depois das partes; limite de 50 por fila | **Corrigido.** Listas primeiro, depois partes, mensagens em ordem; só o limite geral. Testado com aparelho que entra depois. |
| **A2** Parte com recompensa de 1 kostab (zera a taxa e queima o bloco) | **Corrigido.** Recompensa declarada ≥ recompensa do bloco. Testado. |
| **A3** Bloco real descartado se a parte fosse recusada | **Corrigido.** O bloco vai para a rede antes de tudo. |
| **A4** Incentivo de tios (sem bônus para quem cita) | Planejado para a v0.4: penalidade e bônus como na P2Pool do Monero, escolha de tios determinística. |
| Recuperação pelas palavras (teto de 4.000, listas vazias seguidas) | Planejado para a v0.4: faixa de derivação própria para a pool e busca sem teto fixo. |
