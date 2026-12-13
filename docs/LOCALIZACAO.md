# Localização da Blokun

A primeira prévia inclui português, inglês e espanhol. O seletor fica na entrada. A preferência é local e os textos são empacotados com o aplicativo. O guia público também tem o seletor. Em português, inglês e espanhol, ele cobre a mineração, a recuperação, as confirmações e os seis cenários ilustrados. Textos ainda ausentes de um catálogo aparecem em português.

## Prévia e verificação

`npm run build:preview` gera a PWA em `sim/www/localization`, na rede de testes. O build de produção continua em `dist`. Use carteiras descartáveis e valores de teste.

`node tests/localization.test.mjs` compara os marcadores dos catálogos e verifica recuperação, endereço, saldo, quantidade inteira, destino, troco, taxa e bytes assinados com a mesma carteira de teste. `npm test` inclui essa cobertura.

## Aprovação de cada idioma

- Revisar todos os textos visíveis e acessíveis, inclusive telas de erro, diagnóstico, cartões exportados, guia e diagramas. Revisar os avisos de recuperação, exclusão, destino usado, autorização e confirmação com falantes nativos.
- Conferir PIN, restauração de um cartão anterior à tradução, proteção da frase, QR e carteira existente. A tradução de mensagens acontece na interface. Dados do protocolo, identificadores internos e palavras de recuperação seguem seu formato original.
- Conferir valor, taxa e destino antes da assinatura, incluindo entrada decimal, moeda mínima, valor máximo, cancelamento e recuperação do histórico. Repetir os fluxos de envio e recebimento em todos os canais disponíveis.
- Testar atualização da PWA, abertura offline e sessão retomada em iPhone, Android e computador. Conferir contraste, foco por teclado, leitor de tela, texto longo, direção da escrita e datas.
- Liberar somente idiomas completos com o conjunto de verificações aprovado. Confirmar em uma prévia a atualização da versão anterior e o retorno a ela, preservando os dados locais de teste.

## Próximas entregas

Completar as mensagens restantes do primeiro lote e registrar a revisão nativa e os testes em aparelhos físicos antes da publicação oficial. Os testes automatizados já cobrem a equivalência dos valores assinados, a recuperação da mesma carteira e o modo offline da PWA após a ativação da versão.

O [rascunho do lote seguinte](localizacao/lote-2-rascunho.json) contém os textos iniciais de entrada, recuperação, PIN e pagamento em francês, chinês simplificado, hindi, bengali, russo, indonésio, alemão, árabe e urdu. Esses catálogos estão fora do aplicativo e aguardam tradução das telas restantes e revisão nativa.

Na revisão, conferir a ordem das palavras e os avisos de exclusão. Nos pagamentos, conferir quem recebe, o valor, a taxa e o total. Manter a distinção entre a entrega do pacote e a confirmação do pagamento em bloco. Para árabe e urdu, conferir a leitura da direita para a esquerda nos textos e manter frase, PIN, endereços e identificadores em sua ordem canônica. O teste automatizado verifica a correspondência dos marcadores com o texto de origem e a separação dos rascunhos do seletor.
