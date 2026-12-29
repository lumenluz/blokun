// Gera o entrypoint do Worker. O Wrangler empacota os módulos importados.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const ler = (p) => readFileSync(new URL(p, root), 'utf8');
const relay = ler('relay/relay.js').replace('export class Relay {', 'class RelayBase {');
if (!relay.includes('class RelayBase {')) throw new Error('relay.js mudou: classe Relay não encontrada');
const worker = `import { BlockIndex } from '../block-index.js';
import { limitHash } from '../pow-budget.js';
import { leitorRaiz } from '../raiz.js';
import { DadosPool } from '../dados-pool.js';
import { Achadores } from '../achadores.js';

${ler('src/vendor/noble-schnorr.js')}

${ler('src/vendor/noble-argon2.js')}

${ler('relay/pool-verify.js')}

${relay}

const POW_SALT_RELAY = new TextEncoder().encode('blokun/pow/v1');
const argon = (cab) => argon2id(cab, POW_SALT_RELAY, { t: 1, m: 4096, p: 1, dkLen: 32 });

// Blocos e pool usam objetos distintos. A rota Nostr e os kinds dos clientes continuam os mesmos.
export class RelayPow {
  constructor() {
    this.rate = new WindowBudget({ limit: 720, capacity: 1 });
    this.hash = limitHash(argon, 1);
  }

  async fetch(request) {
    if (request.method !== 'POST' || !this.rate.take('argon2')) return new Response(null, { status: 429 });
    const header = new Uint8Array(await request.arrayBuffer());
    if (header.length !== 81) return new Response(null, { status: 400 });
    try {
      return new Response(await this.hash(header), { headers: { 'content-type': 'application/octet-stream' } });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
}

function isolatedHash(binding, name, capacity) {
  const verifier = binding.get(binding.idFromName(name));
  return limitHash(async (header) => {
    const res = await verifier.fetch('https://relay-pow.internal/', { method: 'POST', body: header });
    if (!res.ok) throw new Error('verificador ocupado');
    return new Uint8Array(await res.arrayBuffer());
  }, capacity);
}

export class Relay extends RelayBase {
  constructor(ctx, env) {
    super(ctx, env);
    this.leitorRaiz = leitorRaiz();
    if (env.NET_TAG && !env.VERIFY_POW) throw new Error('binding VERIFY_POW obrigatório no relay publicado');
    if (env.VERIFY_POW) this.blockIndex = new BlockIndex(this.sql, isolatedHash(env.VERIFY_POW, 'blocos', 4));
    if (this.pool) this.achadores = new Achadores(this.sql);
    if (this.pool) this.dadosPool = new DadosPool(this.sql, env.NET_TAG || 'blokun-1', this.blockIndex);
    if (this.pool && !this.verificarParte) {
      this.verificarParte = criarVerificadorDeParte({
        sql: this.sql, netTag: env.NET_TAG || 'blokun-1',
        targetFromIndex: this.blockIndex && (() => this.blockIndex.best(env.NET_TAG)?.bits),
        alturaRegra2: env.ALTURA_REGRA_2 === undefined ? undefined : Number(env.ALTURA_REGRA_2),
        // A execução embutida só serve para o Worker local sem bindings.
        hash: env.VERIFY_POW ? isolatedHash(env.VERIFY_POW, 'pool', 4) : limitHash(argon, 1),
      });
      const limpar = () => limparRegraAntiga(this.sql, env.NET_TAG || 'blokun-1');
      if (ctx.storage.transactionSync) ctx.storage.transactionSync(limpar); else limpar();
    }
  }

  async fetch(request) {
    if (this.blockIndex && this.sql.exec("SELECT 1 FROM meta WHERE k = 'block-migration-complete'").toArray().length === 0) {
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 10);
    }
    return super.fetch(request);
  }

  async alarm() {
    if (await this.blockIndex.migrate(this)) await this.ctx.storage.setAlarm(Date.now() + 750);
    else this.sql.exec("INSERT OR IGNORE INTO meta(k, v) VALUES ('block-migration-complete', '1')");
  }
}
`;
mkdirSync(new URL('relay/dist/', root), { recursive: true });
writeFileSync(new URL('relay/dist/worker.js', root), worker);
console.log('✓ relay/dist/worker.js');
