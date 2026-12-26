// Runs every blokund test file in sequence; exits non-zero on the first failure.
import { spawnSync } from 'node:child_process';

const files = ['wots-native.test.mjs', 'unit.test.mjs', 'wallet-lock.test.mjs', 'integration.test.mjs', 'custody.test.mjs', 'project-addresses.test.mjs', 'network.test.mjs', 'restart.test.mjs', 'reorg.test.mjs', 'crash.test.mjs', 'raiz.test.mjs', 'deposits.test.mjs', 'cold.test.mjs'];
for (const f of files) {
  const r = spawnSync(process.execPath, ['--no-warnings', new URL(f, import.meta.url).pathname], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`\n✗ ${f} failed`); process.exit(r.status ?? 1); }
}
console.log('\nAll blokund tests passed.');
