import { h } from './dom.js';
import { t } from './i18n.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS, shortMiningKey } from './scan-mining.js';
import { watchMiningDistribution } from './mining-distribution.js';
import { miningGauge, miningPercent } from './mining-gauge.js';

export function riskChip(ctx, onOpen, cleanup) {
  const period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  const periodLabel = MINING_PERIODS.find(([value]) => value === period)[1];
  const gauge = miningGauge();
  const key = h('span', { class: 'risk-key' });
  const percent = h('span', { class: 'risk-percent' });
  const line1 = h('b', {}, key, ' ', percent);
  const line2 = h('small', {}, `${t('maior chave')} · ${t(periodLabel)}`);
  const chip = h('button', {
    type: 'button', class: 'risk-chip', title: t('Ver distribuição da mineração na Transparência'),
    onclick: onOpen,
  }, h('span', { class: 'risk-dial' }, gauge.svg), h('span', { class: 'risk-text' }, line1, line2));

  function paint(_blocks, data) {
    const top = data.sources[0];
    const { level } = gauge.set(top?.share);
    chip.dataset.level = level;
    key.textContent = top ? shortMiningKey(top.key) : t('Sem dados de concentração');
    percent.textContent = top ? miningPercent(top.share) : '—';
  }

  watchMiningDistribution(ctx, () => period, paint, cleanup).resume();
  return chip;
}
