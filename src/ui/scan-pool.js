import { language, t } from './i18n.js';
// Pool Blokun na Transparência: blocos achados, quanto foi aos mineradores e quanto foi à taxa de 2%,
// tudo lido da própria cadeia; força e participantes da última meia hora vêm do relay da pool.
import { h } from './dom.js';
import { formatPaymentAmount } from './payment-locale.js';
import { toHex } from '../core/bytes.js';
import { compactToTarget } from '../core/block.js';
import { addressFromText } from '../core/address.js';
import { TAXA_RAIZES, TAXA_TEXTO_COMPLETO } from '../pool/taxa.js';
import { POOL_RELAYS, KIND_PARTE } from '../pool/transporte.js';

const ZERO = '0'.repeat(64);
const n = (v) => Number(v).toLocaleString(language());
const rate = (v) => v >= 1e6 ? `${(v / 1e6).toLocaleString(language(), { maximumFractionDigits: 2 })} MH/s` : v >= 1e3 ? `${(v / 1e3).toLocaleString(language(), { maximumFractionDigits: 1 })} kH/s` : `${Math.round(v)} H/s`;
let taxaSet = null;
async function enderecosTaxa() {
  if (taxaSet) return taxaSet;
  const out = new Set();
  for (const line of TAXA_TEXTO_COMPLETO().split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    try { out.add(toHex(await addressFromText(t))); } catch {}
  }
  for (const r of TAXA_RAIZES) out.add(toHex(r.addr));
  return (taxaSet = out);
}
const ehPool = (e) => { const x = e?.txs?.[0]?.tx?.coinbase?.extra; return !!x && x[0] === 66 && x[1] === 75 && x[2] === 80 && x[3] === 49; };

function resumoCadeia(chain, taxa) {
  let blocos = 0, total = 0, taxaPaga = 0, semDono = 0, pagamentos = 0, ultimo = null;
  for (let i = 1; i <= chain.height; i++) {
    const e = chain.entryAt(i); if (!ehPool(e)) continue;
    blocos++; ultimo = i;
    for (const o of e.txs[0].tx.outputs) {
      const a = toHex(o.addr); total += o.value;
      if (taxa.has(a)) taxaPaga += o.value; else if (a === ZERO) semDono += o.value; else pagamentos++;
    }
  }
  return { blocos, total, taxaPaga, semDono, mineradores: total - taxaPaga - semDono, pagamentos, ultimo };
}

// Lê as partes da última meia hora direto dos relays da pool (sem login, só leitura). Junta os dois
// (sem repetir) para a conta não zerar se um deles estiver atrás do outro.
function partesDoRelay(url, tag, desde) {
  return new Promise((resolve) => {
    let ws; const evs = [];
    const fim = (r) => { try { ws?.close(); } catch {} resolve(r); };
    const t = setTimeout(() => fim(null), 12_000);
    try { ws = new WebSocket(url); } catch { clearTimeout(t); return resolve(null); }
    ws.onopen = () => ws.send(JSON.stringify(['REQ', 'f', { kinds: [KIND_PARTE], '#t': [tag], since: desde, limit: 2000 }]));
    ws.onerror = () => { clearTimeout(t); fim(null); };
    ws.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; }
      if (d[0] === 'EVENT' && d[2]?.content) evs.push(d[2]);
      if (d[0] === 'EOSE') { clearTimeout(t); fim(evs); }
    };
  });
}

async function forcaAoVivo(tag) {
  const desde = Math.floor(Date.now() / 1000) - 1800;
  const respostas = await Promise.all(POOL_RELAYS.map((url) => partesDoRelay(url, tag, desde)));
  if (respostas.every((r) => r === null)) return null;
  const porId = new Map();
  for (const r of respostas) for (const e of r || []) if (!porId.has(e.id)) porId.set(e.id, e);
  // a mesma parte pode chegar com envelopes diferentes: conta cada cabeçalho uma vez só
  let trabalho = 0; const raizes = new Set(), cabecalhos = new Set();
  for (const e of porId.values()) {
    try {
      const b = Uint8Array.from(atob(e.content), (c) => c.charCodeAt(0));
      const cab = toHex(b.slice(1, 82));
      if (cabecalhos.has(cab)) continue;
      cabecalhos.add(cab);
      let o = 82; const lc = (b[o] << 8) | b[o + 1]; o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr + 2;
      const bits = ((b[o + 69] << 24) | (b[o + 70] << 16) | (b[o + 71] << 8) | b[o + 72]) >>> 0;
      trabalho += Number((1n << 256n) / (compactToTarget(bits) + 1n));
      raizes.add(toHex(b.slice(o + 37, o + 69)));
    } catch {}
  }
  return { forca: trabalho / 1800, participantes: raizes.size, partes: cabecalhos.size };
}

export function scanPoolPanel(ctx, cleanup) {
  const { chain } = ctx;
  const cel = (label) => { const b = h('b', {}, '—'); return [b, h('div', {}, b, h('span', {}, label))]; };
  const [forca, cForca] = cel(t('força agora (30 min)')), [part, cPart] = cel(t('mineradores ativos'));
  const [blocos, cBlocos] = cel(t('blocos achados')), [miner, cMiner] = cel(t('pago aos mineradores'));
  const [taxa, cTaxa] = cel(t('taxa de 2% (fundador)')), [pags, cPags] = cel(t('pagamentos feitos'));
  const nota = h('p', { class: 'tp-mining-note' });
  const details = h('details', { class: 'tp-mining tp-pool', open: typeof matchMedia === 'function' && matchMedia('(min-width: 1280px)').matches ? '' : null },
    h('summary', {}, h('span', {}, 'Pool Blokun')),
    h('div', { class: 'tp-mining-body' },
      h('div', { class: 'tp-mining-figures' }, cForca, cPart, cBlocos),
      h('div', { class: 'tp-mining-figures' }, cMiner, cTaxa, cPags), nota,
      h('p', { class: 'tp-mining-note' }, t('Lido da própria cadeia: cada bloco da pool mostra quanto foi para cada minerador e quanto foi para a taxa. Força e mineradores ativos vêm do relay da pool.'))));
  let vivo = 0, timer = null;
  async function pintar() {
    if (!details.isConnected) return;
    const r = resumoCadeia(chain, await enderecosTaxa());
    blocos.textContent = n(r.blocos);
    miner.textContent = r.blocos ? `${formatPaymentAmount(r.mineradores, 2)} BLUN` : '—';
    taxa.textContent = r.blocos ? `${formatPaymentAmount(r.taxaPaga, 2)} BLUN` : '—';
    pags.textContent = n(r.pagamentos);
    nota.textContent = r.blocos ? t('Último bloco da pool: #{height}.', { height: n(r.ultimo) }) +
      (r.semDono ? ' ' + t('{amount} BLUN sem dono (sobras abaixo do mínimo).', { amount: formatPaymentAmount(r.semDono, 4) }) : '') : t('A pool ainda não achou bloco.');
    if (!details.open || document.hidden || Date.now() - vivo < 60_000) return;
    vivo = Date.now();
    const v = await forcaAoVivo(chain.net.id);
    forca.textContent = v ? rate(v.forca) : t('sem conexão');
    part.textContent = v ? n(v.participantes) : '—';
  }
  details.addEventListener('toggle', () => void pintar());
  cleanup.add(chain.onChange(() => void pintar()));
  const pause = () => { clearInterval(timer); timer = null; };
  cleanup.add(pause);
  return { element: details, resume() { if (!timer) timer = setInterval(() => void pintar(), 30_000); void pintar(); }, pause };
}
