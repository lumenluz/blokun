// blokund · configuration: command line (-key=value, like bitcoind) and <datadir>/blokun.conf.

import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { homedir, availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { networkParams, DEFAULT_RELAYS, DEFAULT_RPC_PORT } from './networks.mjs';
import { parseAmount } from './amount.mjs';
import { writeFileAtomic } from './storage.mjs';

const MULTI = new Set(['relay', 'rpcallowip', 'rpcauth', 'rpcrole']);

export const OPTIONS = {
  datadir: 'Data directory (default ~/.blokun)',
  conf: 'Config file (default <datadir>/blokun.conf)',
  network: 'mainnet | testnet | regtest (or -testnet / -regtest)',
  relay: 'Nostr relay URL (repeatable). Replaces the default list when given.',
  addrelay: 'Extra relay added to the default list (repeatable)',
  rpcbind: 'RPC listen address (default 127.0.0.1)',
  rpcport: 'RPC port (mainnet 8747, testnet 18747, regtest 28747)',
  rpcuser: 'RPC user (otherwise a cookie file is used)',
  rpcpassword: 'RPC password',
  rpcallowip: 'Allowed client IP or CIDR (repeatable, default 127.0.0.1)',
  rpcauth: 'Extra RPC login, bitcoind format <user>:<salt>$<hmac-sha256> (repeatable; make one with -genrpcauth=<user>)',
  rpcrole: 'Role of an -rpcauth user: <user>:read | send | admin (repeatable; default admin). read: chain and deposit queries, getnewaddress; send: read + payments; admin: everything',
  genrpcauth: 'Print a new -rpcauth line and its random password for <user>, then exit',
  rpcmaxbody: 'Maximum request body in bytes (default 4000000)',
  rpcworkqueue: 'Maximum concurrent RPC requests (default 64)',
  disablewallet: 'Run without wallet',
  watchonly: 'Create a watch-only wallet (keys stay in blokun-signer)',
  restorephrasefile: 'On first start, restore the wallet from a file with the 17-word phrase',
  walletpassphrasefile: 'On first start, encrypt the new wallet from its first byte with the passphrase in this file (then delete or lock away the file)',
  insecureplaintextwallet: 'Allow a new wallet with an unencrypted seed on mainnet/testnet (not for funds)',
  minrelays: 'Relays that must be connected AND have delivered our tip before credit_safe (default 2 on mainnet/testnet, 1 on regtest)',
  maxtipage: 'Seconds after which the tip counts as stale in blokun_networkhealth (default 7200)',
  reorgalertdepth: 'Reorganisation depth that raises recent_reorg (default 3)',
  reorgalertwindow: 'Seconds a recent_reorg warning lasts (default 3600)',
  restorewait: 'Seconds a wallet restored from its phrase watches the synced network before it signs or hands out addresses (default 120)',
  reverify: 'At start, verify every signature again instead of trusting blocks this node validated before (blocks/verified.json)',
  relayclaimwindow: 'Seconds a relay\'s proven higher block keeps behind_relays/not_synced raised (default 3600)',
  rpcbatchbudget: 'Milliseconds one JSON-RPC batch may run before its remaining calls are refused (default 30000)',
  spendminconf: 'Confirmations before received coins are spent (default 10)',
  spendunverified: 'Spend fixed-address coins even when no relay can confirm their signature history (default 0)',
  paytxfee: 'Fee rate in BLUN per 1,000 bytes (default 0)',
  mintxfee: 'Minimum fee per transaction in BLUN (default 0)',
  maxtxinputs: 'Maximum inputs per transaction (default 40, maximum 50)',
  keypool: 'Addresses derived ahead of time (default 1000)',
  fixedpool: 'Fixed deposit addresses kept ready, once the Root Address proposal is active and one was requested (default 20)',
  verifythreads: 'Signature verification threads (default: cores - 1, max 8)',
  bootstrap: 'Verified bootstrap file of blocks (same format as the PC miner)',
  publishgap: 'Milliseconds between relay publications (default 600)',
  regtestgenesis: 'regtest genesis unix time (default: set on first start)',
  regtestmaturity: 'regtest coinbase maturity (default 100)',
  regtestraiz: 'regtest: enable the Root Address proposal as start,window,threshold (for example 1,4,4)',
  debug: 'Verbose logs',
};

export function parseArgs(argv) {
  const out = {};
  for (const raw of argv) {
    if (!raw.startsWith('-')) throw new Error(`Unexpected argument ${raw}`);
    const a = raw.replace(/^-+/, '');
    const eq = a.indexOf('=');
    const key = (eq < 0 ? a : a.slice(0, eq)).toLowerCase();
    const value = eq < 0 ? '1' : a.slice(eq + 1);
    if (key === 'testnet' || key === 'regtest') { out.network = key; continue; }
    if (key === 'help' || key === 'h' || key === '?') { out.help = '1'; continue; }
    if (key === 'version') { out.version = '1'; continue; }
    if (!Object.hasOwn(OPTIONS, key)) throw new Error(`Unknown option -${key} (see -help)`);
    if (MULTI.has(key) || key === 'addrelay') (out[key] ??= []).push(value); else out[key] = value;
  }
  return out;
}

function parseConf(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const l = line.replace(/#.*/, '').trim();
    if (!l) continue;
    const eq = l.indexOf('=');
    const key = (eq < 0 ? l : l.slice(0, eq)).trim().toLowerCase();
    const value = eq < 0 ? '1' : l.slice(eq + 1).trim();
    if (key === 'testnet' || key === 'regtest') { out.network = key; continue; }
    if (!Object.hasOwn(OPTIONS, key)) throw new Error(`blokun.conf: unknown option ${key}`);
    if (MULTI.has(key) || key === 'addrelay') (out[key] ??= []).push(value); else out[key] = value;
  }
  return out;
}

const flag = (v) => v !== undefined && v !== '0' && v !== 'false';
const num = (v, def, name, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`-${name} must be an integer between ${min} and ${max}`);
  return n;
};

export function loadConfig(argv) {
  const args = parseArgs(argv);
  if (args.help || args.version) return { help: !!args.help, version: !!args.version };
  if (args.genrpcauth !== undefined) return { genrpcauth: String(args.genrpcauth) };
  const base = resolve(args.datadir ?? join(homedir(), '.blokun'));
  const confFile = args.conf ? resolve(args.conf) : join(base, 'blokun.conf');
  const conf = existsSync(confFile) ? parseConf(readFileSync(confFile, 'utf8')) : {};
  const o = { ...conf, ...args };
  for (const k of MULTI) if (args[k]) o[k] = args[k];
  const name = o.network ?? 'mainnet';
  const datadir = name === 'mainnet' ? base : join(base, name);
  mkdirSync(datadir, { recursive: true, mode: 0o700 });

  let regtest = {};
  if (name === 'regtest') {
    const f = join(datadir, 'regtest.json');
    let saved = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
    const genesisTime = o.regtestgenesis !== undefined ? num(o.regtestgenesis, 0, 'regtestgenesis', 1) : saved?.genesisTime ?? Math.floor(Date.now() / 1000) - 3600;
    if (saved && saved.genesisTime !== genesisTime) throw new Error(`regtest data in ${datadir} was created with genesis ${saved.genesisTime}`);
    if (!saved) { saved = { genesisTime }; writeFileAtomic(f, JSON.stringify(saved)); }
    let raiz = null;
    if (o.regtestraiz !== undefined) {
      const v = String(o.regtestraiz).split(',').map(Number);
      if (v.length !== 3 || v.some((x) => !Number.isSafeInteger(x) || x < 1) || v[2] > v[1]) throw new Error('-regtestraiz must be start,window,threshold');
      raiz = { inicio: v[0], janela: v[1], limiar: v[2] };
    }
    regtest = { raiz, genesisTime, maturity: num(o.regtestmaturity, 100, 'regtestmaturity', 1, 1000) };
  }
  const net = networkParams(name, regtest);

  let relays = o.relay ?? [...DEFAULT_RELAYS[name]];
  if (o.addrelay) relays = [...new Set([...relays, ...o.addrelay])];
  for (const r of relays) if (!/^wss?:\/\/[^\s]+$/i.test(r)) throw new Error(`invalid relay URL ${r}`);
  if (name !== 'regtest' && relays.some((r) => r.startsWith('ws://'))) throw new Error('Public networks need wss:// relays');

  const rpcbind = o.rpcbind ?? '127.0.0.1';
  const rpcallowip = o.rpcallowip ?? ['127.0.0.1/32', '::1'];
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(rpcbind);
  if (!loopback && !o.rpcallowip) throw new Error('-rpcbind on a non-loopback address requires -rpcallowip');
  if (!loopback && !o.rpcpassword && !(o.rpcauth?.length)) throw new Error('-rpcbind on a non-loopback address requires -rpcuser/-rpcpassword or -rpcauth');
  if ((o.rpcuser && !o.rpcpassword) || (!o.rpcuser && o.rpcpassword)) throw new Error('-rpcuser and -rpcpassword go together');
  if (o.rpcpassword && o.rpcpassword.length < 16) throw new Error('-rpcpassword must have at least 16 characters');

  const ROLES = new Set(['read', 'send', 'admin']);
  const roles = new Map();
  for (const spec of o.rpcrole ?? []) {
    const i = spec.lastIndexOf(':');
    const user = spec.slice(0, i), role = spec.slice(i + 1);
    if (i <= 0 || !ROLES.has(role)) throw new Error(`invalid -rpcrole ${spec} (expected <user>:read|send|admin)`);
    roles.set(user, role);
  }
  const rpcauth = (o.rpcauth ?? []).map((spec) => {
    const m = /^([^:$]+):([0-9a-fA-F]{16,})\$([0-9a-fA-F]{64})$/.exec(spec);
    if (!m) throw new Error(`invalid -rpcauth ${spec.split(':')[0]} (expected <user>:<salt>$<hmac>)`);
    return { user: m[1], salt: m[2], hmac: m[3].toLowerCase(), role: roles.get(m[1]) ?? 'admin' };
  });
  for (const u of roles.keys()) if (!rpcauth.some((a) => a.user === u)) throw new Error(`-rpcrole for ${u} without a matching -rpcauth`);
  if (new Set(rpcauth.map((a) => a.user)).size !== rpcauth.length) throw new Error('duplicate -rpcauth user');
  if (o.rpcuser && rpcauth.some((a) => a.user === o.rpcuser)) throw new Error('-rpcuser is also an -rpcauth user');

  const feeRate = o.paytxfee !== undefined ? Number(parseAmount(o.paytxfee, { allowZero: true })) : 0;
  const minFee = o.mintxfee !== undefined ? Number(parseAmount(o.mintxfee, { allowZero: true })) : 0;

  return {
    net,
    datadir,
    relays,
    bootstrap: o.bootstrap ? resolve(o.bootstrap) : null,
    publishGapMs: num(o.publishgap, 600, 'publishgap', 0, 60_000),
    verifyThreads: num(o.verifythreads, Math.max(0, Math.min(8, availableParallelism() - 1)), 'verifythreads', 0, 64),
    disablewallet: flag(o.disablewallet),
    watchonly: flag(o.watchonly),
    restorePhraseFile: o.restorephrasefile ? resolve(o.restorephrasefile) : null,
    minRelays: num(o.minrelays, name === 'regtest' ? 1 : 2, 'minrelays', 1, 64),
    maxTipAge: num(o.maxtipage, 7200, 'maxtipage', 60, 10_000_000),
    reorgAlertDepth: num(o.reorgalertdepth, 3, 'reorgalertdepth', 1, 10_000),
    reorgAlertWindow: num(o.reorgalertwindow, 3600, 'reorgalertwindow', 1, 10_000_000),
    restoreWait: num(o.restorewait, 120, 'restorewait', 0, 86_400),
    reverify: flag(o.reverify),
    relayClaimWindow: num(o.relayclaimwindow, 3600, 'relayclaimwindow', 60, 86_400),
    walletPassphraseFile: o.walletpassphrasefile ? resolve(o.walletpassphrasefile) : null,
    requireEncryptedWallet: name !== 'regtest' && !flag(o.insecureplaintextwallet),
    walletPolicy: {
      spendMinConf: num(o.spendminconf, 10, 'spendminconf', 1, 10_000),
      spendUnverified: flag(o.spendunverified),
      maxInputs: num(o.maxtxinputs, 40, 'maxtxinputs', 1, 50),
      feeRate, minFee,
      fixedPool: num(o.fixedpool, 20, 'fixedpool', 1, 1000),
      keypool: num(o.keypool, 1000, 'keypool', 10, 1_000_000),
    },
    rpc: {
      bind: rpcbind,
      port: num(o.rpcport, DEFAULT_RPC_PORT[name], 'rpcport', 0, 65535),
      user: o.rpcuser ?? null,
      password: o.rpcpassword ?? null,
      allowIps: rpcallowip,
      auth: rpcauth,
      cookieFile: join(datadir, '.cookie'),
      maxBody: num(o.rpcmaxbody, 4_000_000, 'rpcmaxbody', 1024, 64_000_000),
      workQueue: num(o.rpcworkqueue, 64, 'rpcworkqueue', 1, 10_000),
      batchBudgetMs: num(o.rpcbatchbudget, 30_000, 'rpcbatchbudget', 1_000, 600_000),
    },
    debug: flag(o.debug),
  };
}
