// Gera relay/dist/worker.js (um arquivo só, para a Cloudflare): biblioteca Schnorr vendorizada,
// Argon2id em JavaScript (para conferir as partes da pool), conferência das partes e relay.js.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const ler = (p) => readFileSync(new URL(p, root), 'utf8');
const relay = ler('relay/relay.js').replace('export class Relay {', 'class RelayBase {');
if (!relay.includes('class RelayBase {')) throw new Error('relay.js mudou: classe Relay não encontrada');
const worker = `${ler('src/vendor/noble-schnorr.js')}

${ler('src/vendor/noble-argon2.js')}

${ler('relay/pool-verify.js')}

${relay}

// Relay da Cloudflare: com POOL=1 (plano pago, que dá tempo de processamento para o Argon2id),
// aceita as partes da pool conferindo a prova de trabalho, igual ao servidor próprio.
const POW_SALT_RELAY = new TextEncoder().encode('blokun/pow/v1');
export class Relay extends RelayBase {
  constructor(ctx, env) {
    super(ctx, env);
    if (this.pool && !this.verificarParte) {
      this.verificarParte = criarVerificadorDeParte({
        sql: this.sql, netTag: env?.NET_TAG || 'blokun-1',
        hash: (cab) => argon2id(cab, POW_SALT_RELAY, { t: 1, m: 4096, p: 1, dkLen: 32 }),
      });
    }
  }
}
`;
mkdirSync(new URL('relay/dist/', root), { recursive: true });
writeFileSync(new URL('relay/dist/worker.js', root), worker);
console.log('✓ relay/dist/worker.js');
