import { h } from './dom.js';
import { t } from './i18n.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS, leadingMiningSignature, scanMiningWindow } from './scan-mining.js';
import { miningGauge, miningPercent } from './mining-gauge.js';

export function riskChip(ctx, onOpen, cleanup) {
  const { chain } = ctx;
  const period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  const periodLabel = MINING_PERIODS.find(([value]) => value === period)[1];
  const gauge = miningGauge();
  const line1 = h('b', {});
  const line2 = h('small', {}, t(periodLabel));
  const chip = h('button', {
    type: 'button', class: 'risk-chip', title: t('Ver distribuição da mineração na Transparência'),
    onclick: onOpen,
  }, h('span', { class: 'risk-dial' }, gauge.svg), h('span', { class: 'risk-text' }, line1, line2));

  function paint() {
    const top = leadingMiningSignature(scanMiningWindow(chain, period));
    const { level } = gauge.set(top?.share);
    chip.dataset.level = level;
    line1.textContent = top
      ? t('Assinatura predominante · {label} {percent}', { label: top.key, percent: miningPercent(top.share) })
      : t('Sem dados de concentração');
  }

  cleanup.add(chain.onChange(paint));
  // A janela de 24 h também muda enquanto a ponta da cadeia permanece igual.
  if (period === 'day') {
    const timer = setInterval(() => { if (!document.hidden) paint(); }, 15_000);
    cleanup.add(() => clearInterval(timer));
  }
  paint();
  return chip;
}
