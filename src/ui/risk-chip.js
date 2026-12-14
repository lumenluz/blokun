import { h } from './dom.js';
import { t } from './i18n.js';
import { DEFAULT_MINING_PERIOD, MINING_PERIODS, leadingMiningSignature, scanMiningWindow } from './scan-mining.js';
import { miningGauge, miningPercent } from './mining-gauge.js';

export function riskChip(ctx, onOpen, cleanup) {
  const { chain } = ctx;
  const period = ctx.miningPeriod ?? DEFAULT_MINING_PERIOD;
  const periodLabel = MINING_PERIODS.find(([value]) => value === period)[1];
  const gauge = miningGauge();
  const signature = h('span', { class: 'risk-signature' });
  const percent = h('span', { class: 'risk-percent' });
  const line1 = h('b', {}, signature, ' ', percent);
  const line2 = h('small', {}, `${t('maior assinatura')} · ${t(periodLabel)}`);
  const chip = h('button', {
    type: 'button', class: 'risk-chip', title: t('Ver distribuição da mineração na Transparência'),
    onclick: onOpen,
  }, h('span', { class: 'risk-dial' }, gauge.svg), h('span', { class: 'risk-text' }, line1, line2));

  function paint() {
    const top = leadingMiningSignature(scanMiningWindow(chain, period));
    const { level } = gauge.set(top?.share);
    chip.dataset.level = level;
    signature.textContent = top?.key ?? t('Sem dados de concentração');
    percent.textContent = top ? miningPercent(top.share) : '';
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
