#!/usr/bin/env node
// blokun-cli · command-line RPC client, like bitcoin-cli.
// Usage: node blokun-cli.mjs [-testnet|-regtest] [-datadir=DIR] [-rpcuser=U -rpcpassword=P] [-rpcport=N] [-named] method [params...]

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const PORT = { mainnet: 8747, testnet: 18747, regtest: 28747 };
const argv = process.argv.slice(2);
const opt = {};
let i = 0;
for (; i < argv.length && argv[i].startsWith('-'); i++) {
  const a = argv[i].replace(/^-+/, '');
  const eq = a.indexOf('=');
  const k = eq < 0 ? a : a.slice(0, eq);
  opt[k] = eq < 0 ? '1' : a.slice(eq + 1);
}
const [method, ...rest] = argv.slice(i);
if (!method) { console.error('usage: blokun-cli [options] <method> [params...]'); process.exit(1); }
const network = opt.regtest ? 'regtest' : opt.testnet ? 'testnet' : 'mainnet';
const base = resolve(opt.datadir ?? join(homedir(), '.blokun'));
const datadir = network === 'mainnet' ? base : join(base, network);
const host = opt.rpcconnect ?? '127.0.0.1';
const port = Number(opt.rpcport ?? PORT[network]);
const auth = opt.rpcuser ? `${opt.rpcuser}:${opt.rpcpassword ?? ''}` : readFileSync(join(datadir, '.cookie'), 'utf8').trim();

// Arguments: JSON when they parse as JSON (numbers, objects, arrays, booleans), strings otherwise.
// Numbers keep their exact decimal text (amounts never pass through floating point).
const val = (s) => { try { return JSON.parse(s, (k, v, ctx) => (typeof v === 'number' ? JSON.rawJSON(ctx.source) : v)); } catch { return s; } };
let params;
if (opt.named) {
  params = {};
  for (const p of rest) { const eq = p.indexOf('='); params[p.slice(0, eq)] = val(p.slice(eq + 1)); }
} else params = rest.map(val);
const body = JSON.stringify({ jsonrpc: '1.0', id: 'cli', method, params });

const res = await fetch(`http://${host}:${port}/`, {
  method: 'POST',
  headers: { authorization: `Basic ${Buffer.from(auth).toString('base64')}`, 'content-type': 'application/json' },
  body,
});
if (res.status === 401) { console.error('error: incorrect rpcuser or rpcpassword (authorization failed)'); process.exit(1); }
const text = await res.text();
let out;
try { out = JSON.parse(text, (k, v, ctx) => (typeof v === 'number' ? JSON.rawJSON(ctx.source) : v)); } catch { console.error(text); process.exit(1); }
if (out.error) { console.error(`error code: ${out.error.code}\nerror message:\n${out.error.message}`); process.exit(1); }
const r = out.result;
if (typeof r === 'string') console.log(r);
else if (r !== null && r !== undefined) console.log(JSON.stringify(r, null, 2));
