// Gera os dados públicos de oferta do BLUN para CoinMarketCap, CoinGecko, corretoras e sites de dados.
// Lê a cadeia com o nó oficial (blokund, que valida cada bloco), soma as moedas que existem (conjunto de
// saídas não gastas), separa as recompensas ainda imaturas (tools/supply-calc.mjs) e grava em <saída>/api:
//   circulating-supply.txt · total-supply.txt · max-supply.txt  (só o número, como pedem CMC e CoinGecko)
//   supply.json                                                  (os mesmos números com altura, hash e data)
// Só grava se o nó terminou de sincronizar e se a altura não for menor que a já publicada (nunca regride).
// Não toca em consenso: só lê a cadeia.
//
// Uso: node tools/supply.mjs dist            (CI)
//      node tools/supply.mjs dist --anterior https://blokun.org/api/supply.json
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NETWORKS } from '../src/core/params.js';
import { blun, tetoEmissao, emissaoMaxima, calcularOferta } from './supply-calc.mjs';

const saida = process.argv[2];
if (!saida) { console.error('uso: node tools/supply.mjs <pasta-de-saída> [--anterior URL]'); process.exit(2); }
const iAnt = process.argv.indexOf('--anterior');
const urlAnterior = iAnt > 0 ? process.argv[iAnt + 1] : null;

const NETP = NETWORKS.principal;
const MAX = BigInt(NETP.maxSupply);
const MAX_EMISSAO = emissaoMaxima(NETP); // 20.999.999,9769 BLUN: a divisão por 2 a cada halving arredonda para baixo

const datadir = mkdtempSync(join(tmpdir(), 'blokund-supply-'));
const boot = new URL('../miner/cadeia-inicial.bin', import.meta.url).pathname;
const child = spawn(process.execPath, [new URL('../node/blokund.mjs', import.meta.url).pathname, `-datadir=${datadir}`, `-bootstrap=${boot}`, '-rpcport=0', '-disablewallet'], { stdio: ['ignore', 'pipe', 'pipe'] });
let port = null;
const on = (b) => { for (const l of b.toString().split('\n')) { const m = /RPC listening on [^:]+:(\d+)/.exec(l); if (m) port = Number(m[1]); else if (l && !port) console.log('[blokund]', l); } };
child.stdout.on('data', on); child.stderr.on('data', on);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let codigo = 0;
try {
  for (let i = 0; i < 1800 && !port; i++) { await sleep(100); if (child.exitCode !== null) throw new Error(`blokund saiu (${child.exitCode})`); }
  if (!port) throw new Error('blokund não abriu a RPC');
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  // Lê a resposta como texto e troca cada quantia por string antes do JSON.parse, para não perder casas.
  const rpc = async (method, ...params) => {
    const txt = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).text();
    const r = JSON.parse(txt.replace(/"value":(-?\d+(?:\.\d+)?)/g, '"value":"$1"'));
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };

  let info;
  for (let i = 0; i < 120; i++) { info = await rpc('getblockchaininfo'); if (!info.initialblockdownload && info.blocks > 0) break; await sleep(5000); }
  if (info.initialblockdownload) throw new Error('o nó não terminou de sincronizar em 10 minutos');
  // Espera a ponta ficar parada por 20 s, para ler uma cadeia estável.
  for (let i = 0; i < 6; i++) { await sleep(20_000); const agora = await rpc('getblockchaininfo'); if (agora.bestblockhash === info.bestblockhash) break; info = agora; }

  const altura = info.blocks, ponta = info.bestblockhash;
  const blocos = [];
  let pontaTempo = 0;
  for (let h = 0; h <= altura; h++) {
    const b = await rpc('getblock', await rpc('getblockhash', h), 2);
    if (h === altura) { if (b.hash !== ponta) throw new Error('a ponta mudou durante a leitura'); pontaTempo = b.time; }
    blocos.push(b);
  }
  const o = calcularOferta(blocos, NETP);
  const existe = o.existe, emitidoCoinbase = o.emitidoCoinbase;

  // Conferências: nada acima do teto da emissão nem do máximo; o que existe não passa do que foi emitido.
  const teto = tetoEmissao(altura, NETP);
  if (existe <= 0n || existe > MAX) throw new Error(`oferta fora do intervalo: ${blun(existe)}`);
  if (existe > emitidoCoinbase) throw new Error('existe mais do que as coinbases criaram');
  if (existe > teto) throw new Error(`oferta ${blun(existe)} acima do teto ${blun(teto)} na altura ${altura}`);
  if (o.imatura < 0n || o.imatura > existe || o.circulante + o.imatura !== existe) throw new Error('oferta imatura inconsistente');

  if (urlAnterior) {
    try {
      const ant = await (await fetch(urlAnterior, { signal: AbortSignal.timeout(15_000) })).json();
      if (Number.isInteger(ant.height) && ant.height > altura) throw new Error(`altura ${altura} menor que a publicada (${ant.height}); mantendo a publicada`);
    } catch (e) { if (/menor que a publicada/.test(e.message)) throw e; console.log(`(sem dados anteriores: ${e.message})`); }
  }

  const dados = {
    asset: 'Blokun', ticker: 'BLUN', network: 'blokun-1', decimals: 8,
    max_supply: blun(MAX), max_emission_by_rules: blun(MAX_EMISSAO),
    total_supply: blun(existe), circulating_supply: blun(o.circulante),
    immature_coinbase: blun(o.imatura), coinbase_maturity_blocks: NETP.coinbaseMaturity,
    used_key_outputs: blun(o.chaveUsada),
    unspent_outputs: o.saidas,
    height: altura, tip_hash: ponta, tip_time: new Date(pontaTempo * 1000).toISOString(),
    addresses_with_balance: o.comSaldo,
    generated_at: new Date().toISOString(),
    method: 'total_supply: sum of all unspent outputs of the best chain, read by the official node (blokund) after full validation. circulating_supply: total_supply minus immature_coinbase (mining rewards that cannot be spent yet: fewer than coinbase_maturity_blocks confirmations). used_key_outputs: part of the supply held at one-time-key addresses that have already signed a payment; it exists and is counted, but needs care to spend (informational). No premine, no locked or team allocations. max_supply is the nominal cap; max_emission_by_rules is what the halving schedule can ever create (rounding down at each halving).',
    source: 'https://github.com/lumenluz/blokun/blob/main/tools/supply.mjs',
  };
  const dir = join(saida, 'api');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'circulating-supply.txt'), dados.circulating_supply);
  writeFileSync(join(dir, 'total-supply.txt'), dados.total_supply);
  writeFileSync(join(dir, 'max-supply.txt'), dados.max_supply);
  writeFileSync(join(dir, 'supply.json'), JSON.stringify(dados, null, 2) + '\n');
  console.log(JSON.stringify(dados, null, 2));
} catch (e) {
  console.error('supply:', e.message);
  codigo = 1;
} finally { child.kill('SIGTERM'); }
process.exit(codigo);
