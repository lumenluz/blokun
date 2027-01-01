// Gera uma cópia do app (dist/) apontando só para o relay local do simulador.
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
export function buildSim(relayUrl, out = new URL('../sim/www/', import.meta.url)) {
  const dist = new URL('../dist/', import.meta.url);
  mkdirSync(out, { recursive: true });
  cpSync(dist, out, { recursive: true });
  for (const name of ['index.html', 'blokun.html']) {
    const f = new URL(name, out);
    let s = readFileSync(f, 'utf8');
    const before = s.length;
    s = s.replace(/\[\s*'wss:\/\/relay\.blokun\.org',\s*'wss:\/\/relay\.damus\.io',\s*'wss:\/\/nos\.lol',\s*'wss:\/\/relay\.primal\.net'\s*\]/, `['${relayUrl}']`);
    if (s.length === before) throw new Error('lista de relays não encontrada no pacote: rode npm run build');
    // a pool, o mercado e a galeria têm endereço próprio: sem trocar todos, o simulador mandaria listas de teste ao relay de verdade
    s = s.replace(/wss:\/\/relay2?\.blokun\.org/g, relayUrl);
    s = s.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''); // só no simulador: a lista mudou
    writeFileSync(f, s);
  }
  writeFileSync(new URL('sw.js', out), 'self.addEventListener("fetch",()=>{});');
  return out;
}
