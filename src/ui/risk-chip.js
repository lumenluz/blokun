import { h } from './dom.js';
import { t } from './i18n.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS } from './scan-mining.js';
import { watchMiningDistribution } from './mining-distribution.js';
import { miningGauge, miningPercent } from './mining-gauge.js';

export function riskChip(ctx, onOpen, cleanup) {
  const period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  const periodLabel = MINING_PERIODS.find(([value]) => value === period)[1];
  const gauge = miningGauge();
  const percent = h('b', {}, '—');
  const caption = h('small', {}, `${t('Concentração')} · ${t(periodLabel)}`);
  const chip = h('button', {
    type: 'button', class: 'risk-chip', title: t('Ver distribuição da mineração na Transparência'),
    onclick: onOpen,
  }, h('span', { class: 'risk-dial' }, gauge.svg), h('span', { class: 'risk-text' }, percent, caption));

  function paint(_blocks, data) {
    const top = data.sources[0];
    const { level } = gauge.set(top?.share);
    chip.dataset.level = level;
    percent.textContent = top ? miningPercent(top.share) : '—';
  }

  watchMiningDistribution(ctx, () => period, paint, cleanup).resume();
  return chip;
}
