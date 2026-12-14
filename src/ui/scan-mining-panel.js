import { t } from './i18n.js';
import { h } from './dom.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS, leadingMiningSignature, shortMiningKey, scanReplacedBlocks, scanDelayedPayments } from './scan-mining.js';
import { miningGauge, miningPercent as pct } from './mining-gauge.js';
import { watchMiningDistribution } from './mining-distribution.js';

const ALERT_REFRESH_MS = 15_000;

export function scanMiningPanel(ctx, cleanup) {
  const gauge = miningGauge();
  gauge.svg.classList.add('tp-gauge-svg');
  const gaugeValue = h('b', {}, '—');
  const gaugeState = h('span', { class: 'tp-gauge-state' });
  const gaugeLabel = h('small', {});
  const gaugeBox = h('div', { class: 'tp-gauge', role: 'img' }, gauge.svg,
    h('div', { class: 'tp-gauge-read' }, gaugeValue, gaugeState, gaugeLabel));
  const { chain } = ctx;
  let period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  let alertTimer = null;
  const initiallyOpen = ctx.openMiningDistribution || globalThis.matchMedia?.('(min-width: 1280px)').matches;
  ctx.openMiningDistribution = false;
  let tip = chain.tip, lastReorg = 0, reorgs = 0;

  const badge = h('span', { class: 'tp-mining-alert', role: 'status', hidden: true });
  const summary = h('summary', {}, h('span', {}, t('Distribuição da mineração')), badge);
  const results = h('div', { class: 'tp-mining-results' });
  const coverage = h('p', { class: 'tp-mining-note', role: 'status' });
  const sigNote = h('p', { class: 'tp-mining-note', hidden: true });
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
      distribution.changePeriod();
    },
  }, t(label)));
  const details = h('details', { class: 'tp-mining', open: initiallyOpen ? '' : null }, summary,
    h('div', { class: 'tp-mining-body' },
      h('div', { class: 'tp-mining-controls', role: 'group', 'aria-label': t('Período da mineração') }, controls),
      gaugeBox, results, sigNote, coverage, alerts,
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

  function paint(blocks, data, loading) {
    const metric = (label, value) => h('div', {}, h('b', {}, data.attributed ? pct(value) : '—'), h('span', {}, t(label)));
    const figures = h('div', { class: 'tp-mining-figures' },
      metric(t('2 maiores'), data.top2), metric(t('3 maiores'), data.top3), metric(t('atribuído'), data.attributedShare));
    const sources = data.sources.slice(0, 3).map(({ key, share }) => h('li', {},
      h('code', { title: key }, shortMiningKey(key)),
      h('span', { class: 'tp-bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${share}%` } })),
      h('b', {}, pct(share))));
    const top = data.sources[0];
    const band = gauge.set(top?.share);
    gaugeValue.textContent = top ? pct(top.share) : '—';
    gaugeState.textContent = top ? t(band.label) : t('sem dados');
    gaugeState.style.color = top ? band.color : '';
    const label = t('maior chave');
    gaugeLabel.textContent = top ? `${label} · ${shortMiningKey(top.key)}` : label;
    gaugeBox.setAttribute('aria-label', top ? t('{label} com {percent} do trabalho: {level}', {
      label, percent: pct(top.share), level: t(band.label),
    }) : t('Sem dados de concentração'));

    const sig = leadingMiningSignature(blocks);
    sigNote.hidden = !sig;
    sigNote.textContent = sig ? t('Assinatura na coinbase: {label} em {percent} do trabalho do período (pode ser um único operador ou vários usando o mesmo minerador).',
      { label: sig.key, percent: pct(sig.share) }) : '';
    results.replaceChildren(figures);
    if (sources.length) results.append(h('ol', { class: 'tp-mining-sources', 'aria-label': t('Chaves com mais trabalho atribuído') }, sources));
    const status = loading ? t(' · conferindo anúncios…') : !ctx.net?.connected ? t(' · sem conexão') : '';
    const message = blocks.length
      ? t('{attributed} de {total} blocos atribuídos', { attributed: data.attributed, total: blocks.length }) + status
      : t('Sem blocos no período');
    if (coverage.textContent !== message) coverage.textContent = message;
  }

  const distribution = watchMiningDistribution(ctx, () => period, paint, cleanup);
  details.addEventListener('toggle', () => {
    if (alertTimer === null) return;
    if (details.open) distribution.resume();
    else distribution.pause();
  });
  cleanup.add(chain.onChange(() => {
    const replaced = scanReplacedBlocks(chain, tip);
    tip = chain.tip;
    if (replaced) { reorgs++; lastReorg = replaced; }
    if (alertTimer !== null) paintAlerts();
  }));
  const pause = () => {
    clearInterval(alertTimer);
    alertTimer = null;
    distribution.pause();
  };
  cleanup.add(pause);
  return {
    element: details,
    resume() {
      if (alertTimer === null) alertTimer = setInterval(paintAlerts, ALERT_REFRESH_MS);
      paintAlerts();
      if (details.open) distribution.resume();
    },
    pause,
  };
}
