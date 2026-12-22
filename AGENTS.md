# Diretrizes de engenharia da Blokun

A Blokun é infraestrutura monetária global. Estas regras valem para qualquer pessoa ou IA que altere este repositório.

## Decisões sobre dinheiro são do Batista

Pergunte **antes de escrever o código** quando a mudança decidir qualquer uma destas coisas:

- quem recebe, quanto recebe ou quando recebe (pool, taxa, sorteio, arredondamento, mínimo, limite)
- descartar, reter, atrasar ou tornar impossível de gastar qualquer valor, mesmo 1 kostab
- taxa, prioridade ou recusa de pagamentos
- geração, reuso, recuperação ou limite de endereços e chaves
- regra que exija atualização de carteiras, mineradores ou nós

A pergunta diz, em português simples: o que muda, quem ganha, quem perde e quanto, com um exemplo em BLUN. "É por segurança" não dispensa a pergunta. Se a proteção custar dinheiro a alguém, mostre a alternativa que não custa.

Nenhum kostab é descartado por conveniência. Quando algo não puder ser pago, o valor fica com o dono ou a mudança para até haver decisão.

## Como mudar

- Preserve os fundos, as regras de consenso e a compatibilidade com carteiras, mineradores e nós existentes. Consenso muda só em proposta separada e com aprovação explícita.
- Trabalhe por pull request pequeno, um assunto por vez. Produção exige aprovação do Batista em cada um.
- Escreva primeiro o teste que falha e mostre a falha. Depois corrija.
- Ao mudar um número (lote, limite, prazo, janela), procure tudo que depende dele: recuperação pelas 17 palavras, tempo em celular, minerador, relay, testes e textos.
- Simule em escala os casos hipotéticos: versões misturadas, fila cheia, lista esgotada, queda no meio, ataque barato, aparelho lento.
- Confira totais: o que entra é igual ao que sai, e nada vai para endereço sem dono sem decisão registrada.
- Valide a atualização e a volta com dados de versões anteriores. Depois de publicar, confira na rede.
- Diga quais números são medições, simulações ou projeções. Se um teste falhou, foi pulado ou não rodou, escreva isso.

## No pull request

Todo PR que toque em `src/core`, `src/pool`, `miner`, `relay` ou na custódia do nó traz a seção **Decisões sobre dinheiro**: o que muda para quem, ou "Nenhuma". A checagem `Decisões sobre dinheiro` falha sem ela.
