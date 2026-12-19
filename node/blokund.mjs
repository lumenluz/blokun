#!/usr/bin/env node
// blokund · Blokun full node with JSON-RPC and exchange wallet.
// Usage: node blokund.mjs [-testnet|-regtest] [-datadir=DIR] [options]   (node blokund.mjs -help)

import { installRuntime, assertNoTestOverrides } from './lib/runtime.mjs';
import { loadConfig, OPTIONS } from './lib/config.mjs';
import { VERSION } from './lib/version.mjs';

function makeLog(debug) {
  return (level, msg) => {
    if (level === 'debug' && !debug) return;
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`;
    (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
  };
}

async function main() {
  let cfg;
  try { cfg = loadConfig(process.argv.slice(2)); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
  if (cfg.version) { console.log(`blokund ${VERSION.text}`); return; }
  if (cfg.genrpcauth !== undefined) {
    const { makeRpcAuth } = await import('./lib/rpc-server.mjs');
    const r = makeRpcAuth(cfg.genrpcauth);
    console.log(`String to put in blokun.conf:\nrpcauth=${r.line}\nYour password:\n${r.password}\nGive this user a role with rpcrole=${cfg.genrpcauth}:read (or send / admin).`);
    return;
  }
  if (cfg.help) {
    console.log(`blokund ${VERSION.text} — Blokun full node (post-quantum W-OTS+ chain)\n\nOptions:`);
    for (const [k, v] of Object.entries(OPTIONS)) console.log(`  -${k.padEnd(18)} ${v}`);
    console.log('  -testnet / -regtest   select network');
    return;
  }
  assertNoTestOverrides(cfg.net.name);
  installRuntime();
  const log = makeLog(cfg.debug);
  const { installVerifyPool } = await import('./lib/verify-pool.mjs');
  const pool = installVerifyPool(cfg.verifyThreads);
  const { BlokunNode } = await import('./lib/node.mjs');
  const { RpcServer } = await import('./lib/rpc-server.mjs');
  const { buildMethods } = await import('./lib/rpc-methods.mjs');

  log('info', `blokund ${VERSION.text} starting · datadir ${cfg.datadir} · verify threads ${cfg.verifyThreads}`);
  const node = new BlokunNode(cfg, log);
  let rpc = null;
  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    log('info', 'Shutting down');
    await rpc?.close().catch(() => {});
    await node.stop().catch(() => {});
    await pool?.close().catch(() => {});
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
  process.on('unhandledRejection', (e) => log('error', `unhandled: ${e?.stack || e}`));

  try {
    await node.start();
    rpc = new RpcServer({ ...cfg.rpc, methods: buildMethods(node, { stop: () => stop(0) }), log, health: () => node.synced });
    const port = await rpc.listen();
    log('info', `RPC listening on ${cfg.rpc.bind}:${port}${cfg.rpc.user ? '' : ` · cookie ${cfg.rpc.cookieFile}`}`);
    if (node.wallet && !node.wallet.encrypted && !node.wallet.watchOnly) {
      log('warn', 'Wallet is not encrypted. Back up the phrase (blokun_backupphrase) and run encryptwallet for production.');
    }
  } catch (e) {
    log('error', e.stack || e.message);
    await stop(1);
  }
}

main();
