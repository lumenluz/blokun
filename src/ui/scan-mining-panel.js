import { language, t } from './i18n.js';
import { h } from './dom.js';
import { scanMiningWindow, scanPublicationKeys, scanMiningDistribution, scanReplacedBlocks, scanDelayedPayments, scanBlockSignature, SHARED_SIGNATURES } from './scan-mining.js';

const WINDOWS = [[30, '30 blocos'], [100, '100 blocos'], ['day', '24 h']];
const QUERY_BATCH = 24;
const MAX_QUERIED = 288;
const REFRESH_MS = 15_000;
const pct = value => `${value.toLocaleString(language(), { maximumFractionDigits: 1 })}%`;

// Medidor da concentração: o ponteiro marca a fatia da maior chave (risco de 51%).
const FAIXAS = [[0, 25, '#3fcf8e', 'Saudável'], [25, 40, '#e8c547', 'Atenção'], [40, 50, '#f0883e', 'Alerta'], [50, 60, '#e5484d', 'Risco de 51%']];
const ESCALA = 60; // acima de 60% o ponteiro encosta no fim do vermelho
const ponto = (v, r) => { const a = Math.PI * (1 - Math.min(v, ESCALA) / ESCALA); return [100 + r * Math.cos(a), 100 - r * Math.sin(a)]; };
const arco = (de, ate, r) => { const [x1, y1] = ponto(de, r), [x2, y2] = ponto(ate, r); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
function medidor() {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const svg = el('svg', { viewBox: '0 0 200 116', class: 'tp-gauge-svg', 'aria-hidden': 'true' });
  svg.append(el('path', { d: arco(0, ESCALA, 80), stroke: '#ffffff0d', 'stroke-width': 18, fill: 'none' }));
  for (const [de, ate, cor] of FAIXAS) svg.append(el('path', { d: arco(de + 0.6, ate - 0.6, 80), stroke: cor, 'stroke-width': 10, fill: 'none', opacity: 0.88 }));
  for (const v of [25, 40, 50]) { const [x1, y1] = ponto(v, 66), [x2, y2] = ponto(v, 70); svg.append(el('line', { x1, y1, x2, y2, stroke: '#ffffff55', 'stroke-width': 1.2 })); }
  const ponteiro = el('g', { class: 'tp-gauge-needle' });
  ponteiro.append(el('path', { d: 'M100 31 L103.2 100 L96.8 100 Z', fill: '#ece9e2' }));
  svg.append(ponteiro, el('circle', { cx: 100, cy: 100, r: 7, fill: '#14171b', stroke: '#ece9e2', 'stroke-width': 2 }));
  const valor = h('b', {}, '—'), estado = h('span', { class: 'tp-gauge-state' }, ''), quem = h('small', {}, t('maior chave'));
  const box = h('div', { class: 'tp-gauge', role: 'img' }, svg, h('div', { class: 'tp-gauge-read' }, valor, estado, quem));
  return {
    box,
    set(share, key, label = t('maior chave')) {
      const v = Math.max(0, Math.min(100, share || 0));
      ponteiro.style.transform = `rotate(${(-90 + Math.min(v, ESCALA) * 180 / ESCALA).toFixed(1)}deg)`;
      const f = (v >= 50 ? FAIXAS[3] : FAIXAS.find(([de, ate]) => v >= de && v < ate));
      valor.textContent = key ? pct(v) : '—';
      estado.textContent = key ? t(f[3]) : t('sem dados');
      estado.style.color = key ? f[2] : '';
      quem.textContent = key ? `${label} · ${key.length > 20 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key}` : t('maior chave');
      box.setAttribute('aria-label', key ? t('{label} com {percent} do trabalho: {level}', { label, percent: pct(v), level: t(f[3]) }) : t('Sem dados de concentração'));
    },
  };
}

export function scanMiningPanel(ctx, cleanup) {
  const gauge = medidor();
  const { chain } = ctx;
  const cache = new Map();
  let period = 30, timer = null, request = null;
  let tip = chain.tip, lastReorg = 0, reorgs = 0;

  const badge = h('span', { class: 'tp-mining-alert', role: 'status', hidden: true });
  const summary = h('summary', {}, h('span', {}, t('Distribuição da mineração')), badge);
  const results = h('div', { class: 'tp-mining-results' });
  const coverage = h('p', { class: 'tp-mining-note', role: 'status' });
  const sigNote = h('p', { class: 'tp-mining-note' });
  const reorg = h('span', {});
  const pending = h('span', {});
  const alerts = h('div', { class: 'tp-mining-alerts' }, reorg, pending);
  const controls = WINDOWS.map(([value, label]) => h('button', {
    type: 'button', 'aria-pressed': String(value === period),
    onclick: () => {
      if (value === period) return;
      period = value;
      controls.forEach((control, index) => control.setAttribute('aria-pressed', String(WINDOWS[index][0] === period)));
      cancel();
      update();
    },
  }, t(label)));
  const details = h('details', { class: 'tp-mining', open: typeof matchMedia === 'function' && matchMedia('(min-width: 1280px)').matches ? '' : null }, summary,
    h('div', { class: 'tp-mining-body' },
      h('div', { class: 'tp-mining-controls', role: 'group', 'aria-label': t('Período da mineração') }, controls),
      results, sigNote, coverage, alerts,
      h('p', { class: 'tp-mining-note' }, t('Origem estimada por chaves de anúncios Nostr assinados e pela assinatura escrita em cada bloco. As assinaturas comuns (Blokun, Pool Blokun) são de muitos mineradores e não entram na conta.'))));

  function paintAlerts() {
    const aged = scanDelayedPayments(chain);
    const minutes = Math.ceil(chain.net.blockTime * 2 / 60);
    reorg.textContent = reorgs
      ? t(reorgs === 1 ? '{count} reorganização nesta sessão' : '{count} reorganizações nesta sessão', { count: reorgs }) +
        ' · ' + t(lastReorg === 1 ? '{count} bloco substituído na última' : '{count} blocos substituídos na última', { count: lastReorg })
      : t('0 reorganizações nesta sessão');
    pending.textContent = t(aged === 1 ? '{count} pagamento em espera neste aparelho há {minutes} min ou mais'
      : '{count} pagamentos em espera neste aparelho há {minutes} min ou mais', { count: aged, minutes });
    const notice = [reorgs ? t('Reorganização observada') : '', aged ? t('Pagamentos em espera') : ''].filter(Boolean).join(' · ');
    if (badge.textContent !== notice) badge.textContent = notice;
    badge.hidden = !notice;
  }

  function paint(blocks) {
    const keys = new Map(blocks.map(block => [block.hex, cache.get(block.hex)?.key]));
    const data = scanMiningDistribution(blocks, keys);
    const metric = (label, value) => h('div', {}, h('b', {}, data.attributed ? pct(value) : '—'), h('span', {}, t(label)));
    const figures = h('div', { class: 'tp-mining-figures' },
      metric(t('2 maiores'), data.top2), metric(t('3 maiores'), data.top3), metric(t('atribuído'), data.attributedShare));
    const sources = data.sources.slice(0, 3).map(({ key, share }) => h('li', {},
      h('code', { title: key }, `${key.slice(0, 8)}…${key.slice(-6)}`),
      h('span', { class: 'tp-bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${share}%` } })),
      h('b', {}, pct(share))));
    // Mede também pela assinatura do bloco: várias chaves com o mesmo programa podem ser um dono só.
    const sigs = new Map();
    for (const block of blocks) { const sig = scanBlockSignature(block); if (!SHARED_SIGNATURES.has(sig)) sigs.set(block.hex, sig); }
    const bySig = scanMiningDistribution(blocks, sigs);
    const sigTop = bySig.sources[0], keyTop = data.attributed ? data.sources[0] : null;
    const sigShare = sigTop ? sigTop.share : 0;
    if (sigTop && sigShare > (keyTop?.share || 0)) gauge.set(sigShare, sigTop.key, t('maior assinatura'));
    else gauge.set(keyTop?.share, keyTop?.key || null, t('maior chave'));
    sigNote.textContent = sigTop ? t('Por assinatura: {label} com {percent} do trabalho do período · por chave: {keyPercent}. O medidor mostra o maior dos dois.',
      { label: sigTop.key, percent: pct(sigShare), keyPercent: keyTop ? pct(keyTop.share) : '—' }) : '';
    results.replaceChildren(gauge.box, figures);
    if (sources.length) results.append(h('ol', { class: 'tp-mining-sources', 'aria-label': t('Chaves com mais trabalho atribuído') }, sources));
    const status = request ? t(' · conferindo anúncios…') : !ctx.net?.connected ? t(' · sem conexão') : '';
    const message = blocks.length
      ? t('{attributed} de {total} blocos atribuídos', { attributed: data.attributed, total: blocks.length }) + status
      : t('Sem blocos no período');
    if (coverage.textContent !== message) coverage.textContent = message;
  }

  function cancel() {
    request?.abort();
    request = null;
  }

  async function load(blocks, net) {
    const controller = new AbortController();
    request = controller;
    try {
      for (let i = 0; i < blocks.length; i += QUERY_BATCH) {
        if (!net.connected) break;
        const batch = blocks.slice(i, i + QUERY_BATCH);
        const events = await net.readBlockPublications(batch, controller.signal);
        const keys = await scanPublicationKeys(events, batch, chain.net.id, controller.signal);
        if (controller.signal.aborted) return;
        for (const block of batch) {
          cache.delete(block.hex);
          cache.set(block.hex, { key: keys.get(block.hex), at: Date.now() });
        }
        while (cache.size > MAX_QUERIED * 2) cache.delete(cache.keys().next().value);
        paint(scanMiningWindow(chain, period));
      }
    } finally {
      if (request === controller) {
        request = null;
        paint(scanMiningWindow(chain, period));
      }
    }
  }

  function update() {
    if (!details.isConnected) return;
    paintAlerts();
    if (!details.open || document.hidden) return;
    const blocks = scanMiningWindow(chain, period);
    const net = ctx.net;
    if (!request && net?.connected) {
      const now = Date.now();
      const needed = blocks.slice(0, MAX_QUERIED).filter(block => {
        const old = cache.get(block.hex);
        return !old || now - old.at >= (old.key ? 10 * 60_000 : 2 * 60_000);
      });
      if (needed.length) void load(needed, net).catch(() => {});
    }
    paint(blocks);
  }

  details.addEventListener('toggle', () => {
    if (!details.open) cancel();
    update();
  });
  const wake = () => {
    if (document.hidden) cancel();
    else update();
  };
  document.addEventListener('visibilitychange', wake);
  cleanup.add(chain.onChange(() => {
    const replaced = scanReplacedBlocks(chain, tip);
    tip = chain.tip;
    if (replaced) { reorgs++; lastReorg = replaced; }
    update();
  }));
  const pause = () => { clearInterval(timer); timer = null; cancel(); };
  cleanup.add(() => { pause(); document.removeEventListener('visibilitychange', wake); });
  return {
    element: details,
    resume() {
      if (timer === null) timer = setInterval(update, REFRESH_MS);
      update();
    },
    pause,
  };
}
