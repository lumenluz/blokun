# Marcos da rede Blokun

Registro público dos marcos da rede oficial `blokun-1`. Cada número aqui pode ser conferido por qualquer um na [Transparência](https://blokun.org/#scan) ou no próprio aparelho, que confere cada bloco sozinho.

Horários em Brasília (UTC−3).

| Data | Marco |
| --- | --- |
| 11/12/2026 00:01 | **Rede oficial aberta.** Mineração travada em todos os aparelhos até a hora marcada e liberada sozinha. Sem pré-mineração e sem taxa de desenvolvedor. O bloco gênese (`06ce3a1d…25428`) embute o bloco 979.621 do Bitcoin, para ninguém poder minerar antes. Força no lançamento: cerca de 27 kH/s. |
| 11/12/2026 | **Primeiro pagamento entre carteiras** confirmado no bloco **#155**, com assinatura pós-quântica W-OTS+. |
| 12/12/2026 manhã | Cerca de **470 kH/s** por volta do bloco #389: a rede passa de 17× a força do lançamento em um dia e meio. |
| 12/12/2026 | **Segundo relay próprio** (`relay2.blokun.org`) no ar, sem custo, guardando a cadeia inteira e espelhando os demais. |
| 12/12/2026 tarde | **Pool Blokun (beta)** aberta: sem custódia, janela de 6 h (à prova de quem pula de pool), taxa de 2% da pool às claras. Duas auditorias externas no mesmo dia; os achados críticos foram corrigidos, cada um com teste que repete o ataque. Detalhes em [POOL.md](POOL.md). |
| 12/12/2026 20:00 | **1,6 MH/s** no bloco **#455**, com **22.750 BLUN** emitidos. A força da rede ficou cerca de **3,4×** maior que pela manhã e quase **60×** maior que no lançamento. Com mineradores pesados entrando de uma vez, a rede **não parou, não rachou e não precisou de intervenção**: os blocos chegaram a sair a cada ~3,5 min e o ajuste de dificuldade (LWMA) foi subindo bloco a bloco para voltar aos 10 minutos sozinho. |
| 13/12/2026 13:30 | **Alerta público de concentração.** Blocos assinados **"BlunMiner"** (presentes desde o bloco **#268**, 11/12 20:17; na cadeia principal até o #587 são 213 de 587) — um programa de mineração que **não é do projeto** — somam **25 dos últimos 30** e **78 dos últimos 100** (até o #581). Várias chaves usam essa assinatura; se forem de um só operador, ele passa de 50% da força. Até agora **nenhuma reorganização** foi observada. Medidas: medidor de concentração na tela principal e na Transparência, pool como mineração padrão do site, carteira recusando endereço já usado. Recomendação: quem receber valores relevantes deve esperar mais confirmações. O fundador e o projeto não operam o BlunMiner. |
| 17/12/2026 19:01 | **Primeiro bloco da pool**, o #1.115. Até o bloco #2.250 (26/12), a pool achou **378 blocos** e pagou cada participante direto na carteira. |
| 22/12/2026 | **Regra 2 da pool** a partir do bloco #1.750: quem soma menos de 0,1 BLUN entra no mesmo sorteio, e nenhum kostab é descartado. |
| 26/12/2026 | **Endereço Raiz publicado** na carteira, no minerador, no relay e no nó. Ainda não vale: a contagem do sinal começa no bloco **#3.200** e exige 90% dos blocos. Explicação em [ROOT-ADDRESS.md](ROOT-ADDRESS.md) (inglês) e [ENDERECO-RAIZ.md](ENDERECO-RAIZ.md). |
| 27/12/2026 00:50 | **Rede volta após 5 h 39 min sem bloco.** Boa parte da força saiu na noite de 26/12, e o bloco #2.254 encerrou a espera. Nenhuma moeda foi afetada. Fica registrado porque mostra o tamanho da rede hoje: com poucos mineradores, a saída de um deles aparece. |

## O que ainda não aconteceu

- Nenhuma auditoria humana independente do código ainda.
- O BLUN não tem preço nem está listado em lugar nenhum. Nenhuma listagem é oficial sem anúncio nos canais oficiais: blokun.org, github.com/lumenluz/blokun, @blokunorg no X e o tópico [ANN] no Bitcointalk.
