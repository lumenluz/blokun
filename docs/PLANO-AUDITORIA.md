# Plano de engenharia após a revisão externa do Blokun

Escopo da revisão no código reproduzido a partir de 909f0bb. A análise do
Gemini serve como uma lista de hipóteses. Os resultados de uma revisão
automatizada, as estimativas de TPS e a marca de software na coinbase
têm limites próprios de evidência.

## 1. Correções imediatas

| Frente | Ação desta revisão | Evidência de aceite |
| --- | --- | --- |
| Entrada na pool | Processar primeiro até 1.600 partes e estender até 4.800 quando faltarem ancestrais e a ponta ainda estiver ausente. Reaproveitar o cursor e as partes já recebidas. | Uma leitura normal termina sem recorrer à janela ampliada e uma leitura incompleta recupera a ponta com páginas anteriores. Uma consulta interrompida é tratada como indisponível. |
| Atualizações da pool | Ceder tempo ao navegador durante a validação e reaproveitar a ancoragem existente quando chegam partes suficientes ao vivo. | Reabertura e entrada de aparelho novo convergem. Prova de trabalho, regras de partes, seleção de ramos e pagamentos continuam decididos pelos validadores existentes. |
| Documentação | Corrigir o protocolo oficial e identificar a pool como beta pública. | Conferir os valores e formatos descritos com params.js, block.js, tx.js, keys.js e o código da pool. |
| Banco do relay | Registrar o procedimento de mudança de pasta e verificação do backup em [relay/README.md](../relay/README.md). | Confirmar a localização no PC que opera relay2 e testar a restauração antes de mover a base. |

O código do minerador nativo já tem uma cópia inicial verificável e um
caminho de recuperação de histórico. A carteira web ainda tem o próprio
fluxo de primeira sincronização. A captura do Gemini descreve o ZIP v6 e
o código do repositório pode ter diferenças em relação àquela captura.

## 2. Primeiras semanas · confiabilidade e integridade

1. **Pacote oficial por versão.** O GitHub Pages reconstrói o ZIP genérico
   a cada deploy. Um release antigo pode apontar para o ZIP atual mesmo
   quando o SHA-256 nas notas é de outra versão. Em 909f0bb, a checagem
   pública encontrou essa divergência em relação ao release v1.0.1.
   Publicar o artefato imutável por tag, gerar o manifesto no mesmo build
   e verificar tanto o SHA-256 do release quanto o hash usado pelo site.
   Testar uma versão antiga e a versão corrente, além do ZIP personalizado.
2. **Relay2.** Confirmar no PC se o banco está numa pasta sincronizada.
   Manter um backup consistente de SQLite e acompanhar altura, total de
   partes, listas, tempo de resposta e reconexões. Exercitar recuperação
   após interrupção do processo e da conexão. No estágio do PC, o
   procedimento de restauração precisa funcionar com a base anterior.
3. **Aviso de versão da PWA.** Detectar a troca de versão depois da
   instalação e oferecer atualização explícita em momento seguro. Testar
   o usuário com PIN, mineração em curso, uma transferência aberta,
   conexão intermitente e retomada do app em Android, iOS e desktop.
4. **Lista da taxa da pool.** Medir quantos dos 100 endereços da lista
   ainda estão livres segundo o índice da cadeia. Alertar a operação
   quando restarem 20. Definir lista versionada e ativação por altura,
   validar o histórico pelas listas anteriores e simular versões mistas
   antes da rotação.

## 3. Próximos 30–60 dias · tráfego, carteira e redundância

1. **Mempool e taxas.** Medir bytes por transação em pagamentos comuns,
   2FA e consolidação. A capacidade depende desses tamanhos e do intervalo
   real entre blocos. O teto de 256 KiB e o alvo de 600 s dão uma ordem de
   grandeza de poucos décimos de TPS para pagamentos de uma entrada.
   Preparar seleção por taxa por byte para os candidatos solo e pool,
   conservar a ordem das dependências e decidir uma política de admissão
   e liberação da fila quando atingir o limite. Validar pagamentos gratuitos
   já assinados, dependências, conflitos e reorganizações em ambiente de
   testes. Qualquer taxa mínima proposta vale como política de mempool
   ou relay, com uma análise separada se houver mudança de consenso.
   O transporte já tem limitação de trabalho para transações e o relay
   já limita vários envios por IP. Medir o ganho sobre essa base.
2. **Carteira e pagamentos pendentes.** Migrar o histórico de bytes
   assinados e o índice de chaves para IndexedDB de forma versionada.
   A migração deve preservar PIN, saldos e reservas de assinaturas após
   fechamento, falha de quota ou reinício entre etapas. Mostrar no saldo
   a distinção entre disponível, em maturação e reservado por pagamento
   publicado. Preservar o txid e os bytes para retransmissão. Uma
   confirmação ausente jamais autoriza assinar um pagamento diferente
   com uma chave W-OTS+ já usada. Testar carteiras com muitos envios,
   consolidação de recompensas, importação e restauração.
3. **KDF de PIN.** Medir Argon2id em celulares de entrada e desktop.
   Versionar os parâmetros de proteção local e migrar depois de uma
   autenticação válida, mantendo o registro antigo recuperável até
   verificar a nova cifra. A senha de seis números tem espaço limitado
   mesmo com um KDF mais caro. Testar travamento, consumo de memória e
   recuperação do cartão em todos os navegadores suportados.
4. **Sincronização no site.** Disponibilizar um pacote de blocos públicos
   verificável com limite de memória, progresso visível e retomada.
   Validar o caminho dos relays quando o pacote estiver indisponível ou
   desatualizado. Medir tempo de abertura, memória e trabalho no aparelho
   para 750, 5.000 e 50.000 blocos. Usar tanto blocos leves quanto blocos
   preenchidos com pagamentos de teste.
5. **Segunda origem da pool.** Ensaiar um relay independente em ambiente
   de teste antes de adicionar um endereço a POOL_RELAYS. Espelhar e
   conferir parte e lista, tipos 4749 e 4750, além de apresentar a mesma
   ponta e as mesmas regras. Após failover e retorno, ambos os aparelhos
   precisam concordar sobre a janela e a coinbase. O relay de rede
   principal e a saúde do túnel devem ter métricas próprias. Usar dados
   de consumo do Cloudflare para decidir sobre plano ou capacidade.
   Fazer teste graduado com conexões concorrentes, desconexão, retomada
   e rede lenta em infraestrutura isolada.

## 4. Médio prazo · validação e confiança externa

- **Armazenamento de cadeia.** Separar o índice de cabeçalhos e o estado
  corrente dos bytes históricos. Medir a redução de memória e preservar
  regras de reorganização e verificação por nó completo. Um cliente que
  verifica apenas cabeçalhos precisa declarar como confere o estado UTXO
  e quais são suas premissas de confiança. Comparar o estado e as
  confirmações com um nó que validou todas as transações.
- **Rede independente.** Projetar o nó completo nativo e testar
  interoperabilidade. Manter o Nostr como ponte enquanto houver
  dependência dos navegadores. Avaliar autenticação de transporte com
  migração pós-quântica. As assinaturas de gasto e os envelopes Schnorr
  de transporte têm propriedades e efeitos distintos.
- **Integridade da distribuição.** Assinar artefatos com uma chave de
  release separada da sessão do GitHub, disponibilizar verificação em
  mais de um canal e exigir revisão para mudanças no gerador da carteira.
  Documentar recuperação de acesso ao GitHub, DNS e Cloudflare.
- **Concentração e auditoria.** Publicar distribuição por trabalho,
  cobertura da atribuição por chave, reorganizações e trabalho de
  mineração da pool. Uma marca de software pode ser usada por
  operadores diferentes. Contratar revisão humana independente de
  consenso, carteira e distribuição. Divulgar um canal de relato
  responsável e acompanhar achados até o fechamento.

### Antes de integração comercial

Publicar os resultados dos testes de restauração, recuperação de relay,
aparelho novo, pagamentos sob carga e reprodutibilidade do release.
Definir metas de capacidade a partir das medições, com margem para
sincronizações em massa. Ter política de confirmações baseada em
reorganizações e trabalho observado. Comparações com o Bitcoin devem
tratar separadamente as assinaturas, o custo de reorganização, a
disponibilidade de nós e a capacidade de transação. Esta revisão não
mede, por si, a capacidade de usuários simultâneos ou o custo atual de
dominar a mineração.
