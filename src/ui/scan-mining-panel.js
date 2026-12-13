import { h } from './dom.js';
import { scanMiningWindow, scanPublicationKeys, scanMiningDistribution, scanReplacedBlocks, scanDelayedPayments } from './scan-mining.js';

const WINDOWS = [[30, '30 blocos'], [100, '100 blocos'], ['day', '24 h']];
const QUERY_BATCH = 24;
const MAX_QUERIED = 288;
const REFRESH_MS = 15_000;
const pct = value => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export function scanMiningPanel(ctx, cleanup) {
  const { chain } = ctx;
  const cache = new Map();
  let period = 30, timer = null, request = null;
  let tip = chain.tip, lastReorg = 0, reorgs = 0;

  const badge = h('span', { class: 'tp-mining-alert', role: 'status', hidden: true });
  const summary = h('summary', {}, h('span', {}, 'Distribuição da mineração'), badge);
  const results = h('div', { class: 'tp-mining-results' });
  const coverage = h('p', { class: 'tp-mining-note', role: 'status' });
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
  }, label));
  const details = h('details', { class: 'tp-mining' }, summary,
    h('div', { class: 'tp-mining-body' },
      h('div', { class: 'tp-mining-controls', role: 'group', 'aria-label': 'Período da mineração' }, controls),
      results, coverage, alerts,
      h('p', { class: 'tp-mining-note' }, 'Origem estimada por chaves de anúncios Nostr assinados. Uma chave pode representar uma pool ou um retransmissor.')));

  function paintAlerts() {
    const aged = scanDelayedPayments(chain);
    const minutes = Math.ceil(chain.net.blockTime * 2 / 60);
    reorg.textContent = reorgs
      ? `${reorgs} ${reorgs === 1 ? 'reorganização' : 'reorganizações'} nesta sessão · ${lastReorg} ${lastReorg === 1 ? 'bloco substituído' : 'blocos substituídos'} na última`
      : '0 reorganizações nesta sessão';
    pending.textContent = `${aged} ${aged === 1 ? 'pagamento' : 'pagamentos'} em espera neste aparelho há ${minutes} min ou mais`;
    const notice = [reorgs ? 'Reorganização observada' : '', aged ? 'Pagamentos em espera' : ''].filter(Boolean).join(' · ');
    if (badge.textContent !== notice) badge.textContent = notice;
    badge.hidden = !notice;
  }

  function paint(blocks) {
    const keys = new Map(blocks.map(block => [block.hex, cache.get(block.hex)?.key]));
    const data = scanMiningDistribution(blocks, keys);
    const metric = (label, value) => h('div', {}, h('b', {}, data.attributed ? pct(value) : '—'), h('span', {}, label));
    const figures = h('div', { class: 'tp-mining-figures' },
      metric('2 maiores chaves', data.top2), metric('3 maiores chaves', data.top3), metric('Trabalho atribuído', data.attributedShare));
    const sources = data.sources.slice(0, 3).map(({ key, share }) => h('li', {},
      h('code', { title: key }, `${key.slice(0, 8)}…${key.slice(-6)}`),
      h('span', { class: 'tp-bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${share}%` } })),
      h('b', {}, pct(share))));
    results.replaceChildren(figures);
    if (sources.length) results.append(h('ol', { class: 'tp-mining-sources', 'aria-label': 'Chaves com mais trabalho atribuído' }, sources));
    const status = request ? ' · conferindo anúncios…' : !ctx.net?.connected ? ' · sem conexão' : '';
    const message = blocks.length
      ? `${data.attributed} de ${blocks.length} blocos atribuídos${status}`
      : 'Sem blocos no período';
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
