import { language } from './i18n.js';

const bands = [
  { to: 25, color: '#3fcf8e', level: 'ok', label: 'Concentração observada baixa' },
  { to: 40, color: '#e8c547', level: 'atencao', label: 'Atenção' },
  { to: 50, color: '#f0883e', level: 'alerta', label: 'Alerta' },
  { to: 60, color: '#e5484d', level: 'risco', label: 'Alerta' },
];
const scale = bands.at(-1).to;
const point = (value, radius) => {
  const angle = Math.PI * (1 - value / scale);
  return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 - radius * Math.sin(angle)).toFixed(2)}`;
};
const arc = (from, to, radius) => `M${point(from, radius)}A${radius} ${radius} 0 0 1 ${point(to, radius)}`;

export const miningPercent = value => `${value.toLocaleString(language(), { maximumFractionDigits: 1 })}%`;

export function miningGauge() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 200 116');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path d="${arc(0, scale, 80)}" stroke="#ffffff0d" stroke-width="18" fill="none"/>
    ${bands.map(({ to, color }, i) => `<path d="${arc((bands[i - 1]?.to ?? 0) + 0.6, to - 0.6, 80)}" stroke="${color}" stroke-width="10" fill="none" opacity=".88"/>`).join('')}
    ${bands.slice(0, -1).map(({ to }) => `<path d="M${point(to, 66)}L${point(to, 70)}" stroke="#ffffff55" stroke-width="1.2"/>`).join('')}
    <g class="mining-gauge-needle" visibility="hidden"><path d="M100 31 L103.2 100 L96.8 100 Z" fill="#ece9e2"/></g>
    <circle cx="100" cy="100" r="7" fill="#14171b" stroke="#ece9e2" stroke-width="2"/>`;
  const needle = svg.querySelector('.mining-gauge-needle');
  return {
    svg,
    set(share) {
      const value = share ?? 0;
      const rotation = -90 + Math.min(value, scale) * 180 / scale;
      needle.style.transform = `rotate(${rotation.toFixed(1)}deg)`;
      needle.setAttribute('visibility', share == null ? 'hidden' : 'visible');
      return bands.find(({ to }) => value < to) ?? bands.at(-1);
    },
  };
}
