import { t } from './i18n.js';
import { h } from './dom.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS, leadingMiningSignature, scanMiningWindow, scanPublicationKeys, scanMiningDistribution, scanReplacedBlocks, scanDelayedPayments } from './scan-mining.js';
import { miningGauge, miningPercent as pct } from './mining-gauge.js';

const QUERY_BATCH = 24;
const MAX_QUERIED = 288;
const REFRESH_MS = 15_000;

export function scanMiningPanel(ctx, cleanup) {
  const gauge = miningGauge();
  gauge.svg.classList.add('tp-gauge-svg');
  const gaugeValue = h('b', {}, '—');
  const gaugeState = h('span', { class: 'tp-gauge-state' });
  const gaugeLabel = h('small', {});
  const gaugeBox = h('div', { class: 'tp-gauge', role: 'img' }, gauge.svg,
    h('div', { class: 'tp-gauge-read' }, gaugeValue, gaugeState, gaugeLabel));
  const { chain } = ctx;
  const cache = new Map();
  let period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  let timer = null, request = null;
  const initiallyOpen = ctx.openMiningDistribution || globalThis.matchMedia?.('(min-width: 1280px)').matches;
  ctx.openMiningDistribution = false;
  let tip = chain.tip, lastReorg = 0, reorgs = 0;

  const badge = h('span', { class: 'tp-mining-alert', role: 'status', hidden: true });
  const summary = h('summary', {}, h('span', {}, t('Distribuição da mineração')), badge);
  const results = h('div', { class: 'tp-mining-results' });
  const coverage = h('p', { class: 'tp-mining-note', role: 'status' });
  const reorg = h('span', {});
  const pending = h('span', {});
  const alerts = h('div', { class: 'tp-mining-alerts' }, reorg, pending);
  const controls = MINING_PERIODS.map(([value, label]) => h('button', {
    type: 'button', 'aria-pressed': String(value === period),
    onclick: () => {
      if (value === period) return;
      period = value;
      ctx.miningPeriod = value;
      controls.forEach((control, index) => control.setAttribute('aria-pressed', String(MINING_PERIODS[index][0] === period)));
      cancel();
      update();
    },
  }, t(label)));
  const details = h('details', { class: 'tp-mining', open: initiallyOpen ? '' : null }, summary,
    h('div', { class: 'tp-mining-body' },
      h('div', { class: 'tp-mining-controls', role: 'group', 'aria-label': t('Período da mineração') }, controls),
      gaugeBox, results, coverage, alerts,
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
    const top = leadingMiningSignature(blocks);
    const band = gauge.set(top?.share);
    gaugeValue.textContent = top ? pct(top.share) : '—';
    gaugeState.textContent = top ? t(band.label) : t('sem dados');
    gaugeState.style.color = top ? band.color : '';
    gaugeLabel.textContent = top ? `${t('maior assinatura')} · ${top.key}` : t('maior assinatura');
    gaugeBox.setAttribute('aria-label', top ? t('Assinatura na coinbase: {label} em {percent} do trabalho do período (pode ser um único operador ou vários usando o mesmo minerador).',
      { label: top.key, percent: pct(top.share) }) : t('Sem dados de concentração'));

    results.replaceChildren(h('div', { class: 'tp-mining-key-label' }, t('Chaves com mais trabalho atribuído')), figures);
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
