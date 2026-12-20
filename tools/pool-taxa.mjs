// Conta os endereços livres da taxa e das doações na cadeia validada pelo nó oficial.
// Uso: node tools/pool-taxa.mjs (código 2 quando qualquer lista atingir a reserva de 500).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TAXA_TEXTO_COMPLETO, TAXA_PARTES } from '../src/pool/taxa.js';
import { DOACAO_LISTA } from '../src/ui/donation.js';
import { PAGAMENTO_MINIMO } from '../src/pool/divisao.js';
import { parseAmount } from '../node/lib/amount.mjs';

const enderecos = (texto) => texto.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
const lista = enderecos(TAXA_TEXTO_COMPLETO());
const partes = TAXA_PARTES().map(([t]) => enderecos(t).length);
const indice = new Map(lista.map((a, i) => [a, i]));
const doacoes = new Set(DOACAO_LISTA);
const RESERVA_ALERTA = 500;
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
  if (!port) throw new Error('o nó não abriu a porta RPC');
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  const rpc = async (method, ...params) => {
    const r = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).json();
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  let info;
  for (let i = 0; i < 120; i++) { info = await rpc('getblockchaininfo'); if (!info.initialblockdownload && info.blocks > 0) break; await sleep(5000); }
  if (info.initialblockdownload || !info.blocks) throw new Error('o nó não terminou de sincronizar em 10 minutos');
  for (let i = 0; i < 6; i++) { await sleep(20_000); const agora = await rpc('getblockchaininfo'); if (agora.bestblockhash === info.bestblockhash) break; info = agora; }

  const pagos = new Map(); // índice na lista → primeira altura em que recebeu
  const doacoesPagas = new Set();
  let blocosPool = 0;
  let hash = info.bestblockhash;
  for (let h = info.blocks; h > 0; h--) {
    const b = await rpc('getblock', hash, 2);
    if (b.height !== h) throw new Error('altura inesperada ao conferir a cadeia');
    hash = b.previousblockhash;
    let daPool = false;
    for (const t of b.tx) for (const o of t.vout) {
      const endereco = o.scriptPubKey?.address;
      if (doacoes.has(endereco)) doacoesPagas.add(endereco);
      const i = indice.get(endereco);
      if (i === undefined || t.vin[0]?.coinbase === undefined || parseAmount(o.value, { allowZero: true }) < PAGAMENTO_MINIMO) continue;
      daPool = true;
      pagos.set(i, h);
    }
    if (daPool) blocosPool++;
  }
  const livres = lista.length - pagos.size;
  const doacoesLivres = doacoes.size - doacoesPagas.size;
  const proximo = lista.findIndex((_, i) => !pagos.has(i));
  console.log(JSON.stringify({
    altura: info.blocks, ponta: info.bestblockhash,
    enderecosNaLista: lista.length, partes, usados: pagos.size, livres, blocosDaPool: blocosPool,
    doacoes: { enderecosNaLista: doacoes.size, usados: doacoesPagas.size, livres: doacoesLivres },
    proximoIndice: proximo, usadosPorAltura: [...pagos].sort((a, b) => a[0] - b[0]).map(([i, h]) => ({ i, h })),
  }, null, 2));
  if (livres <= RESERVA_ALERTA || doacoesLivres <= RESERVA_ALERTA) {
    console.log(`ATENÇÃO: restam ${livres} endereços para a taxa da pool e ${doacoesLivres} para doações (alerta em ${RESERVA_ALERTA})`);
    codigo = 2;
  }
} catch (e) {
  console.error('pool-taxa:', e.message);
  codigo = 1;
} finally { child.kill('SIGTERM'); }
process.exit(codigo);
