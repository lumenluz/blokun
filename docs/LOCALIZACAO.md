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

Concluir a tradução das mensagens restantes do aplicativo e a revisão humana do primeiro lote. Em seguida entram francês, chinês simplificado, hindi, bengali, russo, indonésio e alemão. Árabe e urdu passam pelos mesmos testes e por uma revisão adicional de leitura da direita para a esquerda. Os campos de frase, PIN, endereço e identificadores mantêm leitura da esquerda para a direita.
