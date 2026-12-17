// Números públicos da rede direto da cadeia (via blokund sincronizado): altura, moedas emitidas,
// endereços com saldo, transações de pagamento e recebedores de recompensa. Roda no GitHub Actions.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const datadir = mkdtempSync(join(tmpdir(), 'blokund-h-'));
const boot = new URL('../miner/cadeia-inicial.bin', import.meta.url).pathname;
const child = spawn(process.execPath, [new URL('../node/blokund.mjs', import.meta.url).pathname, `-datadir=${datadir}`, `-bootstrap=${boot}`, '-rpcport=0', '-keypool=10'], { stdio: ['ignore', 'pipe', 'pipe'] });
let port = null;
const on = (b) => { for (const l of b.toString().split('\n')) { if (l && !port) console.log('[blokund]', l); const m = /RPC listening on [^:]+:(\d+)/.exec(l); if (m) port = Number(m[1]); } };
child.stdout.on('data', on); child.stderr.on('data', on);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 1800 && !port; i++) { await sleep(100); if (child.exitCode !== null) throw new Error('blokund saiu: ' + child.exitCode); }
  if (!port) throw new Error('sem porta RPC');
  const auth = 'Basic ' + Buffer.from(readFileSync(join(datadir, '.cookie'), 'utf8')).toString('base64');
  const rpc = async (method, ...params) => { const r = await (await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ id: 1, method, params }) })).json(); if (r.error) throw new Error(`${method}: ${r.error.message}`); return r.result; };
  let info;
  for (let i = 0; i < 120; i++) { info = await rpc('getblockchaininfo'); if (!info.initialblockdownload && info.blocks > 1000) break; await sleep(5000); }
  const utxo = new Map(); const recebeu = new Set(); const mineradores = new Set(); const mineradores30d = new Set();
  let pagamentos = 0, emitido = 0n; const k = (x) => BigInt(Math.round(Number(x) * 1e8));
  let primeiroTempo = 0, ultimoTempo = 0;
  for (let h = 0; h <= info.blocks; h++) {
    const b = await rpc('getblock', await rpc('getblockhash', h), 2);
    if (!primeiroTempo) primeiroTempo = b.time; ultimoTempo = b.time;
    for (const t of b.tx) {
      const cb = !!t.vin[0]?.coinbase;
      if (cb) { for (const o of t.vout) { emitido += k(o.value); mineradores.add(o.scriptPubKey.address); } }
      else { pagamentos++; for (const i of t.vin) utxo.delete(`${i.txid}:${i.vout}`); }
      for (const o of t.vout) { utxo.set(`${t.txid}:${o.n}`, { a: o.scriptPubKey.address, v: k(o.value) }); recebeu.add(o.scriptPubKey.address); }
    }
  }
  const saldo = new Map(); for (const { a, v } of utxo.values()) saldo.set(a, (saldo.get(a) || 0n) + v);
  const comSaldo = [...saldo.values()].filter((v) => v > 0n).sort((a, b) => (b > a ? 1 : -1));
  const total = comSaldo.reduce((s, v) => s + v, 0n);
  const top = (n) => (Number(comSaldo.slice(0, n).reduce((s, v) => s + v, 0n) * 10000n / total) / 100).toFixed(2);
  console.log(JSON.stringify({ altura: info.blocks, ponta: new Date(ultimoTempo * 1000).toISOString(), genese: new Date(primeiroTempo * 1000).toISOString(),
    emitido_BLUN: Number(emitido) / 1e8, enderecos_com_saldo: comSaldo.length, enderecos_que_ja_receberam: recebeu.size,
    transacoes_de_pagamento: pagamentos, enderecos_de_recompensa_distintos: mineradores.size,
    maior_endereco_pct: top(1), top10_pct: top(10), top100_pct: top(100) }, null, 2));
} finally { child.kill('SIGTERM'); }
