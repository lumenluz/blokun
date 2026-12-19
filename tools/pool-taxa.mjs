// Quantos dos 100 endereços da taxa da pool (src/pool/taxa.js) já receberam pagamento na rede principal.
// A pool usa o primeiro endereço ainda não pago; quando todos estiverem pagos, ela para ("lista da taxa
// esgotada"). Lê a cadeia com o nó oficial (blokund, validação completa). Só lê: não toca em consenso.
//
// Uso: node tools/pool-taxa.mjs            (sai com código 2 quando restarem 40 ou menos)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TAXA_TEXTO_COMPLETO, TAXA_PARTES } from '../src/pool/taxa.js';

const lista = TAXA_TEXTO_COMPLETO().split('\n').map((l) => l.trim()).filter(Boolean);
const partes = TAXA_PARTES().map(([t]) => t.split('\n').map((l) => l.trim()).filter(Boolean).length);
const indice = new Map(lista.map((a, i) => [a, i]));
const datadir = mkdtempSync(join(tmpdir(), 'blokund-taxa-'));
const boot = new URL('../miner/cadeia-inicial.bin', import.meta.url).pathname;
const child = spawn(process.execPath, [new URL('../node/blokund.mjs', import.meta.url).pathname, `-datadir=${datadir}`, `-bootstrap=${boot}`, '-rpcport=0', '-disablewallet'], { stdio: ['ignore', 'pipe', 'pipe'] });
let port = null;
child.stdout.on('data', (b) => { const m = /RPC listening on [^:]+:(\d+)/.exec(b.toString()); if (m) port = Number(m[1]); });
child.stderr.on('data', () => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let codigo = 0;
try {
  for (let i = 0; i < 1800 && !port; i++) { await sleep(100); if (child.exitCode !== null) throw new Error(`blokund saiu (${child.exitCode})`); }
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  const rpc = async (method, ...params) => {
    const r = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).json();
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  let info;
  for (let i = 0; i < 120; i++) { info = await rpc('getblockchaininfo'); if (!info.initialblockdownload && info.blocks > 0) break; await sleep(5000); }
  if (info.initialblockdownload) throw new Error('o nó não terminou de sincronizar em 10 minutos');
  for (let i = 0; i < 6; i++) { await sleep(20_000); const agora = await rpc('getblockchaininfo'); if (agora.bestblockhash === info.bestblockhash) break; info = agora; }

  const pagos = new Map(); // índice na lista → primeira altura em que recebeu
  let blocosPool = 0;
  for (let h = 1; h <= info.blocks; h++) {
    const b = await rpc('getblock', await rpc('getblockhash', h), 2);
    let daPool = false;
    for (const t of b.tx) for (const o of t.vout) {
      const i = indice.get(o.scriptPubKey?.address);
      if (i === undefined) continue;
      if (t.vin[0]?.coinbase !== undefined) daPool = true;
      if (!pagos.has(i)) pagos.set(i, h);
    }
    if (daPool) blocosPool++;
  }
  const livres = lista.length - pagos.size;
  const proximo = lista.findIndex((_, i) => !pagos.has(i));
  console.log(JSON.stringify({
    altura: info.blocks, ponta: info.bestblockhash,
    enderecosNaLista: lista.length, partes, usados: pagos.size, livres, blocosDaPool: blocosPool,
    proximoIndice: proximo, usadosPorAltura: [...pagos].sort((a, b) => a[0] - b[0]).map(([i, h]) => ({ i, h })),
  }, null, 2));
  if (livres <= 40) { console.log(`ATENÇÃO: restam ${livres} endereços na lista da taxa da pool`); codigo = 2; }
} catch (e) {
  console.error('pool-taxa:', e.message);
  codigo = 1;
} finally { child.kill('SIGTERM'); }
process.exit(codigo);
