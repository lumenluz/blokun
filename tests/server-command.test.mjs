// Comando "Copiar comando para servidor": roda de verdade no bash contra um site local.
// Confere: pacote com SHA-256 certo instala e grava os 100 endereços; pacote adulterado é recusado
// antes de extrair; colar de novo mantém o estado do minerador; entradas inválidas são barradas.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serverMinerCommand, LINUX_PACKAGE, MINING_ADDRESS_COUNT, SERVER_MINING_ADDRESS_COUNT } from '../src/ui/native-pool-download.js';
import { addressToText } from '../src/core/address.js';

const dir = mkdtempSync(join(tmpdir(), 'comando-servidor-'));
// Pacote falso com a mesma estrutura: minerar-gpu.sh só registra que rodou e quantos endereços achou.
const pkg = join(dir, 'pkg', 'blokun-official-miner');
mkdirSync(join(pkg, 'miner'), { recursive: true });
writeFileSync(join(pkg, 'minerar-gpu.sh'), '#!/bin/sh\ngrep -c "^blk1" miner/enderecos.txt > "$HOME/rodou.txt"\n');
chmodSync(join(pkg, 'minerar-gpu.sh'), 0o755);
execFileSync('tar', ['czf', join(dir, 'bom.tar.gz'), '-C', join(dir, 'pkg'), 'blokun-official-miner']);
const bom = readFileSync(join(dir, 'bom.tar.gz'));
const ruim = Buffer.from(bom); ruim[ruim.length - 30] ^= 1;
const hash = createHash('sha256').update(bom).digest('hex');

let servir = bom;
const srv = http.createServer((q, r) => {
  if (q.url === '/' + LINUX_PACKAGE) { r.writeHead(200); r.end(servir); } else { r.writeHead(404); r.end(); }
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

const lines = ['# Blokun · endereços públicos de mineração'];
for (let i = 0; i < MINING_ADDRESS_COUNT; i++) lines.push(await addressToText(new Uint8Array(createHash('sha256').update('srv' + i).digest())));
const cmd = serverMinerCommand(lines, hash, origin);
// Assíncrono: o site local roda neste mesmo processo e precisa responder enquanto o bash baixa.
const rodar = (home, comando = cmd) => new Promise((ok) => {
  const p = spawn('bash', ['-c', comando], { env: { ...process.env, HOME: home } });
  let stderr = ''; p.stderr.on('data', (d) => { stderr += d; });
  p.on('close', (status) => ok({ status, stderr }));
});

try {
  assert.ok(cmd.length < 9000, 'cabe numa colagem: ' + cmd.length);
  assert.ok(!/nsec|seed|palavra|wallet\.json/i.test(cmd), 'nada secreto no comando');

  const home1 = join(dir, 'home1'); mkdirSync(home1);
  let r = await rodar(home1);
  assert.equal(r.status, 0, r.stderr);
  const gravados = readFileSync(join(home1, 'blokun-official-miner/miner/enderecos.txt'), 'utf8').split('\n').filter((l) => l.startsWith('blk1'));
  assert.deepEqual(gravados, lines.slice(1, SERVER_MINING_ADDRESS_COUNT + 1));
  assert.equal(readFileSync(join(home1, 'rodou.txt'), 'utf8').trim(), '100');
  console.log(`  ✓ instala, grava os 100 endereços públicos e inicia o minerador · comando de ${cmd.length} caracteres`);

  const homeJupyter = join(dir, 'jupyter'); mkdirSync(homeJupyter);
  const colagem = `\x1b[200~${cmd}\x1b[201~`;
  r = await rodar(homeJupyter, colagem);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.equal(readFileSync(join(homeJupyter, 'rodou.txt'), 'utf8').trim(), '100');
  assert.equal(readFileSync(join(homeJupyter, 'blokun-official-miner/miner/enderecos.txt'), 'utf8'),
    readFileSync(join(home1, 'blokun-official-miner/miner/enderecos.txt'), 'utf8'));
  console.log('  ✓ cola e inicia no Bash mesmo quando o Jupyter inclui os delimitadores de colagem');

  mkdirSync(join(home1, 'blokun-official-miner/miner/dados'), { recursive: true });
  writeFileSync(join(home1, 'blokun-official-miner/miner/dados/estado.json'), '{"ok":1}');
  r = await rodar(home1);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(home1, 'blokun-official-miner/miner/dados/estado.json'), 'utf8'), '{"ok":1}');
  console.log('  ✓ colar de novo (reinício do servidor) mantém o estado do minerador');

  // enderecos.txt com os 2.000 do arquivo baixado: colar o comando de novo não troca pelos 100 do comando
  const grande = ['# Blokun', ...lines.slice(1)].join('\n') + '\n';
  writeFileSync(join(home1, 'blokun-official-miner/miner/enderecos.txt'), grande);
  r = await rodar(home1);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(home1, 'blokun-official-miner/miner/enderecos.txt'), 'utf8'), grande);
  console.log('  ✓ colar de novo preserva um enderecos.txt maior (2.000 endereços)');
  // o que sobrou sem pagamento do lote (entre 100 e 2.000) é aceito; menos de 100 ou repetido, não
  assert.ok(serverMinerCommand(lines.slice(0, 1 + 150), hash, origin).length < 9000);
  assert.throws(() => serverMinerCommand(lines.slice(0, SERVER_MINING_ADDRESS_COUNT), hash, origin));
  assert.throws(() => serverMinerCommand([...lines, lines[1]], hash, origin));

  servir = ruim;
  const home2 = join(dir, 'home2'); mkdirSync(home2);
  r = await rodar(home2);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /o pacote nao confere com este comando/);
  assert.ok(!existsSync(join(home2, 'blokun-official-miner')), 'pacote adulterado não é extraído');
  assert.ok(!existsSync(join(home2, 'rodou.txt')));
  console.log('  ✓ pacote adulterado: recusado pelo SHA-256 antes de extrair');

  assert.throws(() => serverMinerCommand(lines, 'abc', origin));
  assert.throws(() => serverMinerCommand(lines.slice(0, 50), hash, origin));
  assert.throws(() => serverMinerCommand([...lines.slice(0, 100), 'blk1abc; rm -rf ~'], hash, origin));
  assert.throws(() => serverMinerCommand(lines, hash, 'https://x.org/$(id)'));
  console.log('  ✓ hash, quantidade, endereço e site inválidos são barrados');
  console.log('7 testes do comando para servidor passaram');
} finally { srv.close(); }
