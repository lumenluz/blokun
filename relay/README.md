# Blokun · relay

Arquivo público 24 h da rede Blokun em Cloudflare Workers + Durable Objects (SQLite).
Publicado automaticamente pela Cloudflare (Workers Builds) a cada push em `main`:
pasta `relay`, build `node build.mjs`, implantação `npx wrangler deploy`.

Endereço: `wss://relay.blokun.org`

## Relay próprio da pool no Windows

Use Node.js LTS com suporte a `node:sqlite`. Para atualizar um relay já instalado, feche as
janelas do relay e do túnel, preserve `dados\` e `tunel.yml` e copie os arquivos atualizados
desta pasta para a pasta existente. Mantenha `noble-schnorr.js` nessa pasta na instalação
avulsa. No checkout completo, o programa usa automaticamente a cópia em `src/vendor/`.

Abra `iniciar-relay.cmd`. Ele prepara as dependências, inicia o relay em `127.0.0.1:7777`
e aguarda o servidor responder com a pool e a verificação Argon2id ativas. Se houver
`tunel.yml`, inicia o túnel existente `blokun-relay2`. Referências a `localhost` ou
`[::1]` nessa porta são apontadas para IPv4 em uma cópia temporária da configuração.

Confira nesta ordem, usando o Prompt de Comando:

```cmd
curl.exe -f http://127.0.0.1:7777/saude
curl.exe -f https://relay2.blokun.org/saude
```

O primeiro teste confirma a inicialização no Windows. O segundo confirma que o túnel
consegue chegar ao mesmo relay. O erro 1033 indica que a Cloudflare está sem um
conector saudável para o túnel. Se o teste local falhar, leia o primeiro erro
na janela do Node e confira a instalação das dependências.

Se o relay local responder e o log do túnel mostrar quedas em `protocol=quic`, o
lançador acima força HTTP/2. Com o relay aberto, também é possível reiniciar só
o túnel a partir da pasta que contém `tunel.yml`:

```cmd
cloudflared tunnel --config tunel.yml --protocol http2 run blokun-relay2
```

O log de conexão deve indicar `protocol=http2`. Se o teste externo ainda falhar,
confira se a rede permite a saída TCP 7844 para a Cloudflare.

O campo `pool` mostra `ativa`, `verificaPoW`, `partes`, a maior altura de parte
guardada e `listas`. A resposta informa disponibilidade e inventário do banco.
O aplicativo ainda confere se as partes conseguem formar uma cadeia válida.
Se uma pool que já tinha histórico aparecer vazia, confira o caminho exibido
para `dados\relay.db` e as cópias de segurança antes de voltar a minerar nela.
O espelhamento configurado no relay copia blocos e transações. A recuperação
das partes e listas da pool depende do acervo próprio.
