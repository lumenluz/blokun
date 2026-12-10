#!/usr/bin/env node
// LUMEN — servidor estático mínimo para desenvolvimento (sem dependências).
//   node scripts/serve.mjs [porta]
// Use http://localhost:PORTA — "localhost" é contexto seguro, então microfone,
// câmera e Web Crypto funcionam. Para testar no celular pela rede local, prefira
// o arquivo único dist/lumen.html (navegadores exigem HTTPS fora de localhost).

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const PORT = +(process.argv[2] || process.env.PORT || 5173);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.md': 'text/markdown; charset=utf-8' };

createServer(async (req, res) => {
  try {
    let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    if (path.includes('..')) throw new Error('caminho inválido');
    let file = join(ROOT, path || 'index.html');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`LUMEN em http://localhost:${PORT}  (Ctrl+C para sair)`));
