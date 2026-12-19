// SBOM (CycloneDX 1.5, JSON) do pacote do blokund: o próprio nó, as bibliotecas vendorizadas (com versão e
// licença) e cada arquivo do pacote com SHA-256. O nó não tem dependências npm: o que ele executa está aqui.
//
// Uso: node tools/blokund-sbom.mjs <pasta-do-pacote-extraído> <versão> <commit> > blokund-<versão>.cdx.json
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const [dir, version, commit] = process.argv.slice(2);
if (!dir || !version || !commit) { console.error('uso: node tools/blokund-sbom.mjs <pasta> <versão> <commit>'); process.exit(2); }

const files = [];
(function walk(d) {
  for (const name of readdirSync(d).sort()) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p); else files.push(p);
  }
})(dir);
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// Bibliotecas de terceiros copiadas para src/vendor (versão lida do cabeçalho de cada arquivo).
const VENDOR = [
  { file: 'src/vendor/noble-schnorr.js', name: '@noble/curves (schnorr secp256k1)', license: 'MIT', purl: 'pkg:npm/%40noble/curves', re: /noble-curves (\d+\.\d+\.\d+)/ },
  { file: 'src/vendor/noble-argon2.js', name: '@noble/hashes (argon2id)', license: 'MIT', purl: 'pkg:npm/%40noble/hashes', re: /@noble\/hashes (\d+\.\d+\.\d+)/ },
  { file: 'src/vendor/noble-argon2-src.js', name: '@noble/hashes (argon2id, worker source)', license: 'MIT', purl: 'pkg:npm/%40noble/hashes', re: /@noble\/hashes (\d+\.\d+\.\d+)/ },
  { file: 'src/vendor/jsQR.js', name: 'jsQR', license: 'Apache-2.0', purl: 'pkg:npm/jsqr', re: /jsQR v?(\d+\.\d+\.\d+)/i },
  { file: 'src/vendor/qrcode.js', name: 'qrcode-generator', license: 'MIT', purl: 'pkg:npm/qrcode-generator', re: /qrcode-generator v?(\d+\.\d+\.\d+)/i },
];
const libraries = [];
for (const v of VENDOR) {
  const p = files.find((f) => relative(dir, f).endsWith(v.file));
  if (!p) continue;
  const head = readFileSync(p, 'utf8').slice(0, 400);
  const ver = v.re.exec(head)?.[1] ?? null;
  libraries.push({
    type: 'library', 'bom-ref': `vendor:${v.file}`, name: v.name, ...(ver ? { version: ver, purl: `${v.purl}@${ver}` } : {}),
    licenses: [{ license: { id: v.license } }], hashes: [{ alg: 'SHA-256', content: sha(p) }],
    properties: [{ name: 'blokun:path', value: v.file }, { name: 'blokun:copied', value: 'vendored (no npm install)' }],
  });
}

const bom = {
  bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
  metadata: {
    component: {
      type: 'application', 'bom-ref': 'blokund', name: 'blokund', version,
      description: 'Blokun full node for exchanges (JSON-RPC compatible with Bitcoin Core)',
      licenses: [{ license: { id: 'MIT' } }],
      externalReferences: [{ type: 'vcs', url: `https://github.com/lumenluz/blokun/tree/${commit}` }],
      properties: [{ name: 'blokun:commit', value: commit }, { name: 'blokun:runtime', value: 'Node.js >= 22.13 (no npm dependencies)' }],
    },
  },
  components: [
    ...libraries,
    ...files.map((p) => ({ type: 'file', 'bom-ref': `file:${relative(dir, p)}`, name: relative(dir, p), hashes: [{ alg: 'SHA-256', content: sha(p) }] })),
  ],
  dependencies: [{ ref: 'blokund', dependsOn: libraries.map((l) => l['bom-ref']) }],
};
process.stdout.write(JSON.stringify(bom, null, 2) + '\n');
