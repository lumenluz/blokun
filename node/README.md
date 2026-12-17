# blokund · nó Blokun para corretoras

Nó completo da rede Blokun com JSON-RPC compatível com o Bitcoin Core, carteira de corretora que
respeita as chaves de uso único (W-OTS+) e assinador offline para carteira fria. Sem dependências npm.

**Guia de integração (inglês, para equipes técnicas de corretoras):** [docs/EXCHANGE-INTEGRATION.md](../docs/EXCHANGE-INTEGRATION.md)

```bash
node node/blokund.mjs -bootstrap=miner/cadeia-inicial.bin   # rede principal
node node/blokun-cli.mjs getblockchaininfo
node node/blokun-cli.mjs getnewaddress usuario-1
node node/blokun-cli.mjs -named blokun_send outputs='{"blk1…":"1.5"}' request_id=saque-1
```

| Arquivo | O que é |
| --- | --- |
| `blokund.mjs` | o nó (valida tudo com o mesmo código do app, sincroniza pelos relays, RPC) |
| `blokun-cli.mjs` | cliente de linha de comando, como o bitcoin-cli |
| `blokun-signer.mjs` | assinador offline da carteira fria |
| `lib/wallet.mjs` | carteira: diário com fsync, uma assinatura por chave, saques idempotentes |
| `test/` | testes de unidade, integração (12 cenários) e queda (SIGKILL) |
| `sim/exchange-sim.mjs` | simulador de corretora: depósitos, saques, quedas, ataques de gasto duplo |
| `sim/rpc-load.mjs` | carga de RPC |
| `Dockerfile` | imagem para servidores |

Testes: `npm ci --prefix relay && node node/test/run.mjs`.
