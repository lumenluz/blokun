# Endereços da taxa da pool e de doação

Os lotes de taxa e de doação têm 5.001 endereços cada. Os arquivos contêm somente endereços públicos e os dados necessários para recuperar a ordem.

## Continuar com a carteira do site

Abra a carteira original em que os endereços anteriores foram gerados. Em **Minha carteira → Lotes de endereços do projeto**, baixe o lote de taxa ou de doações. A carteira confere se possui um endereço já publicado para a finalidade escolhida e deriva o lote da mesma frase. Os saldos e endereços anteriores pertencem à mesma carteira.

Cada botão recupera sempre o mesmo lote. Os índices dos lotes são separados dos usados para recebimentos comuns, mineração e troco. Depois de restaurar a carteira em outro aparelho, espere o histórico sincronizar e abra a mesma opção para recuperar os saldos dos lotes. Se o endereço antigo estiver além da busca inicial, use **Procurar moedas na cadeia** para localizar os recebimentos antigos. Guarde os dois arquivos originais e use somente os arquivos públicos para preparar a publicação.

## Gerar no assinador offline

Para usar uma carteira dedicada no assinador, mantenha a frase, a senha e o `signer.log` sob controle do responsável.

Abra o PowerShell na raiz do repositório com Node.js 22.13 ou mais recente. Na primeira vez, inicialize o assinador em uma pasta local fora do repositório e guarde offline as 17 palavras exibidas.

```powershell
$env:BLOKUN_SIGNER_PASSPHRASE = [System.Net.NetworkCredential]::new('', (Read-Host 'Senha do assinador' -AsSecureString)).Password
$carteiraProjeto = Join-Path $env:LOCALAPPDATA 'Blokun-assinador-projeto'
node --no-warnings node/blokun-signer.mjs init "-dir=$carteiraProjeto"
node --no-warnings node/blokun-signer.mjs phrase "-dir=$carteiraProjeto"
```

Use um nome de lote novo para cada reposição. Se uma exportação falhar, repita com o mesmo nome e um caminho de saída livre. O assinador volta a exportar o mesmo intervalo de chaves.

```powershell
node --no-warnings node/blokun-signer.mjs export-project "-dir=$carteiraProjeto" -purpose=pool-fee -batch=taxa-001 -out=taxa-001.txt
node --no-warnings node/blokun-signer.mjs export-project "-dir=$carteiraProjeto" -purpose=donations -batch=doacao-001 -out=doacao-001.txt
node --no-warnings node/blokun-signer.mjs export-project "-dir=$carteiraProjeto" -purpose=change -batch=troco-001 -out=troco-001.txt
Remove-Item Env:BLOKUN_SIGNER_PASSPHRASE
```

## Conferir, publicar e recuperar

1. Rode `node tools/lote-projeto.mjs validar taxa-001.txt` e repita para o lote de doações. O comando verifica a rede principal, o formato e duplicações contra as listas publicadas. Guarde o arquivo original de cada lote.
2. Para a taxa, prepare uma continuação em `src/pool/taxa.js`, usando a ordem do arquivo e a impressão digital calculada. Mantenha as continuações já publicadas. Distribua a versão que inclui a continuação para o site, mineradores e relays que validam a pool antes de esgotar a reserva anterior.
3. Para doações, acrescente os endereços no fim de `DOACAO_LISTA` e publique o site. O site passa ao primeiro endereço sem pagamento registrado na cadeia. A reserva de um endereço por doador antes da confirmação exige um registro compartilhado de atribuições.
4. O workflow de reservas acompanha as duas listas e sinaliza quando qualquer uma chegar a 500 endereços livres. A contagem da taxa segue a regra de recompensa da própria pool. A emissão continua sob controle do assinador offline.
5. Para acompanhar saldos, `node tools/lote-projeto.mjs chaves lote.txt` produz os registros públicos para `blokun_importprojectkeys` no nó atualizado em modo somente observação. Esse RPC reserva todos os endereços do projeto e os exclui de depósitos avulsos e de troco. Use `blokun_importsignerkeys` somente para os 32 endereços do lote de troco. Guarde esse lote para uso interno. O fluxo de retirada offline está no [guia de integração](EXCHANGE-INTEGRATION.md#cold-storage).
6. Para restaurar em um novo assinador, inicialize com `-restorephrasefile` conforme o guia. Execute `blokun-signer recover-project -dir=<pasta> -in=<lote.txt>` para **cada** lote original, incluindo os lotes de troco, antes de gerar outros. O assinador confere a propriedade de todos os endereços e preserva os índices, inclusive os que ainda estão sem saldo. Depois, reconcilie as reservas de transações do nó de observação antes de assinar.
