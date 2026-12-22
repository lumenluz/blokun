// Falha se um PR que mexe em dinheiro não explicar a decisão. Uso: node tools/conferir-pr.mjs <evento.json> <arquivos.txt>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SENSIVEL = /^(src\/core\/|src\/pool\/|miner\/|relay\/|node\/lib\/|node\/blokun-signer\.mjs|src\/ui\/(mining-addresses|native-pool-download|online-payment)\.js)/;

export function conferir(corpo, arquivos) {
  const tocados = arquivos.filter((a) => SENSIVEL.test(a));
  if (!tocados.length) return { ok: true, motivo: 'nenhum arquivo ligado a dinheiro' };
  const secao = /^##+\s*Decis(?:ões|oes) sobre dinheiro[ \t]*\r?\n([\s\S]*?)(?=^##+\s|(?![\s\S]))/im.exec(corpo ?? '');
  const texto = (secao?.[1] ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!texto) return { ok: false, motivo: `preencha a seção "## Decisões sobre dinheiro" (arquivos: ${tocados.slice(0, 5).join(', ')})` };
  return { ok: true, motivo: `decisão registrada: ${texto.split('\n')[0].slice(0, 120)}` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const evento = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const r = conferir(evento.pull_request?.body, readFileSync(process.argv[3], 'utf8').split('\n').filter(Boolean));
  console.log((r.ok ? '✓ ' : '✗ ') + r.motivo);
  process.exit(r.ok ? 0 : 1);
}
