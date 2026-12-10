# Simulador de ponta a ponta

Três "aparelhos" (navegadores separados) usando o app de verdade e o mesmo código do relay da Cloudflare, tudo local:

1. A e B criam carteira com PIN.
2. A minera até ter saldo liberado; o relay guarda os blocos.
3. A paga B (assinado com PIN).
4. B abre sozinho a tela "Recebido".
5. O pagamento entra em bloco sem ninguém apertar a mineração (confirmação automática).
6. C, sem carteira, baixa a cadeia pelo relay e vê tudo na Transparência.

```
npm i --no-save ws playwright && npx playwright install chromium
npm run sim
```
