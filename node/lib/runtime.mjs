// blokund · process runtime setup shared by the daemon, the CLI tools and the tests.
//
// The consensus code in src/core is the same code the Blokun app runs in the browser. It expects
// two globals that the browser build provides: the bundled Schnorr library (Nostr transport
// envelopes) and, optionally, a signature verification pool. This module installs them in Node.

import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';

let installed = false;

/** Loads the vendored noble Schnorr library as `globalThis.nobleSchnorr` (idempotent). */
export function installRuntime() {
  if (installed) return;
  if (!globalThis.nobleSchnorr) {
    const url = new URL('../../src/vendor/noble-schnorr.js', import.meta.url);
    globalThis.nobleSchnorr = runInThisContext(`${readFileSync(url, 'utf8')}\n;nobleSchnorr;`, { filename: 'noble-schnorr.js' });
  }
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('blokund requires Node.js 22 or newer (global WebSocket client).');
  }
  installed = true;
}

/** Refuses to run consensus-critical tools when test-only overrides are present in the environment. */
export function assertNoTestOverrides(networkName) {
  const keys = ['BLOKUN_TEST_NET', 'BLOKUN_TEST_GENESIS', 'BLOKUN_TEST_POW', 'BLOKUN_TEST_MATURITY'];
  const present = keys.filter((k) => process.env[k] !== undefined);
  if (present.length && networkName !== 'regtest') {
    throw new Error(`Refusing to start on ${networkName}: test-only variables are set (${present.join(', ')}). Unset them.`);
  }
}
