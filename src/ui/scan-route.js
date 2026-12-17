// Links diretos da Transparência: blokun.org/#scan/bloco/<altura|hash>, #scan/tx/<txid>, #scan/endereco/<endereço>.
// Só lê o endereço da página; nada aqui mexe na cadeia.
import { NET } from '../core/params.js';

const HEX64 = /^[0-9a-f]{64}$/;
const ALTURA = /^\d{1,9}$/;

/** '#scan…' → visão inicial. Devolve undefined se o link não é da Transparência; null = página inicial. */
export function lerRota(hash) {
  const h = String(hash || '').replace(/^#/, '');
  if (h !== 'scan' && !h.startsWith('scan/')) return undefined;
  const [, tipo = '', valorBruto = ''] = h.split('/');
  let valor = '';
  try { valor = decodeURIComponent(valorBruto).trim().toLowerCase(); } catch { return null; }
  if (tipo === 'bloco' && (ALTURA.test(valor) || HEX64.test(valor))) return { kind: 'block', ref: valor };
  if (tipo === 'tx' && HEX64.test(valor)) return { kind: 'tx', txid: valor };
  if (tipo === 'endereco' && valor.startsWith(NET.hrp) && /^[a-z0-9]{20,120}$/.test(valor)) return { kind: 'addr', text: valor };
  return null;
}

/** Visão → caminho do link ('scan/…'). Bloco da cadeia principal vai pela altura; fora dela, pelo hash. */
export function rotaDe(view, chain) {
  if (!view) return 'scan';
  if (view.kind === 'block') {
    const e = chain?.entries?.get(view.hex);
    return `scan/bloco/${e && chain.best[e.height] === view.hex ? e.height : view.hex}`;
  }
  if (view.kind === 'tx') return `scan/tx/${view.txid}`;
  if (view.kind === 'addr') return `scan/endereco/${view.text}`;
  return 'scan';
}

/** Link completo para compartilhar. Na rede oficial é sempre blokun.org, mesmo aberto pelo arquivo baixado. */
export function linkPublico(rota) {
  const base = NET.id === 'blokun-1' || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)
    ? 'https://blokun.org/' : location.origin + location.pathname;
  return `${base}#${rota}`;
}
